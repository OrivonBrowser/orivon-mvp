// The marks of one start: named moments, in whole milliseconds since the operating system created the process, and
// the record a start prints once and a problem report carries. Pure: the clock is passed in (startup-marks-runner.ts).
//
// The line, which a probe reads from a packaged build's output or `logs/current.log`: `[orivon][startup] ` and one
// JSON object on the same line, printed once, when the first window is shown, its chrome page and its first tab have
// loaded (in whatever order they come) and web pages may load, or after the cap with what exists (`complete` false).
// Keys, in this order:
//   schema (2), base (`process-creation` or `performance-origin`), complete, firstRun, electron, node, app, packaged,
//   launch (StartupLaunch), compiled (CompiledFrom),
//   marks (the names of STARTUP_MARKS that were reached, in order, each a whole number),
//   hooks (`{phase: {name: ms}}`, the slowest first),
//   leftOut (`{phase: {count, ms}}`: the hooks that did not fit, how many and what they add up to).
// The line never passes the length it is given: the quickest hooks are left out first, the marks never.
// The record a report carries (StartupRecord) is whole: every mark, null when not reached, and every hook as
// `{name, phase, ms}` in the order it ran. A mark reached after the line is in that record only. Names and numbers only.

export const STARTUP_LINE_PREFIX = '[orivon][startup] '

/** The line waits this long for the first tab, then prints what exists. */
export const STARTUP_LINE_CAP_MS = 60_000

/**
 * The moments recorded, in the order a first start reaches them. The tail runs beside the stores and the first window, so on a
 * next start with few installed apps `afterWindowDone`, `packetsStart`, `packetsAdded` and `webContentReady` can come before `storesLoaded` and `windowShown`; a first tab
 * that is a restored session loads after the gate opens, so `firstTabLoaded` comes after `webContentReady` there.
 */
export const STARTUP_MARKS = [
  'entry', // start.ts began, its imports evaluated
  'launched', // the single-instance lock is taken and the profile chosen
  'bootStart', // index.js and everything it imports were evaluated: boot() began
  'beforeReadyDone', // every subsystem's beforeReady hook ran
  'appReady', // Electron's app is ready
  'afterReadyDone', // every subsystem's afterReady hook ran
  'storesLoaded', // settings, bookmarks, session and the other shell stores were read
  'firstWindowStart', // the first window's options were chosen and createShellWindow is called
  'firstWindowCreated', // createShellWindow returned: the window, its chrome view and its first tab exist
  'chromeLoaded', // the first window's chrome page finished loading
  'chromeReadyToShow', // the first window's chrome page painted (ready-to-show)
  'windowShown', // the first window was shown
  'packetsStart', // the packages the build carries are about to be added to the profile (a first start adds them; a later one finds them recorded)
  'packetsAdded', // the start has them: web pages waited for this
  'firstTabLoaded', // the first window's front tab stopped loading
  'afterWindowDone', // every subsystem's afterWindow hook ran: the extensions are loaded and the installed apps served
  'webContentReady' // web pages may load: the gate (web-ready.ts) opened
] as const

export type StartupMark = typeof STARTUP_MARKS[number]

export type HookPhase = 'beforeReady' | 'afterReady' | 'afterWindow'

export interface HookTiming {
  readonly name: string
  readonly phase: HookPhase
  readonly ms: number
}

/** How the program was started: an AppImage, an installed package, one unpacked into a folder, or a run from source. */
export type StartupLaunch = 'appimage' | 'installed' | 'unpacked' | 'source'

/**
 * Where the main bundle's compiled form came from: shipped in the package, Node's compile cache folder (which holds
 * nothing at a build's first start), or nowhere.
 */
export type CompiledFrom = 'shipped' | 'folder' | 'none'

/** What does not change during a start. */
export interface StartupFacts {
  /** A new profile began from the default profile (`default-profile/`). */
  readonly firstRun: boolean
  readonly electron: string
  readonly node: string
  readonly app: string
  readonly packaged: boolean
  readonly launch: StartupLaunch
}

export interface StartupRecord extends StartupFacts {
  readonly schema: 2
  /** What the milliseconds count from: the operating system's creation time of the process, or when that is unavailable the first reading of the performance clock. */
  readonly base: 'process-creation' | 'performance-origin'
  /** The first window is shown, its chrome page and its first tab have loaded, and web pages may load. */
  readonly complete: boolean
  readonly compiled: CompiledFrom
  readonly marks: Readonly<Record<StartupMark, number | null>>
  readonly hooks: readonly HookTiming[]
}

