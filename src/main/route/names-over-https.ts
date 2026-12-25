// Names looked up over DNS-over-HTTPS for the connections of integrations behind the system's proxy (`../../broker/system-proxy/`), over connections the broker opens the way the system sends
// them: a name's addresses in the JSON form (`node-dns.ts`), and a DNS question in the bytes of a datagram (RFC 8484). The servers are the shell's own (`../verifier/endpoints.ts`), and nothing here
// asks this computer's resolver.

import type { ConnectionOptions } from 'node:tls'
import type { NamesOverHttps } from '../../broker/system-proxy/way.js'
import type { RouteProvider } from '../../broker/route/provider.js'
import { allowlisted } from '../../protocols/gateways/allowlisted-fetch.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import { readCapped } from '../../protocols/gateways/gateways.js'
import { createNodeLookup } from './node-dns.js'
import { routedFetch } from './node-route.js'
import type { SystemRoots } from '../../protocols/system-roots.js'

/** A proxy answers in a round trip or two, not in a tunnel's seconds. */
const HANDSHAKE_MS = 10_000
export const QUERY_TIMEOUT_MS = 10_000
const MAX_ANSWER_BYTES = 64 * 1024
/** A DNS message is a header at least. */
const MIN_ANSWER_BYTES = 12
const MESSAGE = 'application/dns-message'

/** One DNS question asked of `endpoints` in turn, in the bytes a datagram carries. */
export function questionOverHttps (endpoints: readonly string[], fetch: WebFetch, timeoutMs = QUERY_TIMEOUT_MS): NamesOverHttps['ask'] {
  const send = allowlisted(endpoints, fetch, 'a network node')
  return async (question, ended) => {
    for (const endpoint of endpoints) {
      try {
        // The JSON form has an address of its own at some providers; the wire form is at this path at all of them.
        const response = await send(new URL('/dns-query', endpoint).toString(), { method: 'POST', headers: { accept: MESSAGE, 'content-type': MESSAGE }, body: new Uint8Array(question), signal: AbortSignal.any([ended, AbortSignal.timeout(timeoutMs)]) })
        if (!response.ok) { await response.body?.cancel(); continue }
        const answer = await readCapped(response, MAX_ANSWER_BYTES)
        if (answer.byteLength >= MIN_ANSWER_BYTES) return answer
      } catch {
        if (ended.aborted) return undefined
      }
    }
    return undefined
  }
}

/** `NamesOverHttps` at `endpoints`, made for each way out. `tls` and `roots` give a test its certificate's trust. */
export function namesOverHttps (endpoints: readonly string[], tls?: ConnectionOptions, roots?: Pick<SystemRoots, 'context'>): (provider: RouteProvider) => NamesOverHttps {
  return (provider) => {
    const fetch = routedFetch(async () => provider, tls, HANDSHAKE_MS, roots)
    return { lookup: createNodeLookup({ endpoints, fetch, queryTimeoutMs: QUERY_TIMEOUT_MS }), ask: questionOverHttps(endpoints, fetch) }
  }
}
