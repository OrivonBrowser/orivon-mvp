// Whether a caller of `orivon.fetch` has a route of its own, which a read made in a tab's session would leave outside of. Pure over the route hub it is handed.
import type { RouteHub } from '../route/route-hub.js'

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
