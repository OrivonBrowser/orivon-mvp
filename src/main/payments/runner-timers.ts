// The clock of the runner: a timer that never keeps the process alive, and a deadline counted by the injected clock in turns a timer can count.

/** The longest delay a timer counts: a longer one is clamped to a millisecond and fires at once. */
const MAX_TIMER_MS = 2_147_483_647

/** Calls `fire` after `ms` and returns what cancels it. */
export const afterMs = (ms: number, fire: () => void): (() => void) => {
  const timer = setTimeout(fire, ms)
  timer.unref()
  return () => { clearTimeout(timer) }
}

/** Calls `fire` at `deadlineAt` by the clock, in turns a timer can count; a timer that wakes before then is armed again. Returns what cancels it. */
export function fireAt (clock: { readonly now: () => number, readonly after?: (ms: number, fire: () => void) => () => void }, deadlineAt: number, fire: () => void): () => void {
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
