// How a local node signs in to the system's proxy: main has the person's answer and gives it for the proxy, kind and realm the
// proxy itself named; it is kept here, in this process and never in the component's reach, and goes into the `CONNECT` to that
// proxy alone. An answer the proxy has not taken yet is tried by one connection at a time, and the others wait for the proxy's
// word on it, however long that takes: a password refused sixty-four times locks an account. README.md says which kinds are answered.

import { abandoned } from '../../broker/route/proxy-upstream.js'
import type { ProxyEntry, ProxySignIn, ProxySignInHeader } from '../../broker/route/proxy-upstream.js'
import { proxyAuthorization, readProxyChallenge } from '../../broker/route/proxy-authorization.js'
import type { ProxyChallenge } from '../../broker/route/proxy-authorization.js'
import { MAX_SIGN_IN_REALM } from './protocol.js'
import type { SignInAnswer, SignInAsk } from './protocol.js'
import type { ParentChannel } from './route-source.js'

export type AskSignIn = (ask: SignInAsk) => Promise<SignInAnswer>

export interface SignInSource {
  readonly ask: AskSignIn
  /** Called when main's answers changed: those kept here are asked for again. */
  readonly onRenew: (listener: () => void) => void
}

/** How often one connection may ask main again for an answer that is not the one it needs. */
const MAX_ROUNDS = 8
/** A server at the web's port answers at once, where a peer may be gone and hold the one try for as long as a connection may take. */
const triesFirst = (authority: string): boolean => authority.endsWith(':443')

type Given = Extract<SignInAnswer, { username: string }>
interface Header extends ProxySignInHeader {
  readonly revision: number
  /** The kind and realm it answers. */
  readonly what: string
  /** Made from the challenge of this very connection, so a proxy that refuses it judged the username and password. */
  readonly fresh: boolean
  /** Ends the trial this connection makes of a new answer. */
  readonly settle?: (() => void) | undefined
}
interface Held {
  readonly what: string
  readonly given: Given
  challenge: ProxyChallenge
  count: number
  /** The proxy took it, so every connection may use it. */
  taken: boolean
  /** Main's answers changed while one connection tried this one. */
  old?: boolean
  /** Ends with the one connection that tries it: at the proxy's word, or when the connection is over without one. */
  trial?: Promise<void> | undefined
}

export interface NodeSignIn extends ProxySignIn {
  /** Forgets every answer and drops those on their way: the system's proxy moved. */
  readonly forget: () => void
  /** Main's answers changed: those kept are dropped, and asked for again when a proxy wants one. */
  readonly renew: () => void
}

const keyOf = (proxy: ProxyEntry): string => `${proxy.scheme}://${proxy.host.toLowerCase()}:${String(proxy.port)}`

/** Rejects as an abandoned connection when `signal` fires first; the question goes on, for whoever else waits for it. */
async function unless<T> (signal: AbortSignal, answer: Promise<T>): Promise<T> {
  if (signal.aborted) throw abandoned()
  return await new Promise<T>((resolve, reject) => {
    const onAbort = (): void => { reject(abandoned()) }
    signal.addEventListener('abort', onAbort, { once: true })
    answer.then(resolve, reject).finally(() => { signal.removeEventListener('abort', onAbort) })
  })
}

