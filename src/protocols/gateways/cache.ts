// Verified answers kept between requests, and one in-flight fetch shared by
// every caller that wants the same key. Generic over the key: one reader keys it by
// content id and another by chunk address, and either way only bytes already checked
// against their address are ever remembered.

import type { Refusal } from '../resolution/providers.js'
import type { SlotClaim } from '../resolution/slots.js'

const CACHE_BYTES = 64 * 1024 * 1024
/** The most partitions whose forget `BlockCache.epoch` tells apart one by one; past it the oldest is folded into every other. */
const MAX_RETIRED = 1024

/** The one fetch a `SharedFetch` runs. `claim` is what its requests wait for a slot as, and may be raised while they wait. */
export type StartFetch = (signal: AbortSignal, onRefusal: (refusal: Refusal) => void, claim: SlotClaim) => Promise<Uint8Array>

/**
 * One fetch, shared by every caller that asks for the same key before it
 * settles -- `start` runs at most once, no matter how many `join`.
 *
 * A joiner's OWN `signal` races against the shared result: if it aborts
 * first, `join` rejects for that caller alone, and only when the LAST
 * joiner has left this way does the underlying fetch actually stop
 * (`start`'s own signal aborts). Every joiner still waiting when the fetch
 * settles gets the refusals a lying gateway earned, whether the fetch
 * succeeded or not, and whichever joiner's request triggered it. The fetch
 * stays behind (`SlotClaim`) only while every joiner asked from behind.
 */
export class SharedFetch {
  private readonly controller = new AbortController()
  private readonly refusals: Refusal[] = []
  private liveJoiners = 0
  private settled = false
  private readonly claim = { behind: true }
  private readonly result: Promise<Uint8Array>

  constructor (
    start: StartFetch,
    private readonly onSettled: () => void
  ) {
    this.result = start(this.controller.signal, (refusal) => { this.refusals.push(refusal) }, this.claim)
    // Always observed, whatever happens: a fetch every joiner has already
    // left (aborted) still needs its rejection caught here, or it becomes
    // an unhandled rejection in the process that started it.
    this.result.then(
      () => { this.settled = true; this.onSettled() },
      () => { this.settled = true; this.onSettled() }
    )
  }

  /** Stops the fetch, whoever still waits for it: each `join` that is waiting rejects with `reason`. A fetch that has ended is left as it is. */
  abort (reason: unknown): void {
    if (!this.settled) this.controller.abort(reason)
  }

  async join (signal: AbortSignal, onRefusal: (refusal: Refusal) => void, behind = false): Promise<Uint8Array> {
    // Checked before subscribing, not only via the 'abort' listener below --
    // adding a listener to a signal that has ALREADY fired never calls it
    // (the event already happened), so a caller joining with a signal that
    // was aborted moments earlier would otherwise wait out the full shared
    // fetch instead of giving up immediately, as this method's own contract
    // promises.
    if (signal.aborted) throw signal.reason
    if (!behind) this.claim.behind = false
    this.liveJoiners++
    let answered = false
    try {
      return await new Promise<Uint8Array>((resolve, reject) => {
        const onAbort = (): void => { reject(signal.reason) }
        signal.addEventListener('abort', onAbort, { once: true })
        const settle = (): void => { signal.removeEventListener('abort', onAbort); answered = true }
        this.result.then(
          (value) => { settle(); resolve(value) },
          (error: unknown) => { settle(); reject(error) }
        )
      })
    } finally {
      this.liveJoiners--
      if (this.liveJoiners === 0 && !this.settled) this.controller.abort(signal.reason)
      // A fetch that ended unverifiable is exactly the one whose report
      // must name the gateway that lied.
      if (answered) for (const refusal of this.refusals) onRefusal(refusal)
    }
  }
}

/** Where verified blocks are kept between requests, keyed by partition as
 * well as CID, and where an in-flight fetch for one is shared. */
export interface BlockMemory {
  remember: (partition: string, key: string, block: Uint8Array) => void
  recall: (partition: string, key: string) => Uint8Array | undefined
  /**
   * For a memory with a slower store behind its cache (the verifier host's chunks on disk): the block the store
   * holds for `key`, checked against its address, or undefined. Asked after `recall` found nothing. It reads the store
   * on a turn of the event loop of its own, so a caller that asks for hundreds at once does not hold the process while
   * they are read. Never rejects. `ran` is told where the check of the block ran, when the store made one: a worker
   * thread's number, or `host` for the thread that asked.
   */
  recallKept?: (partition: string, key: string, ran?: (on: number | 'host') => void) => Promise<Uint8Array | undefined>
  /** The in-flight fetch for `key` in `partition`, starting one with
   * `start` if none is already running. */
  share: (partition: string, key: string, start: StartFetch) => SharedFetch
}

