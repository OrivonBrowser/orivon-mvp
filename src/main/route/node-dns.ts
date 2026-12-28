// How a name is turned into addresses over DNS-over-HTTPS, so a resolver
// that hijacks a name cannot steer a TLS connection at a server that is not
// the one named. A route that has no name resolution of its own has no other
// way to look a name up: a name DoH could not answer is unresolved, never
// asked of this computer. This file only fetches addresses; the broker's
// `net.lookup` and connect checks (`broker/policy/connect.ts`) decide which of
// them may be used, exactly as for the system resolver's answers.

import type { LookupAddress } from '../../contracts/index.js'
import { allowlisted } from '../../protocols/gateways/allowlisted-fetch.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import { dohHostAddresses } from '../../protocols/gateways/doh-query.js'

/** Shortest and longest time an answer is kept: the DNS TTL, clamped. */
export const MIN_TTL_SECONDS = 10
export const MAX_TTL_SECONDS = 300
/** Names remembered at once; the oldest is dropped first. */
export const MAX_CACHED_NAMES = 256
/** A name both record types say has no address is remembered this long, so a retry storm does not become a query storm. */
export const NEGATIVE_TTL_SECONDS = 30
/** Past the 5 seconds a resolver with a dead first server takes to find an address a request needs, the proxy's own for one. */
const QUERY_TIMEOUT_MS = 8_000

export interface NodeLookupOptions {
  /** The DNS-over-HTTPS endpoints, as main hands them over; at least one. */
  readonly endpoints: readonly string[]
  /** The process's own fetch: the only requests it makes are to `endpoints`. */
  readonly fetch: WebFetch
  readonly now?: () => number
  readonly queryTimeoutMs?: number
}

interface Cached {
  readonly answers: readonly LookupAddress[]
  readonly until: number
}

export function createNodeLookup (options: NodeLookupOptions): (hostname: string) => Promise<readonly LookupAddress[]> {
  if (options.endpoints.length === 0) throw new Error('a lookup needs DNS-over-HTTPS endpoints')
  const now = options.now ?? Date.now
  const doh = allowlisted(options.endpoints, options.fetch, 'a local node')
  const cache = new Map<string, Cached>()
  const inFlight = new Map<string, Promise<readonly LookupAddress[]>>()

  async function ask (hostname: string): Promise<readonly LookupAddress[]> {
    const { addresses: found, complete } = await dohHostAddresses(options.endpoints, doh, hostname, new AbortController().signal, options.queryTimeoutMs ?? QUERY_TIMEOUT_MS)
    const seen = new Set<string>()
    const answers: LookupAddress[] = []
    let ttl = found.length === 0 ? NEGATIVE_TTL_SECONDS : MAX_TTL_SECONDS
    for (const { address, family, ttlSeconds } of found) {
      if (seen.has(address)) continue
      seen.add(address)
      answers.push({ address, family })
      if (ttlSeconds !== undefined) ttl = Math.min(ttl, ttlSeconds)
    }
    // A family that could not be asked may hold the address the node needs, so what the other said is used once and not kept.
    if (complete) {
      if (cache.size >= MAX_CACHED_NAMES) cache.delete(cache.keys().next().value as string)
      cache.set(hostname, { answers, until: now() + 1000 * Math.max(MIN_TTL_SECONDS, ttl) })
    }
    return answers
  }

  return async (hostname) => {
    const key = hostname.toLowerCase()
    const cached = cache.get(key)
    if (cached !== undefined && cached.until > now()) return cached.answers
    let pending = inFlight.get(key)
    if (pending === undefined) {
      pending = ask(key).finally(() => { inFlight.delete(key) })
      inFlight.set(key, pending)
    }
    return await pending
  }
}
