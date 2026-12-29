// Blocks from trustless gateways, each hashed against its CID before any of
// it is returned. What the exporter reads is only ever what this file
// returned, so every link it walks is verified. The actual gateway
// scheduling (hedging, passes, cooldowns) lives in block-fetch.ts; the cache
// and the in-flight sharing in front of it are ../../../protocols/gateways/cache.ts.

import type { CID } from 'multiformats/cid'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { Refusal } from '../../../protocols/resolution/providers.js'
import { fetchVerifiedBlock } from './block-fetch.js'
import type { FetchDeps } from './block-fetch.js'
import { BlockCache } from '../../../protocols/gateways/cache.js'
import type { BlockMemory } from '../../../protocols/gateways/cache.js'
import type { Fetch, GatewayPool } from '../../../protocols/gateways/gateways.js'
import { lengthened } from './limits.js'
import type { IpfsLimits } from './limits.js'
import type { PieceTally } from '../../../protocols/resolution/piece-tally.js'

/** What the exporter's view and a path's read need of a source of blocks: the limits, and a block that is already verified. A source of gateways is one (`BlockSource`). */
export interface BlockReader {
  readonly limits: IpfsLimits
  get: (cid: CID, signal: AbortSignal, onRefusal: (refusal: Refusal) => void) => Promise<Uint8Array>
}

export class BlockSource implements BlockReader {
  private readonly served: ((gateway: string) => void) | undefined

  constructor (
    private readonly fetch: Fetch,
    private readonly pool: GatewayPool,
    readonly limits: IpfsLimits,
    private readonly cache: BlockMemory = new BlockCache(),
    /** The partition the blocks are kept in and fetched for, which holds its share of the pool's slots; none when empty. */
    private readonly partition = '',
    /** Counts each block this source takes from a gateway, for a load whose steps are listed; absent for one nobody watches. */
    private readonly tally?: PieceTally,
    /** True for a read only being kept for later (`behind`). */
    private readonly isBehind = false
  ) {
    this.served = tally === undefined ? undefined : (gateway) => { tally.answeredBy(gateway) }
  }

  /** The same source counting into `tally`, or counting nowhere: a document's read is counted apart from the files its page reads after it. */
  counting (tally?: PieceTally): BlockSource {
    return new BlockSource(this.fetch, this.pool, this.limits, this.cache, this.partition, tally, this.isBehind)
  }

  /** The same source waiting `patienceMs` for a block's first byte when that is longer than it waits (`lengthened`): the blocks, memory and tally are shared. */
  within (patienceMs: number): BlockSource {
    return new BlockSource(this.fetch, this.pool, lengthened(this.limits, patienceMs), this.cache, this.partition, this.tally, this.isBehind)
  }

  /** This source for a read only being kept for later: the same blocks and memory, giving way at the gateways to a read something waits on. */
  behind (): BlockSource {
    return new BlockSource(this.fetch, this.pool, this.limits, this.cache, this.partition, this.tally, true)
  }

  /** Throws a ResolutionError: `unsupported` for a CID this build cannot
   * verify at all, `unverifiable` once a gateway has lied or a block
   * breaks a limit, `unavailable` when none answered. */
  async get (cid: CID, signal: AbortSignal, onRefusal: (refusal: Refusal) => void): Promise<Uint8Array> {
    const key = cid.toString()
    const cached = this.cache.recall(this.partition, key)
    if (cached !== undefined) return cached

    const deps: FetchDeps = { fetch: this.fetch, pool: this.pool, limits: this.limits, ...(this.partition !== '' && { partition: this.partition }), ...(this.served !== undefined && { served: this.served }) }
    const shared = this.cache.share(this.partition, key, async (sharedSignal, sharedOnRefusal, claim) => {
      const bytes = await fetchVerifiedBlock(cid, { ...deps, claim }, sharedSignal, sharedOnRefusal)
      this.cache.remember(this.partition, key, bytes)
      return bytes
    })
    const bytes = await shared.join(signal, onRefusal, this.isBehind)
    this.tally?.add(bytes.length)
    return bytes
  }
}

export interface OpenBudget {
  blocks: number
  bytes: number
}

/** How many blocks one open reads before it lets the page's other work run. */
const BLOCKS_PER_TURN = 64

/** The next turn of the event loop, by a message: a timer of a hidden page is slowed. */
async function nextTurn (): Promise<void> {
  await new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => { port1.close(); resolve() }
    port2.postMessage(null)
  })
}

/**
 * The exporter's view for one open: every `get` counts against the
 * open's block and byte limits, cache hits included, since a depth bomb
 * made of cached blocks costs the same walk.
 */
export function blockstoreFor (source: BlockReader, budget: OpenBudget, signal: AbortSignal, onRefusal: (refusal: Refusal) => void): { get: (cid: CID) => AsyncGenerator<Uint8Array> } {
  return {
    async * get (cid: CID) {
      // A block held in memory comes back without a turn of the event loop, so a long walk of them is stopped, and paused, here.
      signal.throwIfAborted()
      budget.blocks++
      if (budget.blocks > source.limits.maxBlocksPerOpen) throw new ResolutionError('unverifiable', `more than ${String(source.limits.maxBlocksPerOpen)} blocks for one request`)
      if (budget.blocks % BLOCKS_PER_TURN === 0) await nextTurn()
      const bytes = await source.get(cid, signal, onRefusal)
      budget.bytes += bytes.length
      if (budget.bytes > source.limits.maxBytesPerOpen) throw new ResolutionError('unverifiable', `more than ${String(source.limits.maxBytesPerOpen)} bytes for one request`)
      yield bytes
    }
  }
}