/** For a mount with no partition: it keeps nothing and shares nothing, so
 * nothing it fetched can be timed later, and two callers never join the
 * same fetch across two such mounts either (A256 needs a real partition to
 * key on; two unpartitioned mounts have none in common by construction). */
export const NO_BLOCK_MEMORY: BlockMemory = {
  remember: () => {},
  recall: () => undefined,
  share: (_partition, _key, start) => new SharedFetch(start, () => {})
}

/**
 * Verified blocks, least recently used dropped first, keyed by partition as
 * well as CID: a block one site's pages fetched answers another site's
 * request no faster, so its timing tells that site nothing (A256). The same
 * partitioning applies to in-flight sharing, for the same reason.
 */
export class BlockCache implements BlockMemory {
  private readonly blocks = new Map<string, Uint8Array>()
  private readonly inFlight = new Map<string, SharedFetch>()
  /** The keys of fetches that were in flight when their space was forgotten and have not ended: what they report is dropped, since the space is gone. */
  private readonly retired = new Set<string>()
  private bytes = 0
  private forgets = 0
  /** What `epoch` answers for a partition that was not forgotten by name: raised by a forget of every partition, and by letting a partition's forget slip out of `retiredAt`. */
  private floor = 0
  /** For each partition forgotten by name, which forget it was: at most `MAX_RETIRED`, the oldest let go of first. */
  private readonly retiredAt = new Map<string, number>()

  /**
   * A number that is different once blocks kept for `partition` were dropped (a forget of it, or of every partition): a fetch that began under another number
   * is for a space that no longer exists, and must not keep what it fetched. It never goes down, so the same number means no forget came between.
   */
  epoch (partition: string): number {
    return Math.max(this.floor, this.retiredAt.get(partition) ?? 0)
  }

  remember (partition: string, key: string, block: Uint8Array): void {
    if (block.length > CACHE_BYTES) return
    const id = `${partition}\n${key}`
    if (this.retired.has(id)) return
    const replaced = this.blocks.get(id)
    if (replaced !== undefined) this.bytes -= replaced.length
    this.blocks.delete(id)
    this.blocks.set(id, block)
    this.bytes += block.length
    for (const [oldest, old] of this.blocks) {
      if (this.bytes <= CACHE_BYTES) break
      this.blocks.delete(oldest)
      this.bytes -= old.length
    }
  }

  recall (partition: string, key: string): Uint8Array | undefined {
    const id = `${partition}\n${key}`
    const block = this.blocks.get(id)
    if (block === undefined) return undefined
    this.blocks.delete(id)
    this.blocks.set(id, block)
    return block
  }

  /**
   * Drops every block kept for `partition`: a site's data was cleared, so nothing it fetched can answer a later request. A fetch of that partition that is still running is stopped and
   * is no longer shared, so a read that asks for its key afterwards starts one of its own; what the stopped fetch reports before it ends (a block it had already checked) is dropped.
   */
  forget (partition: string): void {
    this.forgets += 1
    this.retiredAt.delete(partition)
    this.retiredAt.set(partition, this.forgets)
    while (this.retiredAt.size > MAX_RETIRED) {
      const [oldest, at] = this.retiredAt.entries().next().value as [string, number]
      this.retiredAt.delete(oldest)
      this.floor = Math.max(this.floor, at)
    }
    const prefix = `${partition}\n`
    for (const [id, block] of this.blocks) {
      if (!id.startsWith(prefix)) continue
      this.blocks.delete(id)
      this.bytes -= block.length
    }
    for (const [id, fetch] of [...this.inFlight]) {
      if (!id.startsWith(prefix)) continue
      this.inFlight.delete(id)
      this.retired.add(id)
      fetch.abort(new Error('the space this block was fetched for was forgotten'))
    }
  }

  /** Drops every block kept, whatever its partition: the stamps they were kept under are all retired. Every fetch still running is stopped and no longer shared, as `forget` does for one partition's. */
  forgetAll (): void {
    this.forgets += 1
    this.floor = this.forgets
    this.retiredAt.clear()
    this.blocks.clear()
    this.bytes = 0
    for (const [id, fetch] of [...this.inFlight]) {
      this.inFlight.delete(id)
      this.retired.add(id)
      fetch.abort(new Error('the space this block was fetched for was forgotten'))
    }
  }

  share (partition: string, key: string, start: StartFetch): SharedFetch {
    const id = `${partition}\n${key}`
    const existing = this.inFlight.get(id)
    if (existing !== undefined) return existing
    const fetch: SharedFetch = new SharedFetch(start, () => {
      if (this.inFlight.get(id) === fetch) this.inFlight.delete(id)
      else this.retired.delete(id)
    })
    this.inFlight.set(id, fetch)
    return fetch
  }
}
