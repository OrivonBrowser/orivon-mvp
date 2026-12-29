// The route the front that carries a session asks the name chain on, and files its decisions under. The certificate check reads a host's decision with it,
// so there is one mapping from a session to a route, built on `askRouteOfIdentity` (`route-hub.ts`), which the fronts are made with. Electron-free.

import type { FrontAskRoute, RouteHub } from './route-hub.js'

/** The route a session that follows the system asks on: the name front's, which is the host's own road. */
const FOLLOWS_SYSTEM: FrontAskRoute = Object.freeze({ route: undefined })

/**
 * The route `session`'s front asks the name chain on:
 * - the route of the origin that prepared it while that origin is routed, since its own front carries the session (`RouteHub.askRouteOf`: a tunnel profile's tunnel,
 *   the host's own road for the shared identity, none for an app's, which files nothing);
 * - the host's own road for a session that follows the system, or that no origin prepared, which the name front carries;
 * - none for a temporary session, whose front refuses these hosts.
 *
 * Never the tunnel a session is pointed through (`RouteController.tunnelOf`): a shared-identity session asks on the host's own road whichever tunnel it leaves by.
 */
export function askRouteOfSession<Session extends object> (session: Session, known: ReadonlyMap<string, ReadonlyMap<Session, unknown>>, temporary: ReadonlySet<object>, hub: Pick<RouteHub, 'isRouted' | 'askRouteOf'>): FrontAskRoute | undefined {
  if (temporary.has(session)) return undefined
  for (const [origin, sessions] of known) if (sessions.has(session)) return hub.isRouted(origin) ? hub.askRouteOf(origin) : FOLLOWS_SYSTEM
  return FOLLOWS_SYSTEM
}
