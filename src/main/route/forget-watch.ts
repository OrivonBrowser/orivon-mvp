// An app taken away leaves no route behind. The broker says only that an origin's grants changed, so each change asks
// whether the app is still known here, live or on disk; once it is not, its route entry, front and sessions go.
import type { Broker } from '../../broker/broker-contracts.js'
import type { RouteService } from './route-service.js'

type WatchedBroker = Pick<Broker, 'onGrantsChanged'> & { readonly app: Pick<Broker['app'], 'isRegisteredSync' | 'persistedAppsSync'> }

/** Returns the unsubscribe. */
export function forgetRoutesOfGoneApps (broker: WatchedBroker, routes: Pick<RouteService, 'forget' | 'hub' | 'store'>): () => void {
  return broker.onGrantsChanged((origin, scope) => {
    // A code grant changing says nothing about whether the app is still here.
    if (scope === 'code') return
    // Only an origin with an entry of its own has a route to clear: while the whole browser is on the tunnel every origin is routed, and a website the person set to off must keep that.
    if (routes.store.stateOf(origin) === undefined) return
    // A website with storage in a profile was never an app: its grants changing says nothing about its tunnel.
    if (routes.store.isApartAnywhere(origin)) return
    // While the list cannot be read every origin counts as routed, so being routed says nothing about being an app.
    if (routes.hub.unreadable()) return
    if (broker.app.isRegisteredSync(origin) || broker.app.persistedAppsSync().some((app) => app.origin === origin)) return
    routes.forget(origin)
  }, 'route-forget')
}
