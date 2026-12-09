// The one door core uses to reach the Swarm package's main side: the internal domains its page asks, and the notice that tells the page the storage changed.
// It passes on the package's packet listing (`../listing.ts`). Nothing else under src/packages/swarm/ is imported from outside it but that listing, which the build's list of packets
// reads in plain Node. Tied to Electron through the pages' internal channel.
import type { Broker } from '../../../broker/broker-contracts.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { lendHostReport, lendHostValues } from '../../../main/integration-host/host-offer-hook.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { InternalPageId } from '../../../main/pages/internal-pages.js'
import type { FeedKeys } from '../publisher/feed-keys.js'
import type { SwarmPublisher } from '../publisher/ports.js'
import type { SwarmPublishStats } from '../publisher/stats.js'
import { configureSwarmStorage, swarmBatchReading, swarmPlainKeyLeft, swarmPublishNode, swarmStorage } from '../../../main/verifier/swarm-node-subsystem.js'
import { SWARM_PACKET } from '../listing.js'
import { SWARM_NODE_ID } from '../integration/declaration.js'
import { viewsOf } from '../integration/upload-report.js'
import type { JobView } from '../publisher/uploads.js'
import { lendPreviousNode } from './move/install-move.js'
import { fileHeldRows, memoryHeldRows } from './held-node-rows.js'
import { followNodeRow } from './node-follows-row.js'
import { fileOwnNodeMemory, memoryOwnNodeMemory } from './own-node-memory.js'
import type { NodeRowRegistry } from './node-follows-row.js'
import { notCarried } from './move/previous-node.js'
import { sweepEarlierSwarmFiles } from './move/swarm-chunk-sweep.js'
import { swarmOwnNodeDomain } from './own-node-domain.js'
import { sharedOwnNodeRelay } from './own-node-relay.js'
import { createSwarmSection } from './report-section.js'
import { peersOf, swarmStorageDomain, withNodeFacts } from './swarm-storage-domain.js'

export { SWARM_PACKET }
// What core builds and reads of the publisher that still answers the older codes' feeds, until the Swarm package's node page does: its installation, the registry that holds it, and its types.
export { installSwarmPublisher } from './publishing/install-publisher.js'
export type { PublisherInputs } from './publishing/install-publisher.js'
export { installedPublisher } from './publishing/installed.js'
export { OLD_UPLOAD_WORDS } from './publishing/old-codes.js'
export type { FeedKeys, SwarmPublisher, SwarmPublishStats }

/** The package's section of the bug report: the plain key and the batch are read here, and the node's page tells the key's state and the counts of its chain (`./report-section.ts`). Kept for the process, so a private window's registration does not forget them. */
const reportSection = createSwarmSection({ plainLeft: swarmPlainKeyLeft, batch: swarmBatchReading })

/** The pages that draw the package: its GUI is the package page. */
const PAGES: readonly InternalPageId[] = ['package-gui']

export interface SwarmPackageDeps {
  /** A private window has no node of this computer to show and no node of its own to name. */
  readonly isPrivate: boolean
  /** Tells the open pages `topic` happened, with `payload`. */
  readonly publish: (topic: string, payload: unknown, pages: readonly InternalPageId[]) => void
  /** The profile's folder, where an earlier version's node left its wallet and storage and an earlier build its chunk files; without it nothing is moved or deleted. */
  readonly folder: string | undefined
  /** The broker, read at each use: it is published after this is registered, and seals the earlier node's password for the node's page. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
  /** The registry of integrations: the node's rows follow the person's Swarm row in it, so no node runs for a person who switched Swarm off. */
  readonly integrations: NodeRowRegistry
}

/** The internal domains the package answers, by the name the page asks them under, and the wiring that keeps its page told. */
export function registerSwarmPackage ({ isPrivate, publish, folder, broker, integrations }: SwarmPackageDeps): { readonly swarmStorage: InternalDomain, readonly swarmOwnNode: InternalDomain } {
  // What the page shows of the node beside the storage: the peers the node reports and whether a key of an earlier version is still kept in plain hex.
  const nodeFacts = (): { readonly peers: number | undefined, readonly plainKeyLeft: boolean } => ({ peers: peersOf(swarmPublishNode.state()), plainKeyLeft: swarmPlainKeyLeft() })
  // The uploads the node's page makes are told by the page (`../integration/upload-report.ts`): sizes and phases, never a reference.
  let reported: readonly JobView[] = []
  const changed = (): void => { publish('swarmStorage.changed', withNodeFacts(swarmStorage.view(), nodeFacts()), PAGES) }
  configureSwarmStorage({ changed, uploads: () => reported })
  reportSection.install(SWARM_PACKET.name)
  const node = integrationPrincipal(originOf(SWARM_PACKET), SWARM_NODE_ID)
  // The page keeps the node the person named: the browser lends it the person's requests and takes back what it holds in the same report.
  const relay = sharedOwnNodeRelay()
  // Where that node is, and whether the person chose it, are remembered from the last run: the gate that keeps pages away from it is armed now, not when the node's page has loaded, and the older codes' feeds
  // never read a restart as the browser's node. A private session remembers nothing and has no node of its own to name.
  relay.remember(isPrivate || folder === undefined ? memoryOwnNodeMemory() : fileOwnNodeMemory(folder))
  if (node !== null) {
    lendHostValues(node, () => relay.lent())
    lendHostReport(node, (report) => {
      if ('uploads' in report) { reported = viewsOf(report); changed() }
      relay.take(report)
      reportSection.take(report)
    })
  }
  // An earlier version's node folder and key are lent to the node's page, while they are there, when its host starts: this runs before any host does.
  lendPreviousNode({ folder, isPrivate, origin: originOf(SWARM_PACKET), broker })
  // The chunks and the followed feeds an earlier build kept in the profile are deleted, in a private session too: nothing reads them, and a person who deletes a site must not keep them.
  if (folder !== undefined) sweepEarlierSwarmFiles(folder)
  // The node's page starts with the browser while one of its rows is not Off, so its rows follow the person's Swarm row: no node listens, or answers a site's call, for a person who chose Swarm off.
  // The rows it switched Off are written down in the profile's folder, so only those go back On.
  followNodeRow(integrations, originOf(SWARM_PACKET), isPrivate || folder === undefined ? memoryHeldRows() : fileHeldRows(folder))
  return {
    swarmStorage: swarmStorageDomain({ storage: swarmStorage, isPrivate, nodeFacts, earlierWalletLeft: () => folder !== undefined && notCarried(folder) }),
    swarmOwnNode: swarmOwnNodeDomain({ node: () => relay, isPrivate })
  }
}
