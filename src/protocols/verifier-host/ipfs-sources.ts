// The row `ipfs-node` of the load order: a gatherer over the node Orivon runs on this computer, held until the node is ready. A node that
// cannot serve says so as `unavailable`, in the words the error page shows, so the walk can offer the next row (the public gateways, when
// the person has them set to Ask) and nothing is sent to it before they say so.

import type { DataGatherer, MountHints, MountedSite } from '../resolution/providers.js'
import { ResolutionError } from '../resolution/records.js'
import type { NameRecord } from '../resolution/records.js'

export interface NodeSource {
  /** The gatherer that reads blocks from the node's endpoint. */
  readonly gatherer: DataGatherer
  /** Resolves once the node can serve; rejects with the reason in words when it cannot. */
  readonly ready: (signal: AbortSignal) => Promise<void>
}

function reasonOf (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function nodeSource (parts: NodeSource): DataGatherer {
  return {
    id: 'ipfs-node',
    supports: (records) => parts.gatherer.supports(records),
    async mount (name: string, records: readonly NameRecord[], signal = new AbortController().signal, partition?: string, hints?: MountHints): Promise<MountedSite> {
      try {
        await parts.ready(signal)
      } catch (error) {
        if (signal.aborted) throw new ResolutionError('unavailable', "Orivon's IPFS node was not ready in time to load this site")
        throw new ResolutionError('unavailable', `Orivon's IPFS node cannot load this site: ${reasonOf(error)}`)
      }
      try {
        return await parts.gatherer.mount(name, records, signal, partition, hints)
      } catch (error) {
        // The time ran out while the node searched: that is "could not get it" too.
        if (signal.aborted) throw new ResolutionError('unavailable', "Orivon's IPFS node did not find this site in time")
        // Only "could not get it" is cured by another source: a lie, or a name with nothing behind it, is the same everywhere.
        if (!(error instanceof ResolutionError) || error.failure !== 'unavailable') throw error
        throw new ResolutionError('unavailable', `Orivon's IPFS node could not load this site: ${reasonOf(error)}`)
      }
    }
  }
}
