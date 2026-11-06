// The steps a table's mounts record, and the page loads that claim them. Every mount a table keeps in a partition records its steps in a
// `LoadProgress` and tells no one; the page load that starts the mount or joins it claims them, and only a claimed load is posted to main.

import { LoadProgress, NO_PROGRESS, openStep } from '../../resolution/progress.js'
import type { StepHandle } from '../../resolution/progress.js'
import type { TunnelLatch } from '../tunnel-latch.js'

/** A tunnel a load may wait on: what the person calls it, and the latch that says whether a request through it has been answered yet. */
export interface TunnelOfTable {
  readonly name: string
  readonly latch: Pick<TunnelLatch, 'hasAnswered' | 'watch'>
}

/** Starts telling main how a page load stands: the steps it has, and each change after. */
export type ProgressPost = (progress: LoadProgress, host: string, partition: string) => void

/** What the wait for a tunnel that has answered nothing yet says: the first connection through it is the slow one. */
const CONNECTING_WORDS = 'Opening the first connection; this can take a minute or more'

export class PageLoadSteps {
  /** The loads a page load claimed, whose steps `post` tells main. */
  private readonly claimed = new WeakSet<LoadProgress>()

  /**
   * `post`: tells main of a claimed load. Absent: nothing is recorded (the reads of a principal's code are no page load).
   * `tunnel`: the tunnel this table's loads leave through, when it is one. Absent: a direct table.
   */
  constructor (private readonly post: ProgressPost | undefined, private readonly tunnel: TunnelOfTable | undefined) {}

  /** The steps a mount records, when it is one in a partition this table tells main of; none otherwise (a mount kept in no partition, a load of records the caller fixed, a table that tells nothing). */
  recorded (wanted: boolean): LoadProgress {
    return this.post !== undefined && wanted ? new LoadProgress() : NO_PROGRESS
  }

  /** Starts telling main how `progress` stands, once. */
  claim (progress: LoadProgress, host: string, partition: string): LoadProgress {
    if (!this.claimed.has(progress)) {
      this.claimed.add(progress)
      this.post?.(progress, host, partition)
    }
    return progress
  }

  /**
   * The record a page load is served, with the steps it lists its document in: those of the mount it starts or joins, claimed while the
   * mount still goes so that main sees each step as it comes. A load that ended is not told again, whether a page load ended it or the mount
   * did with nobody to claim it (`finished`): this document starts a load of its own, which has the page step only and begins now, since
   * the steps of the earlier one began before the navigation. A name that fails is told once, as the failure of the page load that found it.
   */
  async forDocument<Record extends { readonly progress?: LoadProgress }> (progress: LoadProgress | undefined, settled: Promise<Record>, host: string, partition: string): Promise<Record> {
    if (this.post === undefined) return await settled
    const recording = progress !== undefined && progress !== NO_PROGRESS ? progress : undefined
    const live = recording !== undefined && recording.snapshot().ended === undefined ? this.claim(recording, host, partition) : undefined
    let record: Record
    try {
      record = await settled
    } catch (error) {
      if (recording !== undefined) this.claim(recording, host, partition)
      throw error
    }
    const kept = record.progress
    const mine = live ?? this.claim(kept !== undefined && kept.snapshot().ended === undefined ? kept : new LoadProgress(), host, partition)
    return mine === kept ? record : { ...record, progress: mine }
  }

  /**
   * A mount is over. One no page load claimed ends its load: nobody lists a page step in it, so a page load that finds the mount later
   * starts a load of its own (`forDocument`), and its wait for a tunnel is let go of. A claimed load stays open, for the server to list the
   * document in and end.
   */
  finished (progress: LoadProgress, stopConnecting: () => void): void {
    if (this.claimed.has(progress)) return
    stopConnecting()
    progress.end('loaded')
  }

  /**
   * Watches the tunnel for a load that starts while nobody has used it yet: the wait is listed as the load's first step when a request goes out
   * through the tunnel, and ended at the first answer. The request is not tied to the load, so a load watching a cold tunnel lists the step once any
   * request of the table goes out through it, its own (a name, a record, the document the server reads after the mount) or another load's; a load
   * that sends none before the tunnel answers lists none. The watch lasts until the tunnel answers or the load ends. A joined mount shares the step of
   * the load that began it; a table that is no tunnel's, a tunnel that has answered, and a load nobody records list none. Returns the way to stop watching.
   */
  listConnecting (progress: LoadProgress): () => void {
    const { tunnel } = this
    if (tunnel === undefined || progress === NO_PROGRESS || tunnel.latch.hasAnswered()) return () => {}
    let step: StepHandle | undefined
    const watching: Array<() => void> = []
    const stop = (): void => { watching.splice(0).forEach((off) => { off() }) }
    watching.push(
      tunnel.latch.watch({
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
