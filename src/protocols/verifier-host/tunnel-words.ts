// What a tunnel is called in a line the loading screen shows, in the words the Settings page and its error pages use for it.

import type { HostConfig, TunnelRoute } from './protocol.js'
import type { TunnelLatch } from './tunnel-latch.js'
import type { TunnelOfTable } from './serve/sites.js'

/** What `tunnel` is called in a sentence about it: the name main gave it, or plain words for one main gave none (a tunnel that is gone). */
export function tunnelNameOf (tunnel: TunnelRoute, names?: HostConfig['tunnelNames']): string {
  return names?.[tunnel] ?? (tunnel === 'socks5' ? 'your proxy' : 'the tunnel you installed')
}

/** What the whole browser's tunnel is called, which the host is told no more of than that its front exists. */
const BROWSER_TUNNEL = 'the tunnel'

/** The tunnel a table of loads leaves through, for the step that waits on it. */
export function tunnelOfTable (latch: TunnelLatch, tunnel: TunnelRoute | 'browser', names: HostConfig['tunnelNames']): TunnelOfTable {
  return { name: tunnel === 'browser' ? BROWSER_TUNNEL : tunnelNameOf(tunnel, names), latch }
}
