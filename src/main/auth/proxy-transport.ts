// How a proxy that asked for a sign-in is reached, which Electron's event does not say: looked for among the answers of the proxy
// settings for the address that met it. Pure over the questions it is handed.

import { parseProxyAnswer } from '../route/name-relay/proxy-answer.js'
import { within } from '../route/within.js'
import type { ProxyServer } from './proxy-sign-ins.js'

const RESOLVE_MS = 2_000

/**
 * `http` when any answer names that host and port in the clear, `https` when it is only ever named over TLS, `unknown` when no answer
 * names it: a script may answer one question and not the next, so nothing typed for an `unknown` one is kept.
 */
export async function proxyTransport (host: string, port: number, asks: ReadonlyArray<() => Promise<string>>): Promise<ProxyServer['transport']> {
  for (const ask of asks) {
    try {
      const answer = parseProxyAnswer(await within(ask(), RESOLVE_MS, 'the proxy settings did not answer'))
      const named = answer.kind === 'proxies' ? answer.entries.filter((entry) => entry.host.toLowerCase() === host.toLowerCase() && entry.port === port) : []
      if (named.length > 0) return named.every((entry) => entry.scheme === 'https') ? 'https' : 'http'
    } catch {
      // The next one is asked.
    }
  }
  return 'unknown'
}
