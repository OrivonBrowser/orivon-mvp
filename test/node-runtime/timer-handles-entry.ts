// Bundled against the shim by ./e2e-timer-handles.test.ts into the fixture app's page script: what `setTimeout`,
// `setInterval` and `setImmediate` hand back, and the calls a Node library makes on it: `unref`, `ref`, `hasRef`,
// `refresh`, the number `+handle` and `clearTimeout` of the handle or of that number. Node 24 gives the same answers to
// every case, except that its process leaves at once an unref'd timer it was waiting on, where a page has no loop to leave.

/** The members of Node's `Timeout` and `Immediate` the cases touch, read off whatever the timer functions return. */
interface Handle {
  constructor: { name: string }
  ref: () => unknown
  unref: () => unknown
  hasRef: () => boolean
  refresh: () => unknown
}

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

export interface TimerHandleResults {
  /** For each kind: what it is, and which of `ref`, `unref`, `hasRef` and `refresh` it has. */
  readonly shapes?: Record<string, Outcome<{ type: string, name: string, methods: string[] }>>
  /** For each kind: `hasRef()` before and after `unref()` and `ref()`, and whether each returned the handle. */
  readonly refs?: Record<string, Outcome<{ initial: boolean, unrefReturnsHandle: boolean, afterUnref: boolean, refReturnsHandle: boolean, afterRef: boolean }>>
  /** For each kind: whether the callback of an unref'd timer ran. */
  readonly unrefedFires?: Record<string, Outcome<boolean>>
  /** A timeout that fired and was `refresh()`ed: whether `refresh()` returned the handle, and how many times the callback ran. */
  readonly refreshAfterFire?: Outcome<{ returnsHandle: boolean, fires: number }>
  /** A timeout refreshed partway through its wait: its delay, when it was refreshed and when it ran, both from when it was set. */
  readonly refreshRestartsWait?: Outcome<{ delayMs: number, refreshedAtMs: number, ranAtMs: number }>
  /** The handle is an object; `+handle` is a positive integer, the same after `refresh()`, and another for another timer. */
  readonly numbers?: Outcome<{ handleType: string, integer: boolean, positive: boolean, stableAcrossRefresh: boolean, distinct: boolean }>
  /** The callbacks that ran, among timers and intervals cleared by the handle and by its number, and an immediate. */
  readonly clears?: Outcome<{ ran: string[] }>
  /** The same for a timer cleared by its number after a `refresh()`. */
  readonly clearsAfterRefresh?: Outcome<{ ran: string[] }>
  readonly error?: string
}

type Kind = 'timeout' | 'interval' | 'immediate'

const KINDS: readonly Kind[] = ['timeout', 'interval', 'immediate']
const MEMBERS = ['ref', 'unref', 'hasRef', 'refresh'] as const

const noop = (): void => {}
const sleep = async (ms: number): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, ms) })
const numberOf = (handle: unknown): number => +(handle as number)

/** Starts a timer of `kind` with `callback`; its delay is long unless the case needs the callback to run. */
function start (kind: Kind, callback: () => void = noop, delayMs = 1_000_000): Handle {
  if (kind === 'timeout') return setTimeout(callback, delayMs) as unknown as Handle
  if (kind === 'interval') return setInterval(callback, delayMs) as unknown as Handle
  return setImmediate(callback) as unknown as Handle
}

