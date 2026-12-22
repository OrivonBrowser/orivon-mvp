// What a tunnel is called in a line the loading screen shows, in the words the Settings page and its error pages use for it.

import type { TunnelRoute } from './protocol.js'
import type { TunnelLatch } from './tunnel-latch.js'
import type { TunnelOfTable } from './serve/sites.js'

const TUNNEL_NAMES: Readonly<Record<TunnelRoute, string>> = { nym: 'Nym', socks5: 'your proxy', integration: 'the tunnel you installed' }

/** What `tunnel` is called in a sentence about it: the words the Settings page and the error pages use. */
export function tunnelNameOf (tunnel: TunnelRoute): string {
  return TUNNEL_NAMES[tunnel] ?? tunnel
}

/** What the whole browser's tunnel is called, which the host is told no more of than that its front exists. */
const BROWSER_TUNNEL = 'the tunnel'

/** The tunnel a table of loads leaves through, for the step that waits on it. */
export function tunnelOfTable (latch: TunnelLatch, tunnel: TunnelRoute | 'browser'): TunnelOfTable {
  return { name: tunnel === 'browser' ? BROWSER_TUNNEL : tunnelNameOf(tunnel), latch }
}