export interface StartupClock {
  /** The monotonic clock, in milliseconds (`performance.now()`). */
  readonly perfNow: () => number
  /** The wall clock, in milliseconds since the epoch (`Date.now()`). */
  readonly wallNow: () => number
  /** When the system created the process, in milliseconds since the epoch, or null when it cannot say. */
  readonly createdAt: number | null
}

export interface StartupMarks {
  /** Records `name` now. The first call for a name counts; a later one is ignored, so code that runs for every window may mark without asking which one it is. */
  readonly mark: (name: StartupMark) => void
  readonly hook: (timing: HookTiming) => void
  readonly setFacts: (facts: StartupFacts) => void
  readonly setCompiled: (from: CompiledFrom) => void
  readonly isComplete: () => boolean
  readonly record: () => StartupRecord
}

/** A creation time further ahead of the wall clock, or further behind it, than this is a reading gone wrong, not a slow start. */
const MAX_PLAUSIBLE_AGE_MS = 10 * 60_000

/** How long ago the system created the process, in ms; null when it gave no creation time or one that is a reading gone wrong. */
export function processAgeMs (clock: Pick<StartupClock, 'wallNow' | 'createdAt'>): number | null {
  if (clock.createdAt === null) return null
  const age = clock.wallNow() - clock.createdAt
  return age >= 0 && age <= MAX_PLAUSIBLE_AGE_MS ? age : null
}

export function createStartupMarks (clock: StartupClock): StartupMarks {
  const perfAtStart = clock.perfNow()
  const age = processAgeMs(clock)
  const elapsed = (): number => Math.round(age === null ? clock.perfNow() : age + (clock.perfNow() - perfAtStart))

  const reached = new Map<StartupMark, number>()
  const hooks: HookTiming[] = []
  let facts: StartupFacts = { firstRun: false, electron: '', node: '', app: '', packaged: false, launch: 'source' }
  let compiled: CompiledFrom = 'none'

  const isComplete = (): boolean => reached.has('windowShown') && reached.has('chromeLoaded') && reached.has('firstTabLoaded') && reached.has('webContentReady')
  return {
    mark: (name) => { if (!reached.has(name)) reached.set(name, elapsed()) },
    hook: ({ name, phase, ms }) => { hooks.push({ name, phase, ms: Math.round(ms) }) },
    setFacts: (next) => { facts = next },
    setCompiled: (from) => { compiled = from },
    isComplete,
    record: () => ({
      schema: 2,
      base: age === null ? 'performance-origin' : 'process-creation',
      complete: isComplete(),
      firstRun: facts.firstRun,
      electron: facts.electron,
      node: facts.node,
      app: facts.app,
      packaged: facts.packaged,
      launch: facts.launch,
      compiled,
      marks: Object.fromEntries(STARTUP_MARKS.map((name) => [name, reached.get(name) ?? null])) as Record<StartupMark, number | null>,
      hooks: [...hooks]
    })
  }
}

type ByPhase<T> = Partial<Record<HookPhase, T>>

/** The line's JSON with the first `kept` of `slowestFirst` named and the rest added up. */
function lineKeeping (record: StartupRecord, slowestFirst: readonly HookTiming[], kept: number): string {
  const hooks: ByPhase<Record<string, number>> = {}
  const leftOut: ByPhase<{ count: number, ms: number }> = {}
  slowestFirst.forEach(({ name, phase, ms }, at) => {
    if (at < kept) (hooks[phase] ??= {})[name] = ms
    else {
      const sum = (leftOut[phase] ??= { count: 0, ms: 0 })
      sum.count += 1
      sum.ms += ms
    }
  })
  const marks = Object.fromEntries(Object.entries(record.marks).filter(([, at]) => at !== null))
  return `${STARTUP_LINE_PREFIX}${JSON.stringify({ ...record, marks, hooks, leftOut })}`
}

/** The one line a start prints, at most `limit` characters long as long as the marks and facts alone fit it. */
export function startupLine (record: StartupRecord, limit: number): string {
  const slowestFirst = [...record.hooks].sort((a, b) => b.ms - a.ms)
  let kept = slowestFirst.length
  let line = lineKeeping(record, slowestFirst, kept)
  while (line.length > limit && kept > 0) line = lineKeeping(record, slowestFirst, --kept)
  return line
}
