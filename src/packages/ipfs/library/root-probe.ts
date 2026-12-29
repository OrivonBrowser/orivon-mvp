// Whether any source serves the root block of the content a name points at, asked before the walk takes it.

import type { CID } from 'multiformats/cid'
import { NO_BLOCK_MEMORY } from '../../../protocols/gateways/cache.js'
import type { BlockMemory } from '../../../protocols/gateways/cache.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { Refusal } from '../../../protocols/resolution/providers.js'
import { shortDnslinkValue } from '../../../protocols/resolution/pointer-text.js'
import type { BlockSource } from './blockstore.js'

/**
 * Reads the root block through `source`, which verifies it. Throws a ResolutionError: `unavailable` in words that name the
 * DNSLink value (when the pointer is one) when no source served it in time (the walk's sub-deadline aborts `signal`, and the walk then says so itself), and
 * rethrows whatever else the read threw unchanged, so the walk weighs it as it does any mount: a lie counts against this row only, a broken limit ends the load.
 */
export async function probeRoot (source: BlockSource, root: CID, value: string | undefined, signal: AbortSignal, onRefusal: (refusal: Refusal) => void): Promise<Uint8Array> {
  try {
    return await source.get(root, signal, onRefusal)
  } catch (error) {
    if (!(error instanceof ResolutionError) || error.failure !== 'unavailable') throw error
    throw new ResolutionError('unavailable', value === undefined ? `no source served the root block of its content (${error.message})` : `no source served the root of its DNSLink value ${shortDnslinkValue(value)} (${error.message})`)
  }
}

/** The memory of a mount that keeps nothing, except the one block its probe read, so the first open does not fetch the root again. */
export function holdingBlock (key: string, bytes: Uint8Array): BlockMemory {
  return { ...NO_BLOCK_MEMORY, recall: (_partition, wanted) => wanted === key ? bytes : undefined }
}
