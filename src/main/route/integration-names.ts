// What an app's route is never handed: a name on the integration path, or a name under a found domain that the route is not the carrier of. A routed app resolves nothing on this computer, so the
// name goes to the route unresolved and the route's far end looks it up in DNS, which for the first is the lookup the name chain exists to answer instead, and for the second tells a proxy or a tunnel
// that does not resolve the domain what the person is about to open. The route the broker sees is the app's route with `connect`, `resolve` and each datagram refusing such a name in the words, and with the platform code, of a name
// that does not resolve, so the call says nothing of which domains are on the path or found. Electron-free; the table is the browser's unless one is given.

import { NAME_NOT_FOUND } from '../../broker/capabilities/name-not-found.js'
import { fail } from '../../broker/errors.js'
import type { CallWay, Route, RouteFor, RoutedDatagram, RoutedUdp, RouteProvider } from '../../broker/route/provider.js'
import { isIntegrationHost } from '../../protocols/integration-path-host.js'
import type { PathOfHost } from '../../protocols/integration-path-host.js'

/** What a call that names a host on the path is refused with: the words and the platform code a name that does not resolve has. */
const unresolved = (host: string): Error => fail('unreachable', `could not resolve ${host}`, undefined, NAME_NOT_FOUND)

function guardedProvider (provider: RouteProvider, refuse: (host: string) => void): RouteProvider {
  const { udp, resolve } = provider
  return {
    ...(provider.dialBudgetMs === undefined ? {} : { dialBudgetMs: provider.dialBudgetMs }),
    connect: async (host, port, signal) => { refuse(host); return await provider.connect(host, port, signal) },
    ...(resolve === undefined ? {} : { resolve: async (host: string, signal: AbortSignal) => { refuse(host); return await resolve.call(provider, host, signal) } }),
    ...(udp === undefined
      ? {}
      : {
          udp: async (signal: AbortSignal): Promise<RoutedUdp> => {
            const channel = await udp.call(provider, signal)
            return { ...channel, send: async (datagram: RoutedDatagram) => { refuse(datagram.host); await channel.send(datagram) } }
          }
        })
  }
}

/**
 * `routeFor`, whose routes refuse every name `refused` says the route of `key` is not to be handed. The route is read on every call, as the broker reads it, and one route is wrapped once for each key and way: the
 * broker tells by it whether a socket still goes the way it was opened (`../../broker/capabilities/net-reroute.ts`) and which channel a datagram leaves by.
 */
export function withoutNames (routeFor: RouteFor, refused: (key: string, host: string, way?: CallWay) => boolean): RouteFor {
  const wrapped = new Map<string, { readonly provider: RouteProvider, readonly route: Route }>()
  return (key, way) => {
    const route: Route | undefined = routeFor(key, way)
    if (route === undefined) return undefined
    const held = `${way ?? ''} ${key}`
    const known = wrapped.get(held)
    if (known?.provider === route.provider) return known.route
    const made: Route = { ...route, provider: guardedProvider(route.provider, (host) => { if (refused(key, host, way)) throw unresolved(host) }) }
    wrapped.set(held, { provider: route.provider, route: made })
    return made
  }
}

/** `routeFor`, whose routes refuse a name on the integration path. */
export function withoutIntegrationNames (routeFor: RouteFor, pathOf?: PathOfHost): RouteFor {
  return withoutNames(routeFor, (_key, host) => isIntegrationHost(host, pathOf))
}
