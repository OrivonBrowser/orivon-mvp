// The light client the host runs in this process, as a node of the selection the person ordered (`../resolution/eth-net-selection.ts`).

import { HELIOS } from '../resolution/records.js'
import type { AnsweredBy } from '../resolution/records.js'
import type { EthNetEntry, EthNetSelection, Eip1193Provider } from '../resolution/eth-net-selection.js'

/**
 * A node that runs in this process, as an entry of the selection. Its identity, the name the person sees and whether it proves its answers are what `node` says of it:
 * nothing here decides which node that is or whether it counts as proven.
 */
export function processNodeEntry (node: AnsweredBy, provider: Eip1193Provider): EthNetEntry {
  return { id: node.id, name: node.provider, proven: node.proven, provider }
}

/** The light client the host runs, which proves every answer it gives, as a node of the selection. */
export function heliosEntry (provider: Eip1193Provider): EthNetEntry {
  return processNodeEntry(HELIOS, provider)
}

/** The selection of a browser whose only Ethereum node is the light client it runs. */
export function heliosOnly (provider: Eip1193Provider): EthNetSelection {
  const entry = heliosEntry(provider)
  return () => [entry]
}
