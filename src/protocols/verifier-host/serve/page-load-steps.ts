// The steps a table's mounts record, and the page loads that claim them. Every mount a table keeps in a partition records its steps in a
// `LoadProgress` and tells no one; the page load that starts the mount or joins it claims them, and only a claimed load is posted to main.
// The latest document served to a page is remembered with its load, which counts the files the page asks for after it.

import { LoadProgress, NO_PROGRESS, openStep } from '../../resolution/progress.js'
import type { StepHandle } from '../../resolution/progress.js'
import { inLoad } from '../tunnel-latch.js'
import { carriedNames, noteLoadEnd } from './load-line.js'
import type { InstalledRows } from '../../resolution/load-order.js'
import type { TunnelLatch } from '../tunnel-latch.js'

/** A tunnel a load may wait on: what the person calls it, and the latch that says whether a request through it has been answered yet. */
export interface TunnelOfTable {
  readonly name: string
  readonly latch: Pick<TunnelLatch, 'hasAnswered' | 'watch'>
}

/** Starts telling main how a page load stands: the steps it has, and each change after. */
export type ProgressPost = (progress: LoadProgress, host: string, partition: string) => void

/**
 * How long after its mount is over a load nobody claimed is still the page load's. The request for a tab's document reaches the host over TLS,
 * and the first visit's read of the manifest, started by the same navigation, can be over before it does; a read of the shell's own that came
 * before the navigation is over by longer than this.
 */
export const JUST_OVER_MS = 3_000

/** The most documents a table remembers the load of, the one served longest ago dropped first: any page can be opened under any number of names. */
export const MAX_DOCUMENT_LOADS = 64

/** What the wait for a tunnel that has answered nothing yet says: the first connection through it is the slow one. */
const CONNECTING_WORDS = 'Opening the first connection; this can take a minute or more'

export class PageLoadSteps {
  /** The loads a page load claimed, whose steps `post` tells main. */
  private readonly claimed = new WeakSet<LoadProgress>()
  /** When the mount of a load nobody had claimed was over. */
  private readonly over = new WeakMap<LoadProgress, number>()
  /** The load the latest document of each host in each partition was served under, in the order they were served, oldest first. */
  private readonly documents = new Map<string, LoadProgress>()

  /**
   * `post`: tells main of a claimed load. Absent: nothing is recorded (the reads of a principal's code are no page load).
   * `tunnel`: the tunnel this table's loads leave through, when it is one. Absent: a direct table.
   */
  constructor (private readonly post: ProgressPost | undefined, private readonly tunnel: TunnelOfTable | undefined, private readonly rows?: { readonly installedRows: () => InstalledRows }) {}

  /** The steps a mount records, when it is one in a partition this table tells main of; none otherwise (a mount kept in no partition, a load of records the caller fixed, a table that tells nothing). */
  recorded (wanted: boolean): LoadProgress {
    return this.post !== undefined && wanted ? new LoadProgress() : NO_PROGRESS
  }

  /** Starts telling main how `progress` stands, and writes the log line of how long it took when it ends, once each. */
  claim (progress: LoadProgress, host: string, partition: string): LoadProgress {
    if (!this.claimed.has(progress)) {
      this.claimed.add(progress)
      this.over.delete(progress)
      this.post?.(progress, host, partition)
      noteLoadEnd(progress, undefined, undefined, () => carriedNames(this.rows?.installedRows() ?? {}))
    }
    return progress
  }

  /** Whether a page load takes `progress` as its own: a load that has not ended, and not one whose mount nobody claimed was over for longer than `JUST_OVER_MS`. */
  private takable (progress: LoadProgress): boolean {
    if (progress.snapshot().ended !== undefined) return false
    const over = this.over.get(progress)
    return over === undefined || Date.now() - over <= JUST_OVER_MS
  }

