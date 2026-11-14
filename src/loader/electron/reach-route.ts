// Which route, if any, the third-party reach of an app's requests goes through, and which hosts it never dials. Main supplies
// each answer once, for the whole process; the loader reads it per request, so an app switched on or off, and a namespace
// claimed or released, are followed at once.

import type { RouteFor, RouteProvider } from '../../broker/route/provider.js'
import { isIntegrationHost } from '../../protocols/integration-path-host.js'

let source: RouteFor | undefined

/** Called once at start by whoever owns the routes. */
export function setReachRoute (routeFor: RouteFor): void {
  source = routeFor
}

/** For `nodeReachDial`'s `routeProvider`: the route of `origin`'s app, or undefined when it has none. */
export function reachRouteOf (origin: string): () => RouteProvider | undefined {
  return () => source?.(origin)?.provider
}

/** How a host on the integration path is opened over an app's route: the opener's rules, which judge every address. `origin` is the app whose route `route` reads, which main asks what tunnel that route leaves by. */
export interface ReachIntegration {
  readonly through: (route: () => RouteProvider | undefined, origin: string) => Pick<RouteProvider, 'connect'>
}

let integration: ReachIntegration | undefined

/** Called once at start by whoever builds the fronts. Until it is, a host on the integration path is dialled by no one. */
export function setReachIntegration (next: ReachIntegration | undefined): void {
  integration = next
}

/** For `nodeReachDial`'s `integrationHost`: the browser's table says which hosts are on the path. */
export function reachIntegrationHost (host: string): boolean {
  return isIntegrationHost(host)
}

/** For `nodeReachDial`'s `integrationRoute`: the way to open a host on the path over `origin`'s app's route, once main has given one. */
export function reachIntegrationOf (origin: string): () => Pick<RouteProvider, 'connect'> | undefined {
  return () => integration?.through(reachRouteOf(origin), origin)
}
