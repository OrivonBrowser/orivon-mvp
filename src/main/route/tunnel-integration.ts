// What a tunnel front does with a host on the integration path: the integration opener, over the tunnel the front's origin goes through.
// An address the name chain gave is dialled through the tunnel by address, and a name the person's order sent to the engine is handed to
// the tunnel as a name, which resolves it on its far side (ADR-0084), so nothing here looks a name up on this computer. Electron-free.

import type { Socket } from 'node:net'
import type { RouteProvider } from '../../broker/route/provider.js'
import { FrontRefusal } from './front.js'
import type { FrontTarget } from './front.js'
import type { FrontCounts } from './integration-counts.js'
import { CHROMIUM_CONNECT_WAIT_MS, createIntegrationOpener } from './integration-opener.js'
import type { IntegrationShared } from './integration-opener.js'
import { mainRoutePace } from './main-pace.js'

export const TUNNEL_NOT_AVAILABLE = 'The tunnel this name goes through is not available. Open Settings, then Tunnels, to see why.'

/** The `integration` option of a front, for the tunnel `provider` names now (read on every connection, so a changed tunnel applies to the next). */
export type TunnelIntegration = (provider: () => RouteProvider | undefined) => (target: FrontTarget) => Promise<Socket>

/** One opener for every tunnel front: they share the table, the chain's answers and the counts, and differ in the route each dials through. */
export function createTunnelIntegration (shared: IntegrationShared, counts: FrontCounts): TunnelIntegration {
  const open = createIntegrationOpener(shared)
  const pace = mainRoutePace(true)
  return (provider) => {
    const through = async (host: string, target: FrontTarget): Promise<Socket> => {
      const route = provider()
      if (route === undefined) throw new FrontRefusal(503, TUNNEL_NOT_AVAILABLE)
      return await route.connect(host, target.port, target.signal)
    }
    return async (target) => await open(target, {
      counts,
      pace,
      clientWaitMs: CHROMIUM_CONNECT_WAIT_MS,
      dialAddress: async (dialled, address) => await through(address, dialled),
      dialEngine: async (dialled) => await through(dialled.host, dialled)
    })
  }
}
