// What an app's route is never handed: a name on the integration path. A routed app resolves nothing on this computer, so the name goes to the route
// unresolved and the route's far end looks it up in DNS, which is the lookup the name chain exists to answer instead. The route the broker sees is
// the app's route with `connect`, `resolve` and each datagram refusing such a name in the words of a name that does not resolve, so the call says
// nothing of which domains are on the path. Electron-free; the table is the browser's unless one is given.

import { fail } from '../../broker/errors.js'
import type { Route, RouteFor, RoutedDatagram, RoutedUdp, RouteProvider } from '../../broker/route/provider.js'
import { isIntegrationHost } from '../../protocols/integration-path-host.js'
import type { PathOfHost } from '../../protocols/integration-path-host.js'

/** What a call that names a host on the path is refused with: the words a name that does not resolve has. */
const unresolved = (host: string): Error => fail('unreachable', `could not resolve ${host}`)

function guardedProvider (provider: RouteProvider, pathOf?: PathOfHost): RouteProvider {
  const refuse = (host: string): void => { if (isIntegrationHost(host, pathOf)) throw unresolved(host) }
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

/** `routeFor`, whose routes refuse a name on the integration path. The route is read, and wrapped, on every call, as the broker reads it. */
export function withoutIntegrationNames (routeFor: RouteFor, pathOf?: PathOfHost): RouteFor {
  return (key) => {
    const route: Route | undefined = routeFor(key)
    return route === undefined ? undefined : { ...route, provider: guardedProvider(route.provider, pathOf) }
  }
}
