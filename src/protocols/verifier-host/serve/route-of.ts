// Which route a request to the verifier travels, and how patient that route is. A request's route is the one its connection arrived on, never a mark in the request.

import type { IncomingMessage } from 'node:http'
import type { RoutePace } from '../../route-pace.js'
import type { FetchRoute, TunnelRoute } from '../protocol.js'

/** The tunnels a front can be on, one entry for each, so a tunnel this build gains cannot be left without a listener. */
const TUNNELS: Readonly<Record<TunnelRoute, true>> = { nym: true, socks5: true, integration: true }

/** Every tunnel a front may be on. */
export const TUNNEL_ROUTES = Object.keys(TUNNELS) as readonly TunnelRoute[]

/**
 * The route of each loopback port the host listens on: one for the host's own road and one for each tunnel. The shell's fronts splice a connection to the listener of the route they
 * ask the name chain on, so the route is a property of the connection and is known before the first byte of the first request, which a mark in the request is not: the shell stamps a
 * request before the connection that carries it exists, and cannot yet say what the front will decide for its host.
 */
export class ListenerRoutes {
  readonly #routes = new Map<number, FetchRoute>()

  /** Says that every connection accepted on `port` is `route`'s. A port is one route's: binding it to another throws. */
  bind (port: number, route: FetchRoute): void {
    const held = this.#routes.get(port)
    if (held !== undefined && held !== route) throw new Error(`port ${String(port)} is already the ${held} route's`)
    this.#routes.set(port, route)
  }

  /** The route bound to `port`, or undefined for a port none was bound to, which the caller refuses: reading it as direct would send a connection of a tunnel's profile outside it. */
  routeOn (port: number): FetchRoute | undefined {
    return this.#routes.get(port)
  }
}

/**
 * How this request's fetches must leave: through the tunnel whose listener its connection arrived on, when it is a website in a tunnel's profile, and directly when it arrived on the own
 * road's. Nothing the request says counts, so a page cannot name its own route and a request sent while its host was undecided is its connection's like any other. Undefined for a
 * connection on a port no route was bound to, and for one whose socket is gone, which the caller refuses. A server given no `listeners` has the one road, the direct.
 */
export function routeOf (req: IncomingMessage, listeners: ListenerRoutes | undefined): FetchRoute | undefined {
  if (listeners === undefined) return 'direct'
  const port = req.socket.localPort
  return port === undefined ? undefined : listeners.routeOn(port)
}

/** The pace of each route a request may travel: how long a failed read waits before it is made again. */
export interface ServeRoutes {
  readonly direct: RoutePace
  /** The pace of a tunnel's websites: asked at each read, since a tunnel's is made when its first website is. */
  readonly tunnel: (route: TunnelRoute) => RoutePace
  /** The route of each port the server listens on; none for a server with the one road, the direct (`routeOf`). */
  readonly listeners?: ListenerRoutes
  /** Whether the system's proxy, which carries what goes direct, asks for a sign-in nobody has given. */
  readonly proxyAsks?: () => boolean
  /** Whether the network that carries what goes direct lets no longer answer of an Ethereum server through. */
  readonly cutShort?: () => boolean
}

export function paceOf (route: FetchRoute, routes: ServeRoutes): RoutePace {
  return route === 'direct' ? routes.direct : routes.tunnel(route)
}

