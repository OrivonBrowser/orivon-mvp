// What a tunnel is called in a line the loading screen shows, in the words the Settings page and its error pages use for it.

import { RouteMeter } from '../route-pace.js'
import type { RoutePace } from '../route-pace.js'
import type { TunnelRoute } from './protocol.js'
import type { TunnelOfTable } from './serve/sites.js'

const TUNNEL_NAMES: Readonly<Record<TunnelRoute, string>> = { nym: 'Nym', socks5: 'your proxy', integration: 'the tunnel you installed' }

/** What the whole browser's tunnel is called, which the host is told no more of than that its front exists. */
const BROWSER_TUNNEL = 'the tunnel'

/** The tunnel a table of loads leaves through, for the step that waits on it: undefined when `route` keeps no count of what it has carried (a direct one). */
export function tunnelOfTable (route: RoutePace, tunnel: TunnelRoute | 'browser'): TunnelOfTable | undefined {
  return route instanceof RouteMeter ? { name: tunnel === 'browser' ? BROWSER_TUNNEL : TUNNEL_NAMES[tunnel], route } : undefined
}
