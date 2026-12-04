// The Ethereum nodes the person put in order, as the host holds them: the light client it runs, which it asks inside this process
// wherever it sits in the order, and any other node, which only main reaches and which the host asks through main (`node-asker.ts`).
// The list is main's to change while the host runs (`eth-providers`); the selection below reads it at each resolution.

import { heliosEntry } from '../ens/eth-net-selection.js'
import type { Eip1193Provider, EthNetEntry, EthNetSelection } from '../resolution/eth-net-selection.js'
import type { CcipRequest } from '../resolution/eth-call.js'
import { lightClientEntry } from './lookup-following.js'
import { ethNodeProvider } from './eth-node-provider.js'
import { createNodeAsker } from './node-asker.js'
import type { NodeAsker } from './node-asker.js'
import { ETH_HANDLE_PATTERN, ETH_NODE_STATES, MAX_ETH_PROVIDERS } from './protocol.js'
import type { EthProviderEntry, FromHost } from './protocol.js'
import { MAX_NODE_NAME } from '../resolution/records.js'

export interface EthNodes {
  /**
   * The nodes of the person's order for a resolution; the light client's place is left out when `helios` is undefined (it does not run). With a
   * `ccipRequest` the light client follows an offchain lookup itself, as a node main reaches does, which a read of a name needs; without one it
   * follows none, which a read of a contract does not need.
   */
  readonly selection: (helios: Eip1193Provider | undefined, ccipRequest?: CcipRequest) => EthNetSelection
  /** The person's order changed. */
  readonly set: (providers: readonly EthProviderEntry[]) => void
  /** Whether some node other than the light client is asked. */
  readonly hasNodes: () => boolean
  /** Whether the light client is the first node asked, which is when its wait is the one to report. */
  readonly heliosFirst: () => boolean
  /** Main's answers to the calls the host made. */
  readonly asker: NodeAsker
}

const HELIOS_ALONE: readonly EthProviderEntry[] = [{ kind: 'helios' }]

/** The entries of `list` that are what main sends, at most the most there may be: a malformed one is not a node to ask. */
function wellFormed (list: readonly unknown[]): EthProviderEntry[] {
  const seen = new Set<string>()
  const kept: EthProviderEntry[] = []
  for (const entry of list.slice(0, MAX_ETH_PROVIDERS)) {
    const found = entry as Partial<{ kind: string, handle: unknown, name: unknown, state: unknown }> | null
    if (found?.kind === 'helios' && !seen.has('helios')) {
      seen.add('helios')
      kept.push({ kind: 'helios' })
    } else if (found?.kind === 'node' && typeof found.handle === 'string' && ETH_HANDLE_PATTERN.test(found.handle) && !seen.has(found.handle) && typeof found.name === 'string' && found.name.length > 0 && found.name.length <= MAX_NODE_NAME) {
      seen.add(found.handle)
      const state = ETH_NODE_STATES.find((each) => each === found.state)
      kept.push({ kind: 'node', handle: found.handle, name: found.name, ...(state !== undefined && { state }) })
    }
  }
  return kept
}

export function createEthNodes (initial: readonly EthProviderEntry[] | undefined, post: (message: FromHost) => void): EthNodes {
  let providers = initial === undefined ? HELIOS_ALONE : wellFormed(initial)
  const asker = createNodeAsker(post)
  return {
    asker,
    set: (next) => { providers = wellFormed(next) },
    hasNodes: () => providers.some((entry) => entry.kind === 'node'),
    heliosFirst: () => providers[0]?.kind === 'helios',
    selection: (helios, ccipRequest) => ({ host }) => providers.flatMap((entry): EthNetEntry[] => {
      if (entry.kind === 'helios') return helios === undefined ? [] : [ccipRequest === undefined ? heliosEntry(helios) : lightClientEntry(helios, ccipRequest)]
      const provider = ethNodeProvider({ handle: entry.handle, name: entry.name, onBehalfOf: `load of ${host}`, ...(entry.state !== undefined && { state: entry.state }) }, asker)
      // Whether it proves is what it said of the answers it gave this resolution, not a fact of the node: read after them, as a record is judged.
      return [{ id: entry.handle, name: entry.name, get proven () { return provider.proven }, followsOffchain: 'each-record', provider }]
    })
  }
}
