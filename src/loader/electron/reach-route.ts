// Which route, if any, the third-party reach of an app's requests goes through, and which hosts it never dials. Main supplies
// each answer once, for the whole process; the loader reads it per request, so an app switched on or off, a namespace
// claimed or released, and a domain found or forgotten, are followed at once. A request made for a page of a website carries
// that page's way, which the answers depend on.

import type { CallWay, RouteFor, RouteProvider } from '../../broker/route/provider.js'
import { isIntegrationHost } from '../../protocols/integration-path-host.js'

let source: RouteFor | undefined

/** Called once at start by whoever owns the routes. */
export function setReachRoute (routeFor: RouteFor): void {
  source = routeFor
}

/** For `nodeReachDial`'s `routeProvider`: the route of `origin`'s app, for a page that leaves by `way` when one asks, or undefined when it has none. */
export function reachRouteOf (origin: string, way?: CallWay): () => RouteProvider | undefined {
  return () => source?.(origin, way)?.provider
}

/** How a host on the integration path is opened over an app's route: the opener's rules, which judge every address. `origin` is the app whose route `route` reads and `way` how the page that asks leaves, which main asks what tunnel that route leaves by. */
export interface ReachIntegration {
  readonly through: (route: () => RouteProvider | undefined, origin: string, way?: CallWay) => Pick<RouteProvider, 'connect'>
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
export function reachIntegrationOf (origin: string, way?: CallWay): () => Pick<RouteProvider, 'connect'> | undefined {
  return () => integration?.through(reachRouteOf(origin, way), origin, way)
}

/** Whether the third-party reach of the app at `origin` refuses a name: one under a domain found for a proxy or a tunnel integration (`protocols/found-domains.ts`) that the app's route does not carry, or under one switched off. Main answers; a refusal is noted in its log. */
export interface ReachFoundNames {
  readonly refuses: (origin: string, host: string, way?: CallWay) => boolean
}

let foundNames: ReachFoundNames | undefined

/** Called once at start by whoever holds the record of found domains. Until it is, no domain is found. */
export function setReachFoundNames (next: ReachFoundNames | undefined): void {
  foundNames = next
}

/** For `nodeReachDial`'s `foundName`: whether the request about to be dialled for `origin`'s app is for a name that is refused, read for every request. */
export function reachFoundNameOf (origin: string, way?: CallWay): (host: string) => boolean {
  return (host) => foundNames?.refuses(origin, host, way) === true
}
