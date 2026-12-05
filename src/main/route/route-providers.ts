// The small wrappers `route-hub.ts` puts around the providers it builds: one that says when a tunnel carried an answer, one that counts every connection toward the route's health, the route that refuses, and the
// line that says where a network node's host leaves. Each is pure over what it is handed.

import type { Route, RouteProvider } from '../../broker/route/provider.js'
import { routeAnswered } from '../../broker/route/socks5.js'
import { fail } from '../../broker/errors.js'
import { isLoopbackHost } from '../../broker/policy/origin.js'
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
