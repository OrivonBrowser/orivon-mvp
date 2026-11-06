// The timer that closes a sheet at the deadline a site set for a payment, counted in turns a timer can hold.

/** The longest delay a timer counts: a longer one is clamped to a millisecond and fires at once. */
const MAX_TIMER_MS = 2_147_483_647

const afterMs = (ms: number, fire: () => void): (() => void) => {
  const timer = setTimeout(fire, ms)
  return () => { clearTimeout(timer) }
}

/** What the timer reads: the clock, and the way to call `fire` after a delay (left out, a timer). */
export interface TimerDeps {
  readonly now: () => number
  readonly after?: (ms: number, fire: () => void) => () => void
}

/** Calls `fire` at `deadlineAt` by the clock, in turns a timer can count; a timer that wakes before then is armed again. Returns what cancels it. */
export function fireAt (deps: TimerDeps, deadlineAt: number, fire: () => void): () => void {
  let cancelled = false
  let cancelTimer: () => void = () => {}
  const arm = (): void => {
    cancelTimer = (deps.after ?? afterMs)(Math.min(MAX_TIMER_MS, Math.max(0, deadlineAt - deps.now())), () => {
      if (cancelled) return
      if (deps.now() >= deadlineAt) fire()
      else arm()
    })
  }
  arm()
  return () => { cancelled = true; cancelTimer() }
}
