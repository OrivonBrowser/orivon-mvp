// Compares the files a site was sent with the same files from a second source, by the SHA-256 of their bytes: the core compares
// two sources without knowing either. Each file a page was sent whole is handed in once; the second source is mounted at the
// first of them, and each file is read from it and hashed in the background, after the page has its response. Off unless the
// person turned it on for the site, and a failure here is only recorded.

import { createHash } from 'node:crypto'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { MountedSite } from '../../resolution/providers.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { ProtocolRegistry, WalkedSite } from '../../registry.js'
import type { LoadChoice } from '../protocol.js'
import { Slots } from '../../resolution/slots.js'
import { clipMessage, MAX_CROSS_CHECK_DIFFERED, MAX_CROSS_CHECK_PATH, MAX_CROSS_CHECKS } from '../protocol.js'
import type { CrossCheckReport } from '../protocol.js'
import { MAX_BUFFERED_BYTES } from './buffer-budget.js'

/** Files read from the second source at once. */
export const MAX_CONCURRENT_COMPARES = 2
/** After the second source failed to mount, how long before a file asks it to mount again. */
export const SECOND_SOURCE_RETRY_MS = 30_000

export interface Candidate {
  readonly row: string
  readonly record: NameRecord
}

/** The second source of a site: the row, and how to mount its record by itself. */
export interface SecondSource {
  readonly row: string
  readonly mount: (signal: AbortSignal) => Promise<MountedSite>
}

/**
 * The candidate to compare with: the first one after the row that served the page, on a different row, that the person's order has
 * On. A row left on Ask is never taken, since reading from it would send requests the person has not said yes to.
 */
export function secondCandidateOf (served: string | undefined, candidates: readonly Candidate[], order: readonly LoadRow[]): Candidate | undefined {
  const on = (row: string): boolean => order.some((listed) => listed.id === row && listed.mode === 'on')
  const from = candidates.findIndex((candidate) => candidate.row === served) + 1
  return candidates.slice(from).find((candidate) => candidate.row !== served && on(candidate.row))
}

function whyFileFailed (path: string, error: unknown): string {
  if (error instanceof ResolutionError && error.failure === 'not-found') return `it has no ${path}`
  if (error instanceof Error && error.name === 'TimeoutError') return `${path} was not read from it in time`
  return clipMessage(`${path} could not be read from it (${error instanceof Error ? error.message : String(error)})`)
}

function whyMountFailed (error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') return 'it did not load in time'
  return clipMessage(`it did not load (${error instanceof Error ? error.message : String(error)})`)
}

export class CrossCheck {
  private readonly slots = new Slots(MAX_CONCURRENT_COMPARES)
  /** The paths handed in and not given up on: each is compared once, and no more than `MAX_CROSS_CHECKS` of them. */
  private readonly asked = new Set<string>()
  private readonly passedOver = new Set<string>()
  private second: Promise<MountedSite> | undefined
  private retryAt = 0
  private compared = 0
  private readonly differed: string[] = []
  private mountFailure: string | undefined
  private fileFailure: string | undefined

