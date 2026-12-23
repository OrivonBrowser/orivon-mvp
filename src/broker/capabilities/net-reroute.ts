// Whether a socket is still going the way its origin's traffic goes. A route can appear or move under a page that holds
// sockets: another tab of the same website takes a tunnel, or its own entry changes. A socket opened before that would go
// on the old way, so it is closed (`HandleTable.dropRerouted`), and one still being opened is refused.

import { integrationOfHost } from '../policy/principal.js'
import type { Route, RouteFor } from '../route/provider.js'

/**
 * For a socket of `key` opened through `route` (undefined: directly). False once the origin's traffic goes through a route
 * that is not that one, told by the route's provider. An origin that stops being routed keeps what it has: a tunnelled socket is
 * not less than it was promised. Undefined for the host of an integration, which is no page: what moves its route ends its
 * sockets (`Broker.revokeIntegrations`).
 */
export function sameWay (routeFor: RouteFor | undefined, key: string, route: Route | undefined): (() => boolean) | undefined {
  if (integrationOfHost(key) !== null) return undefined
  return () => {
    const now = routeFor?.(key)
    return now === undefined || now.provider === route?.provider
  }
}
