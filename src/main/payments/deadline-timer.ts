// A timer that fires at a time of the clock the runner is given, in turns a timer can count, and the timer itself: neither keeps the process alive.

/** The longest delay a timer counts: a longer one is clamped to a millisecond and fires at once. */
const MAX_TIMER_MS = 2_147_483_647

/** Calls `fire` after `ms` and returns what cancels it. */
export const afterMs = (ms: number, fire: () => void): (() => void) => {
  const timer = setTimeout(fire, ms)
  timer.unref()
  return () => { clearTimeout(timer) }
}

export interface DeadlineClock {
  readonly now: () => number
  /** Calls `fire` after `ms` and returns what cancels it; left out, a timer. */
  readonly after?: (ms: number, fire: () => void) => () => void
}

/** Calls `fire` at `deadlineAt` by the clock; a timer that wakes before then is armed again. Returns what cancels it. */
export function fireAt (clock: DeadlineClock, deadlineAt: number, fire: () => void): () => void {
  let cancelled = false
  let cancelTimer: () => void = () => {}
  const arm = (): void => {
    cancelTimer = (clock.after ?? afterMs)(Math.min(MAX_TIMER_MS, Math.max(0, deadlineAt - clock.now())), () => {
      if (cancelled) return
      if (clock.now() >= deadlineAt) fire()
      else arm()
    })
  }
  arm()
  return () => { cancelled = true; cancelTimer() }
}
