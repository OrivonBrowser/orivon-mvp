// What the Swarm package's page may ask about storage on Swarm: the node's state and the batches it holds, read and shown. The page can buy nothing and
// signs nothing: a command it sends that is not one of these three is not answered.
import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { LocalNodeState } from '../../../protocols/local-node/protocol.js'
import type { StorageView, SwarmStorage } from '../../../main/verifier/swarm-storage.js'

/** What the page shows of the node beside the storage: how many peers it has while it runs, and that a key an earlier version left in plain hex is still kept unprotected. */
export interface NodeFacts {
  readonly peers?: number
  readonly plainKeyLeft?: true
}

/** The storage view as the page gets it, with the node's facts. */
export type PageStorageView = StorageView & NodeFacts

/** The peers a node reports: only while it starts or runs. */
export function peersOf (state: LocalNodeState): number | undefined {
  return state.state === 'ready' || state.state === 'starting' ? state.peers : undefined
}

/** The storage view with the node's facts added: a fact that does not hold is left out, and a view with none to add is returned as it is. */
export function withNodeFacts (view: StorageView, facts: { readonly peers: number | undefined, readonly plainKeyLeft: boolean }): PageStorageView {
  if (facts.peers === undefined && !facts.plainKeyLeft) return view
  return { ...view, ...(facts.peers === undefined ? {} : { peers: facts.peers }), ...(facts.plainKeyLeft ? { plainKeyLeft: true as const } : {}) }
}

export interface StorageDomainDeps {
  readonly storage: SwarmStorage
  /** A private window has no node of this computer to show: it would show that this computer runs one. */
  readonly isPrivate: boolean
  /** Whether an earlier version's node wallet was left where it was, because the move into the node's page failed. */
  readonly earlierWalletLeft: () => boolean
  /** What the node reports now beside the storage: its peers, and whether a plain key of an earlier version is still kept. */
  readonly nodeFacts: () => { readonly peers: number | undefined, readonly plainKeyLeft: boolean }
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
        case 'view': {
          const view = withNodeFacts(deps.storage.view(), deps.nodeFacts())
          return deps.earlierWalletLeft() ? { ...view, earlierWalletLeft: true } : view
        }
        case 'read': return withNodeFacts(await deps.storage.read(), deps.nodeFacts())
        default: return withNodeFacts(await deps.storage.start(), deps.nodeFacts())
      }
    }
  }
}