function stop (kind: Kind, handle: Handle): void {
  if (kind === 'timeout') clearTimeout(handle as unknown as NodeJS.Timeout)
  else if (kind === 'interval') clearInterval(handle as unknown as NodeJS.Timeout)
  else clearImmediate(handle as unknown as NodeJS.Immediate)
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** `step`'s answer for a started timer of each kind, which is stopped after it. */
async function overKinds<T> (step: (handle: Handle) => T | Promise<T>): Promise<Record<string, Outcome<T>>> {
  const answers: Record<string, Outcome<T>> = {}
  for (const kind of KINDS) {
    answers[kind] = await attempt(async () => {
      const handle = start(kind)
      try { return await step(handle) } finally { stop(kind, handle) }
    })
  }
  return answers
}

/** An unref'd timer of each kind still runs its callback: a page has no event loop for it to leave idle. */
async function unrefedFires (): Promise<Record<string, Outcome<boolean>>> {
  const answers: Record<string, Outcome<boolean>> = {}
  for (const kind of KINDS) {
    answers[kind] = await attempt(async () => {
      let handle: Handle | undefined
      const ran = await new Promise<boolean>((resolve) => {
        handle = start(kind, () => { resolve(true) }, 1)
        handle.unref()
      })
      if (handle !== undefined) stop(kind, handle)
      return ran
    })
  }
  return answers
}

/** A timeout that has fired is restarted by `refresh()`, and fires again. */
async function refreshAfterFire (): Promise<NonNullable<TimerHandleResults['refreshAfterFire']>> {
  let fires = 0
  const waiting: Array<() => void> = []
  const nextFire = async (): Promise<void> => await new Promise((resolve) => { waiting.push(resolve) })
  const first = nextFire()
  const handle = start('timeout', () => { fires += 1; waiting.shift()?.() }, 1)
  await first
  const second = nextFire()
  const returned = handle.refresh()
  await second
  return { returnsHandle: returned === handle, fires }
}

/**
 * A timeout refreshed partway through its wait runs a whole delay after the refresh, not at the end of the first wait. The
 * clock is read only for a lower bound on when it ran, so a slow machine can make the case later and never fail it.
 */
async function refreshRestartsWait (): Promise<NonNullable<TimerHandleResults['refreshRestartsWait']>> {
  const delayMs = 600
  const started = performance.now()
  let ranAtMs = 0
  let ranResolve: () => void = noop
  const ran = new Promise<void>((resolve) => { ranResolve = resolve })
  const handle = start('timeout', () => { ranAtMs = performance.now() - started; ranResolve() }, delayMs)
  await sleep(delayMs / 2)
  const refreshedAtMs = performance.now() - started
  handle.refresh()
  await ran
  return { delayMs, refreshedAtMs, ranAtMs }
}

async function numbers (): Promise<NonNullable<TimerHandleResults['numbers']>> {
  const handle = start('timeout')
  const other = start('timeout')
  try {
    const before = numberOf(handle)
    handle.refresh()
    return {
      handleType: typeof handle,
      integer: Number.isInteger(before),
      positive: before > 0,
      stableAcrossRefresh: numberOf(handle) === before,
      distinct: numberOf(other) !== before
    }
  } finally {
    stop('timeout', handle)
    stop('timeout', other)
  }
}

/**
 * A cleared timer cannot be watched not running, so a timer and an immediate set after the others are left alone and say when
 * the cleared ones' turn has come and gone: timers of one delay run in the order they were set, and immediates in the order they
 * were queued. Each case waits for those two to run, never for a time.
 */
async function clears (): Promise<NonNullable<TimerHandleResults['clears']>> {
  const ran: string[] = []
  const byHandle = start('timeout', () => { ran.push('by handle') }, 5)
  const byNumber = start('timeout', () => { ran.push('by number') }, 5)
  const intervalByHandle = start('interval', () => { ran.push('interval, by handle') }, 5)
  const intervalByNumber = start('interval', () => { ran.push('interval, by number') }, 5)
  const immediate = start('immediate', () => { ran.push('immediate') })
  try {
    stop('timeout', byHandle)
    clearTimeout(numberOf(byNumber) as unknown as NodeJS.Timeout)
    stop('interval', intervalByHandle)
    clearInterval(numberOf(intervalByNumber) as unknown as NodeJS.Timeout)
    stop('immediate', immediate)
    await leftAlone(ran, 'left alone')
  } finally {
    // An interval that a failed clear left running would run on past the case.
    stop('interval', intervalByHandle)
    stop('interval', intervalByNumber)
  }
  return { ran }
}

/** A timeout of the delay the cases use and an immediate, set now and left alone: resolves once both have run. */
async function leftAlone (ran: string[], label: string): Promise<void> {
  const timeout = new Promise<void>((resolve) => { start('timeout', () => { ran.push(label); resolve() }, 5) })
  const immediate = new Promise<void>((resolve) => { start('immediate', () => { resolve() }) })
  await Promise.all([timeout, immediate])
}

async function clearsAfterRefresh (): Promise<NonNullable<TimerHandleResults['clearsAfterRefresh']>> {
  const ran: string[] = []
  const refreshed = start('timeout', () => { ran.push('refreshed, by number') }, 5)
  refreshed.refresh()
  clearTimeout(numberOf(refreshed) as unknown as NodeJS.Timeout)
  // Set after the refresh, so a timer the clear missed is due before it.
  await leftAlone(ran, 'left alone')
  return { ran }
}

async function run (): Promise<TimerHandleResults> {
  return {
    shapes: await overKinds((handle) => ({
      type: typeof handle,
      name: handle.constructor.name,
      methods: MEMBERS.filter((member) => typeof (handle as unknown as Record<string, unknown>)[member] === 'function')
    })),
    refs: await overKinds((handle) => {
      const initial = handle.hasRef()
      const unrefReturnsHandle = handle.unref() === handle
      const afterUnref = handle.hasRef()
      const refReturnsHandle = handle.ref() === handle
      return { initial, unrefReturnsHandle, afterUnref, refReturnsHandle, afterRef: handle.hasRef() }
    }),
    unrefedFires: await unrefedFires(),
    refreshAfterFire: await attempt(refreshAfterFire),
    refreshRestartsWait: await attempt(refreshRestartsWait),
    numbers: await attempt(numbers),
    clears: await attempt(clears),
    clearsAfterRefresh: await attempt(clearsAfterRefresh)
  }
}

;(globalThis as unknown as { timerHandlesE2e: { run: () => Promise<TimerHandleResults> } }).timerHandlesE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
