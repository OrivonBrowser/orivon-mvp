// The Ethereum nodes the person chose to answer a name's reads, in their order. The resolver asks them one after
// another and uses the first that answers; it never names a node, builds a connection or decides the order.

import type { AnsweredBy } from '../resolution/records.js'
import { HELIOS } from '../resolution/records.js'
import type { StepReport } from '../resolution/progress.js'

/**
 * What a request may carry beyond the method: `signal` ends it, `deadlineAt` (epoch milliseconds) is when its caller stops waiting, and `ccipRead`
 * tells a node that follows offchain lookups itself whether to follow one for this `eth_call` (a light client in this process ignores all three).
 */
export interface Eip1193Request {
  readonly method: string
  readonly params?: unknown
  readonly signal?: AbortSignal
  readonly deadlineAt?: number
  readonly ccipRead?: boolean
  /** Says what the node is doing while the request waits (a light client still syncing), for the step of the load that asked. A node with nothing to say ignores it. */
  readonly report?: StepReport
}

export interface Eip1193Provider {
  request: (args: Eip1193Request) => Promise<unknown>
}

/** One node that may answer. `proven`: it checks every answer against the consensus it follows, which decides whether a record read from it counts as proven. */
export interface EthNetEntry {
  readonly id: string
  /** The name the person sees; it is what a record's evidence says answered. */
  readonly name: string
  readonly proven: boolean
  readonly provider: Eip1193Provider
  /** The node follows an offchain lookup itself when a call tells it to, so the resolver follows none: it asks the node to, one record at a time. */
  readonly followsOffchain?: true
}

/** The nodes in the person's order, read at each resolution so a change of order applies to the next name. `host` is the name being resolved, which a node that is asked on its behalf says it serves. */
export type EthNetSelection = (load: { readonly host: string }) => readonly EthNetEntry[]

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

export function answeredBy (entry: EthNetEntry): AnsweredBy {
  return { id: entry.id, provider: entry.name, proven: entry.proven }
}