/** `unanswered` is told when a proxy asks for a sign-in nobody gave, and with true when it is of a kind that cannot be given here. */
export function createNodeSignIn (ask: AskSignIn, unanswered: (unsupported: boolean) => void): NodeSignIn {
  let held = new Map<string, Held>()
  let asking = new Map<string, Promise<SignInAnswer>>()

  function headerFor (own: Held, authority: string, fresh: boolean, settle?: () => void): Header | undefined {
    own.count += 1
    let value: string | undefined
    try {
      value = proxyAuthorization(own.challenge, own.given, authority, own.count)
    } finally {
      // No header means nothing will ever tell this trial how it went.
      if (value === undefined) settle?.()
    }
    return value === undefined ? undefined : { value, revision: own.given.revision, what: own.what, fresh, settle }
  }

  /** One connection tries `own` from now on; the returned function ends the trial, whatever came of it. */
  function startTrial (key: string, own: Held): () => void {
    let end: () => void = () => {}
    const over = new Promise<void>((resolve) => { end = resolve })
    own.trial = over
    return () => {
      if (own.trial !== over) return
      own.trial = undefined
      if (own.old === true && !own.taken && held.get(key) === own) held.delete(key)
      end()
    }
  }

  /** The one question open for `asks`' proxy, kind and realm, whoever asked it first. */
  function question (key: string, asks: SignInAsk): Promise<SignInAnswer> {
    const questions = asking
    const open = `${key} ${asks.kind} ${asks.realm}`
    let pending = questions.get(open)
    if (pending === undefined) {
      pending = ask(asks).finally(() => { questions.delete(open) })
      questions.set(open, pending)
    }
    return pending
  }

  return {
    ahead: (proxy, authority) => {
      const own = held.get(keyOf(proxy))
      return own?.taken === true ? headerFor(own, authority, false) : undefined
    },
    asked: async (proxy, authority, challenges, sentHeader, signal) => {
      const sent = sentHeader as Header | undefined
      const key = keyOf(proxy)
      const challenge = readProxyChallenge(challenges)
      if (challenge === undefined || challenge.realm.length > MAX_SIGN_IN_REALM || (proxy.scheme !== 'http' && proxy.scheme !== 'https')) { unanswered(true); return undefined }
      const answers = held
      /** What this connection waits for, unless the proxy moved meanwhile. */
      const told = async <T>(word: Promise<T>): Promise<T> => {
        const said = await unless(signal, word)
        if (!triesFirst(authority)) await new Promise((resolve) => { setImmediate(resolve) })
        if (answers !== held) throw abandoned()
        return said
      }
      const { kind, realm, stronger } = challenge
      const what = `${kind} ${realm}`
      const refused = sent?.what === what && (kind === 'basic' || (sent.fresh && challenge.digest?.stale !== true)) ? sent.revision : undefined
      for (let round = 0; round < MAX_ROUNDS;) {
        const kept = held.get(key)
        const own = kept?.what === what ? kept : undefined
        if (own !== undefined && own.given.revision !== refused) {
          const trying = own.given.revision === sent?.revision
          if (own.trial !== undefined && !trying) {
            await told(own.trial)
            continue
          }
          own.challenge = challenge
          own.count = 0
          return headerFor(own, authority, true, trying ? sent.settle : own.taken ? undefined : startTrial(key, own))
        }
        // One that was taken before is good: the proxy refuses this connection, and says it that way.
        if (own?.taken === true) return 'refused'
        if (own !== undefined) held.delete(key)
        round += 1
        const pending = question(key, { proxy: { scheme: proxy.scheme, host: proxy.host, port: proxy.port }, kind, realm, ...(stronger ? { stronger: true as const } : {}), ...(refused === undefined ? {} : { tried: refused }) })
        // After the question is open, so that whoever waited for this trial joins it.
        sent?.settle?.()
        const answer = await told(pending)
        if ('none' in answer) {
          if (answer.none === 'stands') return 'refused'
          unanswered(stronger)
          return undefined
        }
        const now = held.get(key)
        if (now?.what !== what || now.given.revision !== answer.revision) held.set(key, { what, given: answer, challenge, count: 0, taken: answer.taken === true })
      }
      return 'refused'
    },
    taken: (proxy, sentHeader) => {
      const sent = sentHeader as Header
      const own = held.get(keyOf(proxy))
      if (own !== undefined && own.given.revision === sent.revision) own.taken = true
      sent.settle?.()
    },
    over: (sent) => { (sent as Header).settle?.() },
    forget: () => { held = new Map(); asking = new Map() },
    // One that is being tried stays until the proxy has said what it is: asked for again now, it would be tried twice at once.
    renew: () => {
      for (const [key, own] of held) {
        if (own.trial === undefined) held.delete(key)
        else own.old = true
      }
    }
  }
}

/** Main's answers over the parent port. One that does not come is waited for as long as the connection that needs it: a person may be typing. */
export function createParentSignIn (channel: ParentChannel): SignInSource {
  let nextId = 0
  const waiting = new Map<number, (answer: SignInAnswer) => void>()
  const renewals: Array<() => void> = []
  channel.listen((message) => {
    if (message.type === 'sign-in-renew') { for (const listener of renewals) listener(); return }
    if (message.type !== 'sign-in') return
    const answer = waiting.get(message.id)
    waiting.delete(message.id)
    answer?.(message.answer)
  })
  return {
    ask: async (ask) => await new Promise<SignInAnswer>((resolve) => {
      nextId += 1
      waiting.set(nextId, resolve)
      channel.post({ type: 'sign-in-ask', id: nextId, ask })
    }),
    onRenew: (listener) => { renewals.push(listener) }
  }
}
