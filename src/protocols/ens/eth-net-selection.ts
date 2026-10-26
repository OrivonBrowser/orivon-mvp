// The Ethereum nodes the person chose to answer a name's reads, in their order. The resolver asks them one after
// another and uses the first that answers; it never names a node, builds a connection or decides the order.

import type { AnsweredBy } from '../resolution/records.js'
import { HELIOS } from '../resolution/records.js'

export interface Eip1193Provider {
  request: (args: { method: string, params?: unknown }) => Promise<unknown>
}

/** One node that may answer. `proven`: it checks every answer against the consensus it follows, which decides whether a record read from it counts as proven. */
export interface EthNetEntry {
  readonly id: string
  /** The name the person sees; it is what a record's evidence says answered. */
  readonly name: string
  readonly proven: boolean
  readonly provider: Eip1193Provider
}

/** The nodes in the person's order, read at each resolution so a change of order applies to the next name. */
export type EthNetSelection = () => readonly EthNetEntry[]

export const HELIOS_ID = HELIOS.id

/** The selection of a browser whose only Ethereum node is the light client it runs. */
export function heliosOnly (provider: Eip1193Provider): EthNetSelection {
  const entry: EthNetEntry = { id: HELIOS_ID, name: HELIOS.provider, proven: HELIOS.proven, provider }
  return () => [entry]
}

export function answeredBy (entry: EthNetEntry): AnsweredBy {
  return { id: entry.id, provider: entry.name, proven: entry.proven }
}
