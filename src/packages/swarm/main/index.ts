// The one door core uses to reach the Swarm package's main side: what the browser lends the node's page and takes back from its report. The package's own page asks the node's page itself, over the channel of
// its origin (`../gui/`), so the browser answers nothing for it. It passes on the package's packet listing (`../listing.ts`). Nothing else under src/packages/swarm/ is imported from outside it but that listing,
// which the build's list of packets reads in plain Node. Tied to Electron through the pages' internal channel.
import { join } from 'node:path'
import type { Broker } from '../../../broker/broker-contracts.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { lendHostReport, lendHostValues } from '../../../main/integration-host/host-offer-hook.js'
import { clockLeadValues } from '../../../main/verifier/node-clock.js'
import { modeOfEarlier } from '../../../main/integrations/builtins/loading.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { localNodeInputs } from '../../../main/verifier/local-nodes.js'
import { apiPortWordOf } from '../../../main/verifier/page-node.js'
import type { ApiPortWord } from '../../../main/verifier/page-node.js'
import type { CarriedRow } from '../../../main/integrations/registry-assembly.js'
import type { FeedKeys } from '../publisher/feed-keys.js'
import { SWARM_PACKET } from '../listing.js'
import { SWARM_API_PORT, SWARM_NODE_ID } from '../integration/declaration.js'
import { leadOfReport } from '../integration/gui-answer.js'
import { plainKeyLeft } from '../node-protocol/node-key.js'
import { SWARM_NODE_IDENTITY } from '../node-protocol/protocol.js'
import { lendPreviousNode } from './move/install-move.js'
import { fileHeldRows, memoryHeldRows } from './held-node-rows.js'
import { followNodeRow } from './node-follows-row.js'
import { configureSwarmNode, lendSwarmNode } from './node-subsystem.js'
import { fileOwnNodeMemory, memoryOwnNodeMemory } from './own-node-memory.js'
import type { NodeRowRegistry } from './node-follows-row.js'
import { sweepEarlierSwarmFiles } from './move/swarm-chunk-sweep.js'
import { sharedOwnNodeRelay } from './own-node-relay.js'
import { createSwarmSection } from './report-section.js'
import type { FeedOwners } from './feed-carry.js'
import { lendFeedCarry, lendFeedForget } from './lend-feed-carry.js'

export { SWARM_PACKET }
export type { FeedKeys }

/** The state of the best batch the node's page last listed, which its report tells when it reads its batches: what a bug report says of the node's storage. */
let lead = 'none'

/** What the Deletes and removals of this run did to the records an earlier version kept for the principals they ended: how many they dropped, and how many could not drop them all. The section of the bug report states them. */
const earlierFeeds = { dropped: 0, failed: 0 }

/** Where the node's API port stands at the broker, read when the report is made; set when the package is registered. */
let apiPortOf: () => ApiPortWord | undefined = () => undefined

/** The profile's folder, where the data directory of an earlier version's node is; set when the package is registered. */
let profileFolder: string | undefined

/** Whether a key an earlier version's node left in plain hex is still on this computer, unprotected until the page can seal it: what the node's note in the package's page reads. */
function swarmPlainKeyLeft (): boolean {
  if (profileFolder === undefined) return false
  try {
    return plainKeyLeft(join(profileFolder, SWARM_NODE_IDENTITY.name))
  } catch {
    return false
  }
}

/** The package's section of the bug report: the plain key and the batch are read here, and the node's page tells the key's state and the counts of its chain (`./report-section.ts`). Kept for the process, so a private window's registration does not forget them. */
const reportSection = createSwarmSection({ plainLeft: swarmPlainKeyLeft, batch: () => lead, counts: () => sharedOwnNodeRelay().counts(), chosen: () => sharedOwnNodeRelay().chosen(), earlierFeeds: () => earlierFeeds, apiPort: () => apiPortOf() })

