// The small wrappers `route-hub.ts` puts around the providers it builds: one that says when a tunnel carried an answer, one that counts every connection toward the route's health, one that gives a route with
// no name resolution of its own a lookup over DNS-over-HTTPS, the route that refuses, and the line that says where a network node's host leaves. Each is pure over what it is handed.

import { isIP } from 'node:net'
import type { ConnectionOptions } from 'node:tls'
import type { LookupAddress } from '../../contracts/index.js'
import type { Route, RouteProvider } from '../../broker/route/provider.js'
import { routeAnswered } from '../../broker/route/socks5.js'
import { fail } from '../../broker/errors.js'
import { isLoopbackHost } from '../../broker/policy/origin.js'
import { createNodeLookup } from '../../protocols/local-node/node-dns.js'
import { ROUTED_QUERY_TIMEOUT_MS, routedFetch } from '../../protocols/local-node/node-route.js'
import type { TunnelKind } from './route-state.js'

export const REFUSING_PROVIDER: RouteProvider = {
  connect: async () => { throw fail('unreachable', 'no proxy is set for this app') }
}
export const REFUSING_ROUTE: Route = { provider: REFUSING_PROVIDER }

/**
 * `provider`, telling `answered` once for each connection it opens to a target that is not this computer, when the first byte of the target's answer comes back through it: the
 * tunnel carried a response. A connection that was only opened, or that failed, tells nothing. The stream comes back paused (the provider's contract) and stays so.
 */
export const answering = (provider: RouteProvider, answered: () => void): RouteProvider => ({
  ...provider,
  connect: async (host, port, signal) => {
    const socket = await provider.connect(host, port, signal)
    if (!isLoopbackHost(host)) {
      socket.once('data', () => { try { answered() } catch { /* what listens is not the connection's */ } })
      socket.pause()
    }
    return socket
  }
})

/** `provider`, with everything that goes through it, from any caller, counted toward the health of `key`. */
export const tracked = (health: Map<string, 'ok' | 'down'>, key: string, provider: RouteProvider): RouteProvider => ({
  ...provider,
  connect: async (host, port, signal) => {
    try {
      const socket = await provider.connect(host, port, signal)
      health.set(key, 'ok')
      return socket
    } catch (error) {
      // A proxy that refused one destination is up; only a route that could not be used says down.
      if (!signal.aborted) health.set(key, routeAnswered(error) ? 'ok' : 'down')
      throw error
    }
  }
})

/** Says where the host of a network node leaves, when that is not what was last said of it: `why` names what decided it. Says nothing without a `note`. */
export const nodeRouteNoter = (note: ((line: string) => void) | undefined): ((principal: string, kind: TunnelKind | undefined, why: string) => void) => {
  const noted = new Map<string, string>()
  return (principal, kind, why) => {
    if (note === undefined) return
    const line = `[route] the host of the network node ${principal} leaves ${kind === undefined ? 'directly' : `by the ${kind} tunnel`} (${why})`
    if (noted.get(principal) === line) return
    noted.set(principal, line)
    note(line)
  }
}

/**
 * `provider`, with a name lookup when it has none of its own: DNS-over-HTTPS over the route's own connections (`routedFetch`), each endpoint reached by its name unresolved at the far end of
 * the route and its certificate checked for that name. The route is the only way out of a lookup: a route that cannot connect fails it, and no answer is ever asked of this computer's resolver or
 * of a direct connection. A provider that resolves for itself is left as it is, and so is one with no endpoint to ask. The answers are filtered, and named in the grant, by the broker (`net.lookup`).
 * An IP literal is its own answer. `tls` adds trust for a test's certificate. The lookup is made at the first use and keeps its answers for the provider's life, which is one integration's (the hub gives it to a network node's alone), so no answer is shared between two.
 */
export const resolvingByRoute = (provider: RouteProvider, endpoints: readonly string[], tls?: ConnectionOptions): RouteProvider => {
  if (provider.resolve !== undefined || endpoints.length === 0) return provider
  let lookup: ((host: string) => Promise<readonly LookupAddress[]>) | undefined
  return {
    ...provider,
    resolve: async (host, signal) => {
      const family = isIP(host)
      if (family !== 0) return [{ address: host, family: family === 6 ? 'IPv6' : 'IPv4' }]
      lookup ??= createNodeLookup({ endpoints, fetch: routedFetch(async () => provider, tls), queryTimeoutMs: ROUTED_QUERY_TIMEOUT_MS })
      const abandoned = new Promise<never>((_resolve, reject) => {
        if (signal.aborted) reject(new Error('the lookup was abandoned'))
        else signal.addEventListener('abort', () => { reject(new Error('the lookup was abandoned')) }, { once: true })
      })
      return await Promise.race([lookup(host), abandoned])
    }
  }
}
