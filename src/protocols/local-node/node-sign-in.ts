// How a local node signs in to the system's proxy: main has the person's answer and gives it for the proxy, kind and realm the
// proxy itself named; it is kept here, in this process and never in the component's reach, and goes into the `CONNECT` to that
// proxy alone. A new answer is tried by one connection while the others wait for the proxy's word on it: a password refused
// sixty-four times at once locks an account. README.md says which kinds are answered.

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

/** A proxy refuses a wrong password at once; one that says nothing for this long is busy reaching the address. */
export const TRIAL_MS = 2_000
/** How often one connection may come back to an answer that is not the one it needs. */
const MAX_ROUNDS = 8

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
  /** The proxy took it. */
  taken: boolean
  /** Nothing was said against it in time, so every connection may use it. */
  passed: boolean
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
export function createNodeSignIn (ask: AskSignIn, unanswered: (unsupported: boolean) => void, trialMs = TRIAL_MS): NodeSignIn {
  let held = new Map<string, Held>()
  let asking = new Map<string, Promise<SignInAnswer>>()

  function headerFor (own: Held, authority: string, fresh: boolean, settle?: () => void): Header | undefined {
    own.count += 1
    const value = proxyAuthorization(own.challenge, own.given, authority, own.count)
    if (value === undefined) settle?.()
    return value === undefined ? undefined : { value, revision: own.given.revision, what: own.what, fresh, settle }
  }

  /** One connection tries `own` from now on; the returned function ends the trial, whatever came of it. */
  function startTrial (own: Held): () => void {
    let end: () => void = () => {}
    const over = new Promise<void>((resolve) => { end = resolve })
    const settle = (): void => {
      clearTimeout(timer)
      if (own.trial === over) own.trial = undefined
      end()
    }
    const timer = setTimeout(() => { own.passed = true; settle() }, trialMs)
    timer.unref()
    own.trial = over
    return settle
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
      return own !== undefined && (own.taken || own.passed) ? headerFor(own, authority, false) : undefined
    },
    asked: async (proxy, authority, challenges, sentHeader, signal) => {
      const sent = sentHeader as Header | undefined
      const key = keyOf(proxy)
      const challenge = readProxyChallenge(challenges)
      if (challenge === undefined || challenge.realm.length > MAX_SIGN_IN_REALM || (proxy.scheme !== 'http' && proxy.scheme !== 'https')) { unanswered(true); return undefined }
      const answers = held
      const { kind, realm, stronger } = challenge
      const what = `${kind} ${realm}`
      const refused = sent?.what === what && (kind === 'basic' || (sent.fresh && challenge.digest?.stale !== true)) ? sent.revision : undefined
      for (let round = 0; round < MAX_ROUNDS; round += 1) {
        const kept = held.get(key)
        const own = kept?.what === what ? kept : undefined
        if (own !== undefined && own.given.revision !== refused) {
          const trying = own.given.revision === sent?.revision
          if (own.trial !== undefined && !trying) {
            await unless(signal, own.trial)
            if (answers !== held) throw abandoned()
            continue
          }
          own.challenge = challenge
          own.count = 0
          return headerFor(own, authority, true, trying ? sent.settle : own.taken || own.passed ? undefined : startTrial(own))
        }
        // One that was taken before is good: the proxy refuses this connection, and says it that way.
        if (own?.taken === true) return 'refused'
        if (own !== undefined) held.delete(key)
        const pending = question(key, { proxy: { scheme: proxy.scheme, host: proxy.host, port: proxy.port }, kind, realm, ...(stronger ? { stronger: true as const } : {}), ...(refused === undefined ? {} : { tried: refused }) })
        // After the question is open, so that whoever waited for this trial joins it.
        sent?.settle?.()
        const answer = await unless(signal, pending)
        // The proxy moved while the person was answering.
        if (answers !== held) throw abandoned()
        if ('none' in answer) {
          if (answer.none === 'stands') return 'refused'
          unanswered(stronger)
          return undefined
        }
        const now = held.get(key)
        if (now?.what !== what || now.given.revision !== answer.revision) held.set(key, { what, given: answer, challenge, count: 0, taken: false, passed: false })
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
    renew: () => { held.clear() }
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
