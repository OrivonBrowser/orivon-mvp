// The system's proxy as the broker is given it for the connections of integrations (`CreateBrokerOptions.systemProxy`): which way the system sends each (`system-ways.ts`), the person's sign-in to a
// proxy that asks for one (`../auth/proxy-sign-in-state.ts`), and names over DNS-over-HTTPS (`names-over-https.ts`). It also keeps the last word of how each integration fares there, which the
// Available networks popup and the log say. A word is one of three: no host, port, realm or username of a proxy is ever in one.

import type { SystemProxy, WayWord } from '../../broker/system-proxy/way.js'
import { onProxyAnswersChanged, signInForNode } from '../auth/proxy-sign-in-state.js'
import { DEFAULT_ENDPOINTS } from '../verifier/endpoints.js'
import { namesOverHttps } from './names-over-https.js'
import { onSystemProxyMoved, systemUsesProxy, systemWayTo } from './system-ways.js'

const LINES: Readonly<Record<WayWord, string>> = {
  through: "leaves through the system's proxy",
  'sign-in': "is stopped by the system's proxy, which asks for a sign-in nobody has given",
  'sign-in-kind': "is stopped by the system's proxy, which asks for a sign-in of a kind Orivon cannot give for it"
}

/** How long the answer to "may a proxy apply?" is kept: an integration may bind a datagram socket for each DNS question, and asking has the computer's settings read again (`system-ways.ts`). As long as the broker keeps T20's own answer. */
export const APPLIES_KEEP_MS = 5_000

const words = new Map<string, WayWord>()
const listeners = new Set<() => void>()

/** How the connections of the integration `principal` fare at the system's proxy; undefined while none met it. */
export function systemProxyWordOf (principal: string): WayWord | undefined {
  return words.get(principal)
}

/** Called when the word of any integration changes. Returns the unsubscribe. */
export function onSystemProxyWord (listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Keeps `word` for `integration`, and says it in the log. A private session's log names no integration. */
export function noteSystemProxyWord (integration: string, word: WayWord | undefined, log: ((line: string) => void) | undefined): void {
  if (word === undefined) words.delete(integration)
  else words.set(integration, word)
  if (word !== undefined) log?.(`[route] the integration ${integration} ${LINES[word]}`)
  for (const listener of [...listeners]) listener()
}

/** `ask`, its answer kept for `APPLIES_KEEP_MS` and shared by everyone who asks meanwhile, unless `moved` says it no longer holds. */
export function keptAnswer (ask: () => Promise<boolean>, moved: (listener: () => void) => unknown, now: () => number = Date.now): () => Promise<boolean> {
  let kept: { readonly at: number, readonly answer: Promise<boolean> } | undefined
  moved(() => { kept = undefined })
  return async () => {
    if (kept === undefined || now() - kept.at >= APPLIES_KEEP_MS) kept = { at: now(), answer: ask() }
    return await kept.answer
  }
}

export function systemProxyForIntegrations (options: { readonly privateSession: boolean }): SystemProxy {
  const log = (line: string): void => { console.info(line) }
  return {
    applies: keptAnswer(async () => await systemUsesProxy(), onSystemProxyMoved),
    wayTo: async (host, port, asker) => await systemWayTo(host, port, undefined, asker),
    signIn: signInForNode,
    onSignInsChanged: onProxyAnswersChanged,
    onMoved: (listener) => { onSystemProxyMoved(listener) },
    namesOver: namesOverHttps(DEFAULT_ENDPOINTS.dnsOverHttps),
    told: (integration, word) => { noteSystemProxyWord(integration, word, options.privateSession ? undefined : log) },
    log: (line) => { log(`[route] ${line}`) }
  }
}
