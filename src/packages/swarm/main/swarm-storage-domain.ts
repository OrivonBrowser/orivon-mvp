// What the Swarm package's page may ask about storage on Swarm: the node's state and the batches it holds, read and shown. The page can buy nothing and
// signs nothing: a command it sends that is not one of these three is not answered.
import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { SwarmStorage } from '../../../main/verifier/swarm-storage.js'

export interface StorageDomainDeps {
  readonly storage: SwarmStorage
  /** A private window has no node of this computer to show: it would show that this computer runs one. */
  readonly isPrivate: boolean
  /** Whether an earlier version's node wallet was left where it was, because the move into the node's page failed. */
  readonly earlierWalletLeft: () => boolean
}

function typeOf (command: unknown): unknown {
  return typeof command === 'object' && command !== null ? (command as { type?: unknown }).type : undefined
}

export function swarmStorageDomain (deps: StorageDomainDeps): InternalDomain {
  return {
    pages: ['package-gui'],
    handle: async (command) => {
      const type = typeOf(command)
      if (type !== 'view' && type !== 'read' && type !== 'start') return undefined
      if (deps.isPrivate) return { unavailable: 'private' }
      switch (type) {
        // The first look says, when it is so, that the wallet of an earlier version's node was left where it was: the page then tells the person.
        case 'view': return deps.earlierWalletLeft() ? { ...deps.storage.view(), earlierWalletLeft: true } : deps.storage.view()
        case 'read': return await deps.storage.read()
        default: return await deps.storage.start()
      }
    }
  }
}
