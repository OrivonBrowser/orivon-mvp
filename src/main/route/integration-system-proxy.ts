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

export function systemProxyForIntegrations (options: { readonly privateSession: boolean }): SystemProxy {
  const log = (line: string): void => { console.info(line) }
  return {
    applies: async () => await systemUsesProxy(),
    wayTo: async (host, port) => await systemWayTo(host, port),
    signIn: signInForNode,
    onSignInsChanged: onProxyAnswersChanged,
    onMoved: (listener) => { onSystemProxyMoved(listener) },
    namesOver: namesOverHttps(DEFAULT_ENDPOINTS.dnsOverHttps),
    told: (integration, word) => { noteSystemProxyWord(integration, word, options.privateSession ? undefined : log) },
    log: (line) => { log(`[route] ${line}`) }
  }
}
