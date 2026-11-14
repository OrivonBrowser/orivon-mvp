// What a tunnel front does with a host on the integration path: the integration opener, over the tunnel the front's origin goes through.
// An address the name chain gave is dialled through the tunnel by address, and a name the person's order sent to the engine is handed to
// the tunnel as a name, which resolves it on its far side (ADR-0084), so nothing here looks a name up on this computer; a far side that says there is no such name
// ends the name in the verifier's "Nothing here", and any other failure to reach it in the tunnel's own 502. Electron-free.

import type { Socket } from 'node:net'
import { proxyReplyOf, SOCKS5_REPLY } from '../../broker/route/socks5.js'
import type { RouteProvider } from '../../broker/route/provider.js'
import { createAskLimit } from './ask-limit.js'
import { RelayRefusal } from './name-relay/relay-failures.js'
import { FrontRefusal } from './front.js'
import type { FrontTarget } from './front.js'
import type { FrontCounts } from './integration-counts.js'
import { CHROMIUM_CONNECT_WAIT_MS, createIntegrationOpener } from './integration-opener.js'
import type { IntegrationShared } from './integration-opener.js'
import { mainRoutePace } from './main-pace.js'
import type { TunnelKind } from './route-state.js'

export const TUNNEL_NOT_AVAILABLE = 'The tunnel this name goes through is not available. Open Settings, then Tunnels, to see why.'

/**
 * The `integration` option of a front, for the tunnel `provider` names now (read on every connection, so a changed tunnel applies to the next). `tunnel` is the tunnel
 * profile the front's identity is (Nym's, the proxy's, the third-party tunnel's), and undefined for the front of the whole browser's tunnel: the verifier host walks a chain for
 * a name on that route, and its own lookups leave by it. Each front it is made for holds its own places for connections waiting on the chain.
 */
export type TunnelIntegration = (provider: () => RouteProvider | undefined, tunnel: TunnelKind | undefined) => (target: FrontTarget) => Promise<Socket>

/** One opener for every tunnel front: they share the table, the chain's answers and the counts, and differ in the route each dials through. */
export function createTunnelIntegration (shared: IntegrationShared, counts: FrontCounts): TunnelIntegration {
  const open = createIntegrationOpener(shared)
  const pace = mainRoutePace(true)
  return (provider, tunnel) => {
    const asks = createAskLimit()
    const through = async (host: string, target: FrontTarget): Promise<Socket> => {
      const route = provider()
      if (route === undefined) throw new FrontRefusal(503, TUNNEL_NOT_AVAILABLE)
      return await route.connect(host, target.port, target.signal)
    }
    return async (target) => await open(target, {
      counts,
      pace,
      tunnel,
      asks,
      clientWaitMs: CHROMIUM_CONNECT_WAIT_MS,
      dialAddress: async (dialled, address) => await through(address, dialled),
      // Only "host unreachable", the reply for a lookup that found no such name, is the verifier's to word as "Nothing here"; a refusal by the destination, a timeout, a rule and a circuit fault
      // are failures to reach a name that may exist, so they end in the tunnel's 502 with nothing recorded. A Tor proxy gives it for any failed lookup: see README.md's `engine` answer.
      dialEngine: async (dialled) => {
        try {
          return await through(dialled.host, dialled)
        } catch (error) {
          throw proxyReplyOf(error) === SOCKS5_REPLY.HostUnreachable ? new RelayRefusal('not-found') : error
        }
      }
    })
  }
}
