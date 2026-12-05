// Keeping the background instance of a component running. A component that exports `background.run` is started once the host is up and
// the person's Background execution switch is on; when the run ends, by returning or by failing, it is started again after a wait that
// doubles up to a minute and starts over once a run lasted that long. Each ending is reported, so the browser can count it against the
// integration. Pure: the clock and the timers come in, and the instance is whatever the caller drives.

/** The wait before the first restart. */
export const FIRST_RESTART_MS = 1_000
/** The longest wait between two restarts. */
export const MAX_RESTART_MS = 60_000
/** A run that lasted this long was well: the next ending starts the waits over. */
export const STABLE_AFTER_MS = 60_000

/** The second instance of a component, as the host document holds it. */
export interface BackgroundInstance {
  /** Starts the instance; resolves whether the component has something to run there. */
  start (): Promise<boolean>
  stop (): void
  /**
   * Called whenever the run ended by itself, with the failure it ended in, or undefined when it returned. With `'erasure'` as the second argument the browser stopped it so that an erasure
   * of what the component kept could enter the component (they share its files), and no erasure runs or waits any more: that is no ending of the component's own.
   */
  onEnded (listener: (failure: string | undefined, by?: 'erasure') => void): void
}

export interface BackgroundSupervisorDeps {
  readonly instance: BackgroundInstance
  /** Told of every ending the instance chose, before the wait for the restart begins. */
  readonly ended: (failure: string | undefined) => void
  readonly now?: () => number
  readonly setTimer?: (run: () => void, ms: number) => unknown
  readonly clearTimer?: (timer: unknown) => void
}

export interface BackgroundSupervisor {
  /** Stops the instance and every restart that was waiting. */
  stop (): void
}

/**
 * Starts the background instance and starts it again each time it ends, until `stop`. A component with nothing to run there is left alone. An instance the browser stopped for an erasure is
 * started again at once, with no ending reported, no wait spent and the next wait unchanged: the person's Delete or Clear is not a failure of the component, and counting it as one would put a host to sleep.
 */
export function superviseBackground (deps: BackgroundSupervisorDeps): BackgroundSupervisor {
  const now = deps.now ?? Date.now
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms))
  const clearTimer = deps.clearTimer ?? ((timer) => { clearTimeout(timer as ReturnType<typeof setTimeout>) })
  let stopped = false
  let timer: unknown
  let startedAt = now()
  let wait = FIRST_RESTART_MS

  async function begin (): Promise<void> {
    timer = undefined
    if (stopped) return
    startedAt = now()
    const runs = await deps.instance.start().catch(() => false)
    if (stopped && runs) deps.instance.stop()
  }
  const launch = (): void => { begin().catch(() => { /* a start that threw is a run that did not start */ }) }

  deps.instance.onEnded((failure, by) => {
    if (stopped) return
    // A wait already armed starts the instance when it is over; an erasure only means that none runs now.
    if (by === 'erasure') { if (timer === undefined) launch(); return }
    deps.ended(failure)
    if (now() - startedAt >= STABLE_AFTER_MS) wait = FIRST_RESTART_MS
    timer = setTimer(launch, wait)
    wait = Math.min(wait * 2, MAX_RESTART_MS)
  })
  launch()

  return {
    stop () {
      if (stopped) return
      stopped = true
      if (timer !== undefined) clearTimer(timer)
      timer = undefined
      deps.instance.stop()
    }
  }
}
