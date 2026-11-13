// Which route a request to the verifier travels, and how patient that route is. Pure over the request's headers.

import type { IncomingMessage } from 'node:http'
import { ROUTE_HEADER } from '../../../loader/fetch/content-root.js'
import type { RoutePace } from '../../route-pace.js'
import type { FetchRoute, TunnelRoute } from '../protocol.js'

/** The marks the shell puts on a website in a tunnel's profile: one for each tunnel, so a tunnel this build gains cannot be left unlisted. */
const TUNNEL_MARKS: Readonly<Record<TunnelRoute, true>> = { nym: true, socks5: true, integration: true }

/** Every tunnel a request may be marked with. */
export const TUNNEL_ROUTES = Object.keys(TUNNEL_MARKS) as readonly TunnelRoute[]

/**
 * How this request's fetches must leave: through the tunnel the shell marked it with, when it is a website in a tunnel's
 * profile. The shell sets or strips the mark on every request of a website session, so a page cannot name its own; and a
 * request with no mark is a direct website's, never a tunnel profile's. A mark that is not one of the tunnels is undefined, which
 * the caller refuses: reading it as direct would send a website that was marked for a tunnel this host does not know outside it.
 */
export function routeOf (req: IncomingMessage): FetchRoute | undefined {
  const marked = req.headers[ROUTE_HEADER]
  if (marked === undefined || marked === '') return 'direct'
  return typeof marked === 'string' && Object.hasOwn(TUNNEL_MARKS, marked) ? marked as TunnelRoute : undefined
}

/** The pace of each route a request may travel: how long a failed read waits before it is made again. */
export interface ServeRoutes {
  readonly direct: RoutePace
  /** The pace of a tunnel's websites: asked at each read, since a tunnel's is made when its first website is. */
  readonly tunnel: (route: TunnelRoute) => RoutePace
}

export function paceOf (route: FetchRoute, routes: ServeRoutes): RoutePace {
  return route === 'direct' ? routes.direct : routes.tunnel(route)
}

