// The Ethereum nodes the person chose to answer a name's reads, in their order. The resolver asks them one after
// another and uses the first that answers; it never names a node, builds a connection or decides the order.

import type { AnsweredBy } from '../resolution/records.js'
import { HELIOS } from '../resolution/records.js'
import type { StepReport } from '../resolution/progress.js'

/**
 * What a request may carry beyond the method: `signal` ends it, `deadlineAt` (epoch milliseconds) is when its caller stops waiting, `ccipRead`
 * tells a node that follows offchain lookups itself whether to follow one for this `eth_call`, and `onLookup` is how the caller bounds and
 * reports the lookups a node in this process follows.
 */
export interface Eip1193Request {
  readonly method: string
  readonly params?: unknown
  readonly signal?: AbortSignal
  readonly deadlineAt?: number
  readonly ccipRead?: boolean
  /**
   * Called with the addresses of each offchain lookup a node in this process is about to follow for this call; it throws to refuse the lookup and
   * returns what to call when the lookup ends. A call that hands none is held to the node's own cap. A node main reaches counts its own lookups.
   */
  readonly onLookup?: (urls: readonly string[]) => () => void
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
  /**
   * The node follows an EIP-3668 lookup itself when a call tells it to, so the resolver follows none. `each-record`: a node main reaches, which
   * follows a few for one call, so the records are asked in one call told not to follow and, when that needed a lookup, one call each told to.
   * `whole-call`: the light client in this process, which follows as many as the call's `onLookup` allows, so the records are asked in one call told to follow.
   */
  readonly followsOffchain?: 'each-record' | 'whole-call'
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
