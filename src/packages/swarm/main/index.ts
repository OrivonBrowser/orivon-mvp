// The one door core uses to reach the Swarm package's main side: what the browser lends the node's page and takes back from its report. The package's own page asks the node's page itself, over the channel of
// its origin (`../gui/`), so the browser answers nothing for it. It passes on the package's packet listing (`../listing.ts`). Nothing else under src/packages/swarm/ is imported from outside it but that listing,
// which the build's list of packets reads in plain Node. Tied to Electron through the pages' internal channel.
import type { Broker } from '../../../broker/broker-contracts.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { lendHostReport, lendHostValues } from '../../../main/integration-host/host-offer-hook.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import type { FeedKeys } from '../publisher/feed-keys.js'
import type { SwarmPublisher } from '../publisher/ports.js'
import type { SwarmPublishStats } from '../publisher/stats.js'
import { setSwarmLeadBatch } from '../../../main/verifier/swarm-node-subsystem.js'
import { SWARM_PACKET } from '../listing.js'
import { SWARM_NODE_ID } from '../integration/declaration.js'
import { leadOfReport } from '../integration/gui-answer.js'
import { lendPreviousNode } from './move/install-move.js'
import { fileHeldRows, memoryHeldRows } from './held-node-rows.js'
import { followNodeRow } from './node-follows-row.js'
import type { NodeRowRegistry } from './node-follows-row.js'
import { sharedOwnNodeRelay } from './own-node-relay.js'

export { SWARM_PACKET }
// What core builds and reads of the publisher that still answers the older codes' feeds, until the Swarm package's node page does: its installation, the registry that holds it, and its types.
export { installSwarmPublisher } from './publishing/install-publisher.js'
export type { PublisherInputs } from './publishing/install-publisher.js'
export { installedPublisher } from './publishing/installed.js'
export type { FeedKeys, SwarmPublisher, SwarmPublishStats }

export interface SwarmPackageDeps {
  /** A private window has no node of this computer to move an earlier node's files into, and no row of the node to follow. */
  readonly isPrivate: boolean
  /** The profile's folder, where an earlier version's node left its wallet and storage; without it nothing is moved. */
  readonly folder: string | undefined
  /** The broker, read at each use: it is published after this is registered, and seals the earlier node's password for the node's page. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
  /** The registry of integrations: the node's rows follow the person's Swarm row in it, so no node runs for a person who switched Swarm off. */
  readonly integrations: NodeRowRegistry
}

/** Wires what the browser does for the Swarm node's page: the report it takes back, the earlier node it lends and the rows it follows. */
export function registerSwarmPackage ({ isPrivate, folder, broker, integrations }: SwarmPackageDeps): void {
  const node = integrationPrincipal(originOf(SWARM_PACKET), SWARM_NODE_ID)
  // The page keeps the node the person named: the browser lends it nothing but takes back what it holds in its report, which tells the gate that keeps pages away from that node where it is.
  const relay = sharedOwnNodeRelay()
  if (node !== null) {
    lendHostValues(node, () => relay.lent())
    lendHostReport(node, (report) => {
      // The best batch the page last listed is what a bug report says of its storage.
      const lead = leadOfReport(report)
      if (lead !== undefined) setSwarmLeadBatch(lead)
      relay.take(report)
    })
  }
  // An earlier version's node folder and key are lent to the node's page, while they are there, when its host starts: this runs before any host does.
  lendPreviousNode({ folder, isPrivate, origin: originOf(SWARM_PACKET), broker })
  // The node's page starts with the browser while one of its rows is not Off, so its rows follow the person's Swarm row: no node listens, or answers a site's call, for a person who chose Swarm off.
  // The rows it switched Off are written down in the profile's folder, so only those go back On.
  followNodeRow(integrations, originOf(SWARM_PACKET), isPrivate || folder === undefined ? memoryHeldRows() : fileHeldRows(folder))
}
