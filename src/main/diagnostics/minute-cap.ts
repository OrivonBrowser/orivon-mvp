// A bound on how many lines one source may write to main's log in a minute, so a page that fails in a loop cannot
// push the rest of the 1000-line ring out. The lines past the bound are counted, and the count is said once when the
// minute ends, even if the source writes nothing more. Pure: the clock and the timer are passed in.

const WINDOW_MS = 60_000

export interface MinuteCapOptions {
  /** The lines admitted in a minute. */
  readonly limit: number
  /** Says how many lines of the minute that has just ended were left out. */
  readonly leftOut: (count: number) => void
  readonly now?: () => number
  readonly setTimer?: (callback: () => void, ms: number) => unknown
}

export class MinuteCap {
  private windowStart: number | undefined
  private written = 0
  private refused = 0
  /** Raised each time a minute closes, so a timer made for an earlier minute does nothing. */
  private minute = 0
  private armed = false
  private readonly now: () => number
  private readonly setTimer: (callback: () => void, ms: number) => unknown

  constructor (private readonly options: MinuteCapOptions) {
    this.now = options.now ?? Date.now
    this.setTimer = options.setTimer ?? ((callback, ms) => {
      const timer = setTimeout(callback, ms)
      timer.unref()
      return timer
    })
  }

  /** Whether the line may be written. A refused line is counted and never written. */
  admit (): boolean {
    const at = this.now()
    if (this.windowStart !== undefined && at - this.windowStart >= WINDOW_MS) this.close()
    this.windowStart ??= at
    if (this.written < this.options.limit) {
      this.written += 1
      return true
    }
    this.refused += 1
    this.arm(this.windowStart, at)
    return false
  }

  private arm (started: number, at: number): void {
    if (this.armed) return
    this.armed = true
    const minute = this.minute
    this.setTimer(() => { if (this.minute === minute) this.close() }, Math.max(0, WINDOW_MS - (at - started)))
  }

  private close (): void {
    const { refused } = this
    this.windowStart = undefined
    this.written = 0
    this.refused = 0
    this.armed = false
    this.minute += 1
    if (refused > 0) this.options.leftOut(refused)
  }
}
