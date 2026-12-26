// When the verifier host runs: it starts when something needs it (a request to a host it serves, an address typed
// that names one) and sleeps once nothing has for a while. No `electron` import: the host, the tabs and the clock come in.

/** The host sleeps once no tab shows a verifier-served origin and nothing has asked for it this long. */
export const IDLE_STOP_MS = 10 * 60_000
/** How often a running host is checked against the idle wait. */
export const IDLE_CHECK_MS = 60_000

export interface LifecycleDeps {
  /** Starts the host if it is not running. Idempotent. */
  start: () => void
  /** Puts a running host to sleep. */
  idle: () => void
  /** Whether any tab shows an origin the verifier serves. */
  tabShowsVerifiedOrigin: () => boolean
  /** Holds a start back this long (test builds only); zero otherwise. */
  startDelayMs: () => number
  /** Whether something other than a request starting holds the host, such as one still being answered: while it does, the host does not sleep, and the ten minutes begin when it stops. Absent: nothing does. */
  held?: () => boolean
  now?: () => number
}

export class HostLifecycle {
  private lastUse = 0
  private watching: ReturnType<typeof setInterval> | undefined
  private delayedStart = false
  private readonly now: () => number

  constructor (private readonly deps: LifecycleDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Something needs the host: starts it when it is not running, and restarts the idle wait. */
  request (): void {
    this.lastUse = this.now()
    this.watch()
    if (this.delayedStart) return
    const delay = this.deps.startDelayMs()
    if (delay <= 0) {
      this.deps.start()
      return
    }
    this.delayedStart = true
    setTimeout(() => {
      this.delayedStart = false
      this.deps.start()
    }, delay).unref()
  }

  dispose (): void {
    if (this.watching !== undefined) clearInterval(this.watching)
    this.watching = undefined
  }

  private watch (): void {
    if (this.watching !== undefined) return
    this.watching = setInterval(() => { this.check() }, IDLE_CHECK_MS)
    this.watching.unref()
  }

  private check (): void {
    if (this.deps.tabShowsVerifiedOrigin() || this.deps.held?.() === true) {
      this.lastUse = this.now()
      return
    }
    if (this.now() - this.lastUse < IDLE_STOP_MS) return
    if (this.watching !== undefined) clearInterval(this.watching)
    this.watching = undefined
    this.deps.idle()
  }
}
