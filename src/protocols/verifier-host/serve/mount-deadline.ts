// How long one mount may take. Proving the name and the first of the content have `quietMs` in all. Once content is
// loading, each arrival of bytes gives it `quietMs` more, so a slow line is not cut off while it is moving, and
// `HARD_LIMIT_FACTOR` times `quietMs` ends it whatever still arrives, so a tab never loads for ever. A wait for a
// node that is starting is not counted against the first of these, only against the last.

import type { MountProgress } from '../mount-progress.js'

export const HARD_LIMIT_FACTOR = 3

export class MountDeadline implements MountProgress {
  private readonly startedAt: number
  private readonly hardAt: number
  private expiresAt: number
  private timer: ReturnType<typeof setTimeout> | undefined
  private waits = 0
  private waitingSince = 0
  private loading = false
  private stopped = false

  constructor (private readonly quietMs: number, private readonly expired: (afterMs: number) => void, private readonly now: () => number = Date.now) {
    this.startedAt = now()
    this.expiresAt = this.startedAt + quietMs
    this.hardAt = this.startedAt + quietMs * HARD_LIMIT_FACTOR
    this.arm()
  }

  /** The name is proved: from here bytes arriving extend the deadline. */
  loadingContent (): void {
    this.loading = true
  }

  received (): void {
    if (!this.loading || this.stopped) return
    this.expiresAt = Math.max(this.expiresAt, Math.min(this.now() + this.quietMs, this.hardAt))
  }

  async waiting<T> (work: Promise<T>): Promise<T> {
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
