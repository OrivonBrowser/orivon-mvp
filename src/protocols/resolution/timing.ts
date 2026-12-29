/** `promise`, or a rejection once `ms` pass first. The timer is cleared
 * either way, so a promise that settles in time leaves nothing pending. */
export async function withTimeout<T> (promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(new Error(`${what} took longer than ${String(ms / 1000)} s`)) }, ms)
  })
  try {
    return await Promise.race([promise, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/** Waits `ms`, or returns early once `signal` aborts. Never rejects: the
 * caller checks `signal` itself after the wait. */
export async function sleepOrAbort (ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return
  await new Promise<void>((resolve) => {
    const onAbort = (): void => { clearTimeout(timer); resolve() }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** `promise`, or a rejection with `signal.reason` once `signal` aborts
 * first: for a caller that stops waiting on work others may still share. */
export async function unlessAborted<T> (promise: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  if (signal === null || signal === undefined) return await promise
  // Still observed when the caller has already gone: a rejection nobody takes ends the process.
  if (signal.aborted) promise.catch(() => {})
  signal.throwIfAborted()
  let onAbort: (() => void) | undefined
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => { reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([promise, aborted])
  } finally {
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort)
  }
}

const MAX_TIMER_MS = 2_147_483_647

/**
 * A signal that aborts with `parent` or once `ms` pass, whichever is first, for work that must leave time for what comes after it.
 * `timeout` aborts only when the time passes: racing the work against it leaves a parent's abort to the work itself, which may
 * answer it with more than a bare abort. `dispose` clears the timer and the listener, and a caller always calls it.
 */
export function deadlineSignal (parent: AbortSignal, ms: number): { readonly signal: AbortSignal, readonly timeout: AbortSignal, readonly dispose: () => void } {
  const limit = new AbortController()
  const either = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const onParent = (): void => { clearTimeout(timer); either.abort(parent.reason) }
  if (parent.aborted) {
    either.abort(parent.reason)
  } else {
    parent.addEventListener('abort', onParent, { once: true })
    // setTimeout fires at once for a value that is not finite or past 2^31-1 ms: such a limit is no limit, so only the parent can abort.
    if (Number.isFinite(ms) && ms <= MAX_TIMER_MS) {
      timer = setTimeout(() => {
        limit.abort(new Error(`no answer within ${String(ms / 1000)} s`))
        either.abort(limit.signal.reason)
      }, ms)
    }
  }
  return {
    signal: either.signal,
    timeout: limit.signal,
    dispose: () => { clearTimeout(timer); parent.removeEventListener('abort', onParent) }
  }
}

/** The limit of one row of a load. */
export interface RowLimit {
  readonly signal: AbortSignal
  /** Aborts only when this limit passes, as `deadlineSignal`'s does. */
  readonly timeout: AbortSignal
  readonly dispose: () => void
  /** Runs the row's work, so that what it hears of itself can move the limit. */
  readonly run: <T>(work: () => Promise<T>) => Promise<T>
  /** How long the row had when its limit passed, in ms. */
  readonly tookMs: () => number
}

/** The time a walk has, asked as it goes: a load may be given more while its sources are working. */
export interface WalkTime {
  /** What is left of the whole load now. */
  readonly leftMs: () => number
  /** The limit of a row whose share is `ms`. */
  readonly row: (parent: AbortSignal, ms: number) => RowLimit
}

/** A load that runs out at `deadlineAt` (epoch ms), with rows whose share never moves. */
export function fixedWalkTime (deadlineAt: number): WalkTime {
  return {
    leftMs: () => deadlineAt - Date.now(),
    row: (parent, ms) => ({ ...deadlineSignal(parent, ms), run: async (work) => await work(), tookMs: () => ms })
  }
}
