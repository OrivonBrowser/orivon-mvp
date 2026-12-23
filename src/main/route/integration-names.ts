// What an app's route is never handed: a name on the integration path, or a name under a found domain that the route is not the carrier of. A routed app resolves nothing on this computer, so the
// name goes to the route unresolved and the route's far end looks it up in DNS, which for the first is the lookup the name chain exists to answer instead, and for the second tells a proxy or a tunnel
// that does not resolve the domain what the person is about to open. The route the broker sees is the app's route with `connect`, `resolve` and each datagram refusing such a name in the words of a name
// that does not resolve, so the call says nothing of which domains are on the path or found. Electron-free; the table is the browser's unless one is given.

import { fail } from '../../broker/errors.js'
import type { Route, RouteFor, RoutedDatagram, RoutedUdp, RouteProvider } from '../../broker/route/provider.js'
import { isIntegrationHost } from '../../protocols/integration-path-host.js'
import type { PathOfHost } from '../../protocols/integration-path-host.js'

/** What a call that names a host on the path is refused with: the words a name that does not resolve has. */
const unresolved = (host: string): Error => fail('unreachable', `could not resolve ${host}`)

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
 * `routeFor`, whose routes refuse every name `refused` says the route of `key` is not to be handed. The route is read on every call, as the broker reads it, and a key is handed the same object for as long as its
 * route is the same one: a UDP socket keeps its channel for as long as that is so (`../../broker/capabilities/net-udp-route.ts`), and would open one for each datagram otherwise.
 */
export function withoutNames (routeFor: RouteFor, refused: (key: string, host: string) => boolean): RouteFor {
  /** What each key was handed for a route, which several may share. */
  const handed = new WeakMap<Route, Map<string, Route>>()
  return (key) => {
    const route: Route | undefined = routeFor(key)
    if (route === undefined) return undefined
    let byKey = handed.get(route)
    if (byKey === undefined) handed.set(route, byKey = new Map())
    let guarded = byKey.get(key)
    if (guarded === undefined) byKey.set(key, guarded = { ...route, provider: guardedProvider(route.provider, (host) => { if (refused(key, host)) throw unresolved(host) }) })
    return guarded
  }
}

/** `routeFor`, whose routes refuse a name on the integration path. */
export function withoutIntegrationNames (routeFor: RouteFor, pathOf?: PathOfHost): RouteFor {
  return withoutNames(routeFor, (_key, host) => isIntegrationHost(host, pathOf))
}
