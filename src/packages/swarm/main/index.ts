// The one door core uses to reach the Swarm package's main side: the internal domains its page asks, and the notice that tells the page the storage changed.
// It passes on the package's packet listing (`../listing.ts`). Nothing else under src/packages/swarm/ is imported from outside it but that listing, which the build's list of packets
// reads in plain Node. Tied to Electron through the question the purchase is asked in.
import type { Broker } from '../../../broker/broker-contracts.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { InternalPageId } from '../../../main/pages/internal-pages.js'
import { askQuestion } from '../../../main/shell/question/ask-question.js'
import { installedPublisher } from '../../../main/swarm-publish/installed.js'
import { configureSwarmStorage, swarmStorage } from '../../../main/verifier/swarm-node-subsystem.js'
import { SWARM_PACKET } from '../listing.js'
import { lendPreviousNode } from './move/install-move.js'
import { notCarried } from './move/previous-node.js'
import { swarmOwnNodeDomain } from './own-node-domain.js'
import { swarmStorageDomain } from './swarm-storage-domain.js'

export { SWARM_PACKET }

/** The pages that draw the package: its GUI is the package page. */
const PAGES: readonly InternalPageId[] = ['package-gui']

export interface SwarmPackageDeps {
  /** A private window has no node wallet to show and no node of its own to name. */
  readonly isPrivate: boolean
  /** Tells the open pages `topic` happened, with `payload`. */
  readonly publish: (topic: string, payload: unknown, pages: readonly InternalPageId[]) => void
  /** The profile's folder, where an earlier version's node left its wallet and storage; without it nothing is moved. */
  readonly folder: string | undefined
  /** The broker, read at each use: it is published after this is registered, and seals the earlier node's password for the node's page. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
}

/** The internal domains the package answers, by the name the page asks them under, and the wiring that keeps its page told. */
export function registerSwarmPackage ({ isPrivate, publish, folder, broker }: SwarmPackageDeps): { readonly swarmStorage: InternalDomain, readonly swarmOwnNode: InternalDomain } {
  configureSwarmStorage({ changed: () => { publish('swarmStorage.changed', swarmStorage.view(), PAGES) } })
  // An earlier version's node folder and key are lent to the node's page, while they are there, when its host starts: this runs before any host does.
  lendPreviousNode({ folder, isPrivate, origin: originOf(SWARM_PACKET), broker })
  return {
    swarmStorage: swarmStorageDomain({ storage: swarmStorage, isPrivate, earlierWalletLeft: () => folder !== undefined && notCarried(folder), ask: async (caller, spec) => await askQuestion({ contents: caller.contents }, spec, { endOnNavigation: true }) }),
    swarmOwnNode: swarmOwnNodeDomain({ node: () => installedPublisher()?.ownNode, isPrivate })
  }
}
