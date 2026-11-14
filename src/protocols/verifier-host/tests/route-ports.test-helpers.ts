// The ports a test host listens on, and the one a request for a website of a tunnel is made on: the route of a request is the one its connection arrived on.

import type { TunnelRoute } from '../protocol.js'
import type { RunningHost } from '../service.js'

/** A host that listens for every tunnel, each on a port the system chooses. */
export const EVERY_TUNNEL_PORT: Readonly<Record<TunnelRoute, number>> = { nym: 0, socks5: 0, integration: 0 }

/** The port of the listener a request for a website of `tunnel` is sent to, and the host's own road's when it is of none. */
export function portFor (host: Pick<RunningHost, 'port' | 'routePorts'>, tunnel: TunnelRoute | undefined): number {
  if (tunnel === undefined) return host.port
  const port = host.routePorts[tunnel]
  if (port === undefined) throw new Error(`the host does not listen for ${tunnel}`)
  return port
}
