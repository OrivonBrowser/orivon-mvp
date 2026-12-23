// How long one mount may take. Proving the name and the first of the content have `quietMs` in all. Once content is
// loading, each arrival of bytes gives it `quietMs` more, so a slow line is not cut off while it is moving, and
// `HARD_LIMIT_FACTOR` times `quietMs` ends it whatever still arrives, so a tab never loads for ever. A wait for a
// node that is starting is not counted against the first of these, only against the last.
//
// A row of the load's walk has the same kind of limit inside the mount's (`walkTimeOf`): its share of what is left to
// begin with, and what the mount gets for bytes and for a starting node, so a row is not cut off while it is working.
// A row that stays silent ends at its share and the next one is tried.

import type { RowLimit, WalkTime } from '../../resolution/timing.js'
import { watchMount } from '../mount-progress.js'
import type { MountProgress } from '../mount-progress.js'

export const HARD_LIMIT_FACTOR = 3

/** The limit of a row inside a mount's: its first share, the mount's hard limit, and the mount that hears what the row hears. */
interface Within {
  readonly firstMs: number
  readonly hardAt: number
  readonly parent: MountProgress
}

export class MountDeadline implements MountProgress {
  private readonly startedAt: number
  private readonly hardAt: number
  private readonly parent: MountProgress | undefined
  private expiresAt: number
  private timer: ReturnType<typeof setTimeout> | undefined
  private waits = 0
  private waitingSince = 0
  private loading: boolean
  private stopped = false

  constructor (private readonly quietMs: number, private readonly expired: (afterMs: number) => void, private readonly now: () => number = Date.now, within?: Within) {
    this.startedAt = now()
    this.parent = within?.parent
    this.loading = within !== undefined
    this.hardAt = within?.hardAt ?? this.startedAt + quietMs * HARD_LIMIT_FACTOR
    this.expiresAt = Math.min(this.startedAt + (within?.firstMs ?? quietMs), this.hardAt)
    this.arm()
  }

  /** What is left of it now; while a node is starting, what is left of the hard limit. */
  remainingMs (): number {
    return Math.max(0, (this.waits > 0 ? this.hardAt : this.expiresAt) - this.now())
  }

  /** The limit of a row that has `ms` of it. `graceMs` is how long after this deadline the row's own falls, so that the mount ends a row that has all that is left. */
  row (parent: AbortSignal, ms: number, graceMs: number): RowLimit {
    const limit = new AbortController()
    const either = new AbortController()
    let took = ms
    const row = new MountDeadline(this.quietMs + graceMs, (afterMs) => {
      took = afterMs
      limit.abort(new Error(`no answer within ${String(afterMs / 1000)} s`))
      either.abort(limit.signal.reason)
    }, this.now, { firstMs: ms, hardAt: this.hardAt + graceMs, parent: this })
    const onParent = (): void => { row.stop(); either.abort(parent.reason) }
    if (parent.aborted) onParent()
    else parent.addEventListener('abort', onParent, { once: true })
    return {
      signal: either.signal,
      timeout: limit.signal,
      run: async (work) => await watchMount(row, work),
      tookMs: () => took,
      dispose: () => { row.stop(); parent.removeEventListener('abort', onParent) }
    }
  }

  /** The name is proved: from here bytes arriving extend the deadline. */
  loadingContent (): void {
    this.loading = true
  }

  received (): void {
    this.parent?.received()
    if (!this.loading || this.stopped) return
    this.expiresAt = Math.max(this.expiresAt, Math.min(this.now() + this.quietMs, this.hardAt))
  }

  async waiting<T> (work: Promise<T>): Promise<T> {
    const own = this.pausedFor(work)
    return await (this.parent === undefined ? own : this.parent.waiting(own))
  }

  private async pausedFor<T> (work: Promise<T>): Promise<T> {
    if (this.stopped) return await work
    if (this.waits++ === 0) {
      this.waitingSince = this.now()
      this.arm()
    }
    try {
      return await work
    } finally {
      if (--this.waits === 0 && !this.stopped) {
        this.expiresAt = Math.min(this.expiresAt + (this.now() - this.waitingSince), this.hardAt)
        this.arm()
      }
    }
  }

  stop (): void {
    this.stopped = true
    clearTimeout(this.timer)
  }

  /** While waiting only the hard limit runs. A timer that finds the deadline moved sets itself again. */
  private arm (): void {
    clearTimeout(this.timer)
    const at = this.waits > 0 ? this.hardAt : this.expiresAt
    this.timer = setTimeout(() => {
      const due = this.waits > 0 ? this.hardAt : this.expiresAt
      if (this.now() < due) { this.arm(); return }
      this.stopped = true
      this.expired(due - this.startedAt)
    }, Math.max(0, at - this.now()))
  }
}

/** The time of the walk inside the mount `watch` limits. `graceMs`: how long the walk's limits outlast the mount's. */
export function walkTimeOf (watch: MountDeadline, graceMs: number): WalkTime {
  return { leftMs: () => watch.remainingMs() + graceMs, row: (parent, ms) => watch.row(parent, ms, graceMs) }
}
