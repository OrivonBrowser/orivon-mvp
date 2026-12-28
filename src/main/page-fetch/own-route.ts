// Whether a caller of `orivon.fetch` has a route of its own, which a read made in a tab's session would leave outside of. Pure over the route hub it is handed.
import type { RouteHub } from '../route/route-hub.js'
import type { TunnelKind } from '../route/route-state.js'
import { canTunnel, profileOfPartition } from '../route/site-partition.js'

/**
 * An installed app that is routed (by an entry of its own or by the whole browser: its front and credentials are its own), or a website whose entry is a tunnel. A website that is
 * routed only because the whole browser is has none: its address goes into the shared session, which is that tunnel's, and so does the one it reads. A website set to go direct is
 * not routed, and the hub answers no profile for an app.
 */
export function hasRouteOfItsOwn (hub: Pick<RouteHub, 'isApp' | 'isRouted' | 'profileFor'>, origin: string): boolean {
  if (hub.isApp(origin)) return hub.isRouted(origin)
  const profile = hub.profileFor(origin)
  return profile !== undefined && profile !== 'direct'
}

/**
 * An installed app that is routed whose own session is not pointed at its front (`pointed` is `RouteController.tunnelOf`): the session is not made ready yet, or the app was routed a moment ago and the
 * session is still being stopped. A request there leaves as the system does, outside the route the person gave the app, and its server sees the person's own address; a tab never sends from it, since an
 * app's partition is served only after its session was pointed (or stopped, when it could not be), and a read does not wait for the app to start.
 */
export function isOffItsRoute (hub: Pick<RouteHub, 'isApp' | 'isRouted'>, origin: string, pointed: () => boolean): boolean {
  return hub.isApp(origin) && hub.isRouted(origin) && !pointed()
}

/**
 * Whether an address runs in a session outside `tunnel`, the one the page that reads it is in: an installed app has a session of its own, on its own route, in any tab. Read there, its name would be looked up
 * on this computer for a page the person keeps in a tunnel. This computer's own addresses are no tunnel's to carry. `partition` is the session's name and `pointed` says whether it leaves by a front.
 */
export function isOutsideTunnelOfPage (tunnel: TunnelKind | undefined, partition: string | undefined, origin: string, pointed: () => boolean): boolean {
  if (tunnel === undefined || !canTunnel(origin)) return false
  const profile = profileOfPartition(partition)
  return (profile === undefined || profile === 'direct') && !pointed()
}
