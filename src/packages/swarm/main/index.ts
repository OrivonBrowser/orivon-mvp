// The one door core uses to reach the Swarm package's main side: the internal domains its page asks, and the notice that tells the page the storage changed.
// Nothing else under src/packages/swarm/ is imported from outside it. Tied to Electron through the question the purchase is asked in.
import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { InternalPageId } from '../../../main/pages/internal-pages.js'
import { askQuestion } from '../../../main/shell/question/ask-question.js'
import { installedPublisher } from '../../../main/swarm-publish/installed.js'
import { configureSwarmStorage, swarmStorage } from '../../../main/verifier/swarm-node-subsystem.js'
import { swarmOwnNodeDomain } from './own-node-domain.js'
import { swarmStorageDomain } from './swarm-storage-domain.js'

export { SWARM_PACKET } from '../integration/listing.js'

/** The pages that draw the package: its GUI is the package page. */
const PAGES: readonly InternalPageId[] = ['package-gui']

export interface SwarmPackageDeps {
  /** A private window has no node wallet to show and no node of its own to name. */
  readonly isPrivate: boolean
  /** Tells the open pages `topic` happened, with `payload`. */
  readonly publish: (topic: string, payload: unknown, pages: readonly InternalPageId[]) => void
}

/** The internal domains the package answers, by the name the page asks them under, and the wiring that keeps its page told. */
export function registerSwarmPackage ({ isPrivate, publish }: SwarmPackageDeps): { readonly swarmStorage: InternalDomain, readonly swarmOwnNode: InternalDomain } {
  configureSwarmStorage({ changed: () => { publish('swarmStorage.changed', swarmStorage.view(), PAGES) } })
  return {
    swarmStorage: swarmStorageDomain({ storage: swarmStorage, isPrivate, ask: async (caller, spec) => await askQuestion({ contents: caller.contents }, spec, { endOnNavigation: true }) }),
    swarmOwnNode: swarmOwnNodeDomain({ node: () => installedPublisher()?.ownNode, isPrivate })
  }
}
