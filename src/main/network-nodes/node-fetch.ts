// How a node Orivon runs in the main process reaches the network. It has an identity of its own, as a local node has: while
// "Use tunnel to run network nodes" holds, its requests are HTTPS over a SOCKS5 route signed in as `local-node:<name>`, and
// nothing falls back to a direct socket when that route is gone. Otherwise it leaves as the local nodes do beside the tunnel:
// in the session that follows the system's proxy alone while the browser is on the tunnel, in the ordinary one while it is not.

import { createSocks5Provider } from '../../broker/route/socks5.js'
import type { RouteProvider } from '../../broker/route/provider.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import { routedFetch } from '../../protocols/local-node/node-route.js'
import { PROXY_TIMEOUT_MS } from '../../protocols/local-node/route-source.js'
import type { RouteEndpoint } from '../../protocols/local-node/protocol.js'

export interface NodeFetchDeps {
  /** Resolves once the sessions have settled on the tunnel setting (`ownRequestsSettled`), so the choice below is read from a settled state. */
  readonly settled: () => Promise<void>
  /** Whether a node must run through the tunnel now (`nodesRunThroughTunnel`). */
  readonly throughTunnel: () => boolean
  /** Whether the whole browser is on the tunnel now, so that the ordinary session is the tunnel's. */
  readonly browserTunnelled: () => boolean
  /** Where the node named `name` reaches the network through the tunnel, signed in as itself; rejects when the tunnel cannot carry it. */
  readonly endpoint: (name: string) => Promise<RouteEndpoint>
  /** Called when an address `endpoint` handed out stops being right. Returns the removal. */
  readonly onMoved: (listener: () => void) => () => void
  /** A fetch in the session that follows the system's proxy alone; undefined while no routes run. */
  readonly direct: () => WebFetch | undefined
  /** A fetch in the ordinary session, used while the browser is not on the tunnel. */
  readonly ordinary: WebFetch
  /** Trust for a test's certificate. */
  readonly tls?: Parameters<typeof routedFetch>[1]
}

/** The fetch of the node `name`: a request about no site, made under the node's own name. */
export function createNodeFetch (name: string, deps: NodeFetchDeps): WebFetch {
  let routed: WebFetch | undefined
  deps.onMoved(() => { routed = undefined })
  const source = async (): Promise<RouteProvider> => {
    const endpoint = await deps.endpoint(name)
    return createSocks5Provider({ host: endpoint.host, port: endpoint.port, credentials: { userId: endpoint.userId, password: endpoint.password }, timeoutMs: PROXY_TIMEOUT_MS })
  }
  return async (url, init) => {
    await deps.settled()
    if (deps.throughTunnel()) {
      routed ??= routedFetch(source, deps.tls)
      return await routed(url, init)
    }
    if (!deps.browserTunnelled()) return await deps.ordinary(url, init)
    const direct = deps.direct()
    if (direct === undefined) throw new Error('the session outside the tunnel is not available, so this is not asked')
    return await direct(url, init)
  }
}