  /** `source`: undefined when the site has no second source. `timeoutMs`: the wait for the second source to mount, and for each file. */
  constructor (
    private readonly source: SecondSource | undefined,
    private readonly timeoutMs: () => number,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * Called once a file has been sent whole: `digest` is the SHA-256 of its bytes in hex. Returns at once; the file is read from the
   * second source and compared later, and nothing it does reaches the page.
   */
  compare (path: string, digest: string): void {
    const source = this.source
    if (source === undefined || path.length > MAX_CROSS_CHECK_PATH || this.asked.has(path) || this.asked.size >= MAX_CROSS_CHECKS || this.now() < this.retryAt) return
    this.asked.add(path)
    this.slots.run(async () => { await this.one(source, path, digest) }).catch(() => {})
  }

  /** Whether the file of `path` should be sent whole even to a browser that has it, so that it is compared: not compared yet, not passed over, and the check can still take one. */
  wants (path: string): boolean {
    return this.source !== undefined && path.length <= MAX_CROSS_CHECK_PATH && !this.asked.has(path) && !this.passedOver.has(path) && this.asked.size < MAX_CROSS_CHECKS && this.now() >= this.retryAt
  }

  /** The file of `path` cannot be compared (a listing, or one too large to hold), so `wants` is false for it from now on. */
  passOver (path: string): void {
    if (this.passedOver.size < MAX_CROSS_CHECKS) this.passedOver.add(path)
  }

  report (): CrossCheckReport {
    const failed = this.mountFailure ?? this.fileFailure
    return {
      ...(this.source !== undefined && { with: this.source.row }),
      compared: this.compared,
      differed: this.differed.map((path) => ({ path })),
      ...(failed !== undefined && { failed })
    }
  }

  private async secondSource (source: SecondSource): Promise<MountedSite> {
    if (this.second === undefined) {
      // Compares queued before a mount failed must not each mount again: the retry delay holds for them too.
      if (this.now() < this.retryAt) throw new Error('waiting to retry the second source')
      const mounting = source.mount(AbortSignal.timeout(this.timeoutMs()))
      this.second = mounting
      mounting.then(
        () => { this.mountFailure = undefined },
        (error: unknown) => {
          if (this.second === mounting) this.second = undefined
          this.mountFailure = whyMountFailed(error)
          this.retryAt = this.now() + SECOND_SOURCE_RETRY_MS
        }
      ).catch(() => {})
    }
    return await this.second
  }

  /** A file sent whole is a file of a size and kind the second source did not answer with, so the bytes certainly differ. */
  private differ (path: string): void {
    this.compared++
    if (this.differed.length < MAX_CROSS_CHECK_DIFFERED) this.differed.push(path)
  }

  /** Lets go of a connection the gatherer holds for a file that is not read. */
  private async release (file: { readonly body: AsyncIterable<Uint8Array> }): Promise<void> {
    try { await file.body[Symbol.asyncIterator]().return?.() } catch { /* nothing waits on it */ }
  }

  /** Never rejects: whatever goes wrong is the report's, not the page's. */
  private async one (source: SecondSource, path: string, digest: string): Promise<void> {
    let site: MountedSite
    try {
      site = await this.secondSource(source)
    } catch {
      // Told by the mount itself; the path may be asked again once the second source is tried again.
      this.asked.delete(path)
      return
    }
    try {
      const file = await site.open(path, undefined, AbortSignal.timeout(this.timeoutMs()))
      if (file.listing === true || file.size > MAX_BUFFERED_BYTES) {
        await this.release(file)
        this.differ(path)
        return
      }
      const hash = createHash('sha256')
      let read = 0
      for await (const chunk of file.body) {
        read += chunk.length
        if (read > MAX_BUFFERED_BYTES) {
          this.differ(path)
          return
        }
        hash.update(chunk)
      }
      if (hash.digest('hex') !== digest) this.differ(path)
      else this.compared++
    } catch (error) {
      this.fileFailure = whyFileFailed(path, error)
    }
  }
}

/** The cross-check of a mounted site: its second source is mounted by itself when the first file is compared, with no space of the page's (see serve/DESIGN.md). */
export function crossCheckOf (registry: ProtocolRegistry, name: string, records: readonly NameRecord[], site: MountedSite, candidates: WalkedSite['candidates'], order: readonly LoadRow[], held: Pick<LoadChoice, 'holdUnchecked' | 'holdsSiteData'>, timeoutMs: () => number, now: () => number): CrossCheck {
  const second = secondCandidateOf(site.servedFrom?.source, candidates, order)
  const hold = { ...(held.holdUnchecked !== undefined && { holdUnchecked: held.holdUnchecked }), ...(held.holdsSiteData === true && { holdsSiteData: true }) }
  const source = second === undefined ? undefined : { row: second.row, mount: async (signal: AbortSignal) => await registry.mountCandidate(name, second, records, { signal, ...hold }) }
  return new CrossCheck(source, timeoutMs, now)
}
