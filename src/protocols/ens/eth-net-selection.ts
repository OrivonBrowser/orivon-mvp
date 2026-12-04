// The light client Orivon runs, as a node of the selection the person ordered (`../resolution/eth-net-selection.ts`).

import { HELIOS } from '../resolution/records.js'
import type { EthNetEntry, EthNetSelection, Eip1193Provider } from '../resolution/eth-net-selection.js'

export const HELIOS_ID = HELIOS.id

/** The light client Orivon runs, which proves every answer it gives, as a node of the selection. */
export function heliosEntry (provider: Eip1193Provider): EthNetEntry {
  return { id: HELIOS_ID, name: HELIOS.provider, proven: HELIOS.proven, provider }
}

/** The selection of a browser whose only Ethereum node is the light client it runs. */
export function heliosOnly (provider: Eip1193Provider): EthNetSelection {
  const entry = heliosEntry(provider)
  return () => [entry]
}