export interface SwarmPackageDeps {
  /** A private window has no node of this computer to move an earlier node's files into, no row of the node to follow and no node of its own to name. */
  readonly isPrivate: boolean
  /** The profile's folder, where an earlier version's node left its wallet and storage and an earlier build its chunk files; without it nothing is moved or deleted. */
  readonly folder: string | undefined
  /** The broker, read at each use: it is published after this is registered, and seals the earlier node's password for the node's page. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
  /** The registry of integrations: the node's rows follow the person's Swarm row in it, so no node runs for a person who switched Swarm off. */
  readonly integrations: NodeRowRegistry
  /** Who may hold a feed an earlier version made, and the id each now has: the feeds are carried into the node's page once under those ids. Without it nothing is carried. */
  readonly feedOwners?: FeedOwners
  /** The earlier rows the build's packets took over, which say whether the person's earlier choice for the node left Swarm off: read at each use, since the registry's install publishes them after this is registered. */
  readonly rowCarries?: () => readonly CarriedRow[]
}

/** Wires what the browser does for the Swarm node's page: the report it takes back and the section it adds to the bug report, the earlier node it lends and the earlier files it deletes, and the rows it follows. */
export function registerSwarmPackage ({ isPrivate, folder, broker, integrations, feedOwners, rowCarries = () => [] }: SwarmPackageDeps): void {
  profileFolder = folder
  // The node: whether the person lets it run is their Swarm row (the earlier row's choice, until the registry holds the packet's rows); core follows it, asks for it and shows where it listens.
  configureSwarmNode({ enabled: () => modeOfEarlier(integrations.entries(), rowCarries(), 'swarm-node') !== 'off' })
  lendSwarmNode()
  reportSection.install(SWARM_PACKET.name)
  const node = integrationPrincipal(originOf(SWARM_PACKET), SWARM_NODE_ID)
  apiPortOf = () => node === null ? undefined : apiPortWordOf(localNodeInputs.holder(node, SWARM_API_PORT))
  // The page keeps the node the person named: the browser lends it the person's requests and takes back what it holds in the same report, which tells the gate that keeps pages away from that node where it is.
  const relay = sharedOwnNodeRelay()
  // Where that node is, and whether the person chose it, are remembered from the last run: the gate that keeps pages away from it is armed now, not when the node's page has loaded, and the older codes' feeds
  // never read a restart as the browser's node. A private session remembers nothing and has no node of its own to name.
  relay.remember(isPrivate || folder === undefined ? memoryOwnNodeMemory() : fileOwnNodeMemory(folder))
  if (node !== null) {
    lendHostValues(node, () => ({ ...relay.lent(), ...clockLeadValues() }))
    lendHostReport(node, (report) => {
      // The best batch the page last listed is what a bug report says of its storage.
      lead = leadOfReport(report) ?? lead
      relay.take(report)
      reportSection.take(report)
    })
  }
  // An earlier version's node folder and key are lent to the node's page, while they are there, when its host starts: this runs before any host does.
  lendPreviousNode({ folder, isPrivate, origin: originOf(SWARM_PACKET), broker })
  // The feeds an earlier version made are lent beside it, each under the id of the site it was made for.
  if (node !== null && folder !== undefined && !isPrivate && feedOwners !== undefined) lendFeedCarry({ folder, principal: node, broker, ...feedOwners })
  // A Delete of a site, or a removal of an integration, made before those feeds were carried leaves them in the earlier file, and the browser no longer knows the principal: it tells which principals it ended, and their records go.
  if (node !== null && folder !== undefined && !isPrivate) lendFeedForget({ folder, principal: node, counted: (what, by) => { earlierFeeds[what] = Math.min(earlierFeeds[what] + by, Number.MAX_SAFE_INTEGER) } })
  // The chunks and the followed feeds an earlier build kept in the profile are deleted, in a private session too: nothing reads them, and a person who deletes a site must not keep them.
  if (folder !== undefined) sweepEarlierSwarmFiles(folder)
  // The node's page starts with the browser while one of its rows is not Off, so its rows follow the person's Swarm row: no node listens, or answers a site's call, for a person who chose Swarm off.
  // The rows it switched Off are written down in the profile's folder, so only those go back On.
  followNodeRow(integrations, originOf(SWARM_PACKET), isPrivate || folder === undefined ? memoryHeldRows() : fileHeldRows(folder))
}