  /**
   * The record a page load is served, with the steps it lists its document in: those of the mount it starts or joins, claimed while the
   * mount still goes so that main sees each step as it comes, and for `JUST_OVER_MS` after a mount nobody claimed is over. A load past that
   * or ended is not told again: this document starts a load of its own, which has the page step only and begins now, since the steps of the
   * earlier one began before the navigation. A name that fails is told once, as the failure of the page load that found it.
   */
  async forDocument<Record extends { readonly progress?: LoadProgress }> (progress: LoadProgress | undefined, settled: Promise<Record>, host: string, partition: string): Promise<Record> {
    if (this.post === undefined) return await settled
    const recording = progress !== undefined && progress !== NO_PROGRESS ? progress : undefined
    const live = recording !== undefined && this.takable(recording) ? this.claim(recording, host, partition) : undefined
    let record: Record
    try {
      record = await settled
    } catch (error) {
      if (recording !== undefined) this.claim(recording, host, partition)
      throw error
    }
    const kept = record.progress
    const mine = live ?? this.claim(kept !== undefined && this.takable(kept) ? kept : new LoadProgress(), host, partition)
    this.served(mine, host, partition)
    return mine === kept ? record : { ...record, progress: mine }
  }

  /**
   * The load the latest document of `host` in `partition` was served under, while the files its page asks for are still counted on it: from
   * the moment the document is asked, a page-only load given to a document served from a kept mount included. A subresource's own record
   * can name another load (the mount's), so the files are attributed here and not by the record they are served from.
   */
  documentLoad (host: string, partition: string): LoadProgress | undefined {
    const key = `${partition} ${host}`
    const load = this.documents.get(key)
    if (load !== undefined && !load.countsFiles()) {
      this.documents.delete(key)
      return undefined
    }
    return load
  }

  private served (progress: LoadProgress, host: string, partition: string): void {
    const key = `${partition} ${host}`
    this.documents.delete(key)
    this.documents.set(key, progress)
    for (const oldest of this.documents.keys()) {
      if (this.documents.size <= MAX_DOCUMENT_LOADS) break
      this.documents.delete(oldest)
    }
  }

  /** A mount is over. One no page load claimed has its tunnel wait let go of, and is noted as over, for `takable`. */
  finished (progress: LoadProgress, stopConnecting: () => void): void {
    if (this.claimed.has(progress)) return
    stopConnecting()
    this.over.set(progress, Date.now())
  }

  /**
   * Runs `run`, the work of the mount that records `progress`, as that load's: a request it sends through the table's tunnel is the load's own, which
   * `listConnecting` hears. Work that belongs to no mount (a light client's sync loop, a refresh several loads share) is no load's and is heard by none.
   */
  asLoad<T> (progress: LoadProgress, run: () => T): T {
    return this.tunnel === undefined || progress === NO_PROGRESS ? run() : inLoad(progress, run)
  }

  /**
   * Watches the tunnel for a load that starts while nobody has used it yet: the wait is listed as the load's first step when a request the load
   * sends (`asLoad`: its name, its records, the document the server reads after the mount) goes out through the tunnel, and ended at the first
   * answer, whichever load's request brought it. A request of another load, or of none, does not list it; so a load that waits on a tunnel only through
   * work outside any load (a light client syncing for the name) lists none, and its name step words that wait. The watch lasts until the tunnel answers
   * or the load ends. A joined mount shares the step of the load that began it; a table that is no tunnel's, a tunnel that has answered, and a load
   * nobody records list none. Returns the way to stop watching.
   */
  listConnecting (progress: LoadProgress): () => void {
    const { tunnel } = this
    if (tunnel === undefined || progress === NO_PROGRESS || tunnel.latch.hasAnswered()) return () => {}
    let step: StepHandle | undefined
    const watching: Array<() => void> = []
    const stop = (): void => { watching.splice(0).forEach((off) => { off() }) }
    watching.push(
      tunnel.latch.watch(progress, {
        asked: () => {
          if (step !== undefined) return
          step = openStep(progress, { stage: 'route', by: tunnel.name, label: `Connecting through ${tunnel.name}` })
          step?.report(CONNECTING_WORDS)
        },
        answered: () => {
          step?.done('connected')
          stop()
        }
      }),
      progress.onChange(() => { if (progress.snapshot().ended !== undefined) stop() })
    )
    return stop
  }
}
