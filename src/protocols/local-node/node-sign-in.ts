// How a local node signs in to the system's proxy: main has the person's answer and gives it for the proxy, kind and realm the
// proxy itself named; it is kept here, in this process and never in the component's reach, and goes into the `CONNECT` to that
// proxy alone. README.md says which kinds are answered.

import { abandoned } from '../../broker/route/proxy-upstream.js'
import type { ProxyEntry, ProxySignIn, ProxySignInHeader } from '../../broker/route/proxy-upstream.js'
import { proxyAuthorization, readProxyChallenge } from '../../broker/route/proxy-authorization.js'
import type { ProxyChallenge } from '../../broker/route/proxy-authorization.js'
import type { SignInAnswer, SignInAsk } from './protocol.js'
import type { ParentChannel } from './route-source.js'

export type AskSignIn = (ask: SignInAsk) => Promise<SignInAnswer>

type Given = Extract<SignInAnswer, { username: string }>
/** `fresh`: made from the challenge of this very connection, so a proxy that refuses it judged the username and password. */
interface Header extends ProxySignInHeader { readonly revision: number, readonly fresh: boolean }
interface Held { challenge: ProxyChallenge, readonly given: Given, count: number, taken: boolean }

export interface NodeSignIn extends ProxySignIn {
  /** Forgets every answer: the system's proxy moved, or the node stops. */
  readonly forget: () => void
}

const keyOf = (proxy: ProxyEntry): string => `${proxy.scheme}://${proxy.host.toLowerCase()}:${String(proxy.port)}`
const sameAs = (one: ProxyChallenge, other: ProxyChallenge): boolean => one.kind === other.kind && one.realm === other.realm

/** Rejects as an abandoned connection when `signal` fires first; the question goes on, for whoever else waits for it. */
async function unless<T> (signal: AbortSignal, answer: Promise<T>): Promise<T> {
  signal.throwIfAborted()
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

  function headerFor (own: Held, authority: string, fresh: boolean): Header | undefined {
    own.count += 1
    const value = proxyAuthorization(own.challenge, own.given, authority, own.count)
    return value === undefined ? undefined : { value, revision: own.given.revision, fresh }
  }

  return {
    ahead: (proxy, authority) => {
      const own = held.get(keyOf(proxy))
      return own === undefined ? undefined : headerFor(own, authority, false)
    },
    asked: async (proxy, authority, challenges, sentHeader, signal) => {
      const sent = sentHeader as Header | undefined
      const key = keyOf(proxy)
      const challenge = readProxyChallenge(challenges)
      if (challenge === undefined || (proxy.scheme !== 'http' && proxy.scheme !== 'https')) { unanswered(true); return undefined }
      const own = held.get(key)
      const known = own !== undefined && sameAs(own.challenge, challenge) ? own : undefined
      const judged = sent !== undefined && known !== undefined && sent.revision === known.given.revision && (challenge.kind === 'basic' || (sent.fresh && challenge.digest?.stale !== true))
      if (known !== undefined && !judged) {
        known.challenge = challenge
        known.count = 0
        return headerFor(known, authority, true)
      }
      // One that was taken before is good: the proxy refuses this connection, and says it that way.
      if (known?.taken === true) return 'refused'
      const { kind, realm, stronger } = challenge
      const asks: SignInAsk = { proxy: { scheme: proxy.scheme, host: proxy.host, port: proxy.port }, kind, realm, ...(stronger ? { stronger: true as const } : {}), ...(known === undefined ? {} : { tried: known.given.revision }) }
      const question = JSON.stringify(asks)
      const answers = held
      let pending = asking.get(question)
      if (pending === undefined) {
        const questions = asking
        pending = ask(asks).finally(() => { questions.delete(question) })
        questions.set(question, pending)
      }
      const answer = await unless(signal, pending)
      // The proxy moved while the person was answering.
      if (answers !== held) throw abandoned()
      if ('none' in answer) {
        if (answer.none === 'stands') return 'refused'
        unanswered(stronger)
        return undefined
      }
      const current = held.get(key)
      const next: Held = { challenge, given: answer, count: 0, taken: current?.given.revision === answer.revision && sameAs(current.challenge, challenge) && current.taken }
      held.set(key, next)
      return headerFor(next, authority, true)
    },
    taken: (proxy, sent) => {
      const own = held.get(keyOf(proxy))
      if (own !== undefined && own.given.revision === (sent as Header).revision) own.taken = true
    },
    forget: () => { held = new Map(); asking = new Map() }
  }
}

/** Main's answers over the parent port. One that does not come is waited for as long as the connection that needs it: a person may be typing. */
export function createParentSignIn (channel: ParentChannel): AskSignIn {
  let nextId = 0
  const waiting = new Map<number, (answer: SignInAnswer) => void>()
  channel.listen((message) => {
    if (message.type !== 'sign-in') return
    const answer = waiting.get(message.id)
    waiting.delete(message.id)
    answer?.(message.answer)
  })
  return async (ask) => await new Promise<SignInAnswer>((resolve) => {
    nextId += 1
    waiting.set(nextId, resolve)
    channel.post({ type: 'sign-in-ask', id: nextId, ask })
  })
}
