// Running the subsystems' lifecycle hooks and reporting what failed. Split out of ./registry.ts, which keeps
// the subsystem context and re-exports these names. Imports the context as a type only, so the two files form
// no runtime cycle.

import type { SubsystemContext } from './registry.js'

export interface Subsystem {
  /** Used in failure reports. Keep it short and stream-shaped, e.g. 'broker'. */
  readonly name: string
  /**
   * True if this subsystem failing means the browser is not safe to run,
   * not just degraded -- reserved for a subsystem whose failure leaves a
   * capability meant to be enforced enforcing nothing (handle-contracts.md
   * SSWhat the shim must do, rule 2; `brokerIpcSubsystem` is the first and,
   * for now, only example). Defaults to `false`: most subsystems (today,
   * telemetry) can fail and leave the browser otherwise usable.
   *
   * `main/index.ts` reads this, via `criticalFailureMessage` below, to
   * decide whether it may still open a shell window. Logging alone is not
   * enough for a critical failure -- see that function's own doc.
   */
  readonly critical?: boolean
  /** Runs before app ready, for registrations Electron requires that early. */
  beforeReady?: () => void
  /** Runs after app ready: the registrations the rest of the start reads, which must exist before the shell's services are built. */
  afterReady?: (ctx: SubsystemContext) => void | Promise<void>
  /** Runs from where the boot begins it, beside the shell's stores and the first window's making, and ends before any web page may load: the slow tail of a start. What `afterReady` published must tolerate a caller that arrives before this has finished. */
  afterWindow?: (ctx: SubsystemContext) => void | Promise<void>
  /**
   * Runs when the browser quits, inside `main/index.ts`'s bounded wait: it must tolerate being cut
   * off, and what it has not finished by then is lost, never retried.
   */
  beforeQuit?: () => Promise<void>
}

export interface SubsystemFailure {
  readonly name: string
  readonly phase: 'beforeReady' | 'afterReady' | 'afterWindow' | 'beforeQuit'
  readonly error: unknown
  /** Copied from the failing `Subsystem.critical` at the moment it threw. */
  readonly critical: boolean
}

/** Told how long each hook took, in milliseconds, whether it returned or threw. */
export type HookTimed = (name: string, phase: 'beforeReady' | 'afterReady' | 'afterWindow', ms: number) => void

/**
 * Failures are collected and returned, never swallowed and never propagated.
 *
 * A subsystem that throws must not take down the browser, and must not
 * silently prevent the ones after it from registering. The caller reports
 * them loudly -- a subsystem that failed to start may be a capability
 * enforcing nothing, which is the one class of failure that must never be
 * quiet (handle-contracts.md's "What the shim must do" section, rule 2).
 */
export function runBeforeReady (list: Subsystem[], onTimed?: HookTimed): SubsystemFailure[] {
  const failures: SubsystemFailure[] = []
  for (const subsystem of list) {
    if (subsystem.beforeReady === undefined) continue
    const started = performance.now()
    try {
      subsystem.beforeReady()
    } catch (error) {
      failures.push({ name: subsystem.name, phase: 'beforeReady', error, critical: subsystem.critical === true })
    }
    onTimed?.(subsystem.name, 'beforeReady', performance.now() - started)
  }
  return failures
}

/**
 * Sequential, not concurrent: a later subsystem may depend on an earlier one
 * having registered its IPC handlers or session partition. The try/catch covers
 * a synchronous throw as well as a rejection: the hooks may do either.
 */
async function runSerial (phase: 'afterReady' | 'afterWindow', list: Subsystem[], ctx: SubsystemContext, onTimed?: HookTimed): Promise<SubsystemFailure[]> {
  const failures: SubsystemFailure[] = []
  for (const subsystem of list) {
    const hook = subsystem[phase]
    if (hook === undefined) continue
    const started = performance.now()
    try {
      await hook(ctx)
    } catch (error) {
      failures.push({ name: subsystem.name, phase, error, critical: subsystem.critical === true })
    }
    onTimed?.(subsystem.name, phase, performance.now() - started)
  }
  return failures
}

/** Every subsystem's `afterReady`, in list order. */
export const runAfterReady = async (list: Subsystem[], ctx: SubsystemContext, onTimed?: HookTimed): Promise<SubsystemFailure[]> => await runSerial('afterReady', list, ctx, onTimed)

/** Every subsystem's `afterWindow`, in list order, started once `afterReady` has ended and awaited by the end of the start (startup/window-first.ts). */
export const runAfterWindow = async (list: Subsystem[], ctx: SubsystemContext, onTimed?: HookTimed): Promise<SubsystemFailure[]> => await runSerial('afterWindow', list, ctx, onTimed)

/** All `beforeQuit` hooks at once: the quit waits for the slowest, so they must not queue behind each other. Never rejects. */
export async function runBeforeQuit (list: Subsystem[]): Promise<SubsystemFailure[]> {
  const failures: SubsystemFailure[] = []
  await Promise.all(list.map(async (subsystem) => {
    if (subsystem.beforeQuit === undefined) return
    try {
      await subsystem.beforeQuit()
    } catch (error) {
      failures.push({ name: subsystem.name, phase: 'beforeQuit', error, critical: subsystem.critical === true })
    }
  }))
  return failures
}

/**
 * A human-readable message naming every CRITICAL failure in `failures`, or
 * `null` if none of them were critical.
 *
 * Why this exists: a critical subsystem's throw was previously only
 * `console.error`'d by `runAfterReady`'s own failure collection -- the app
 * booted a completely normal-looking window with every `orivon.*` call
 * from every app silently unroutable
 * (open-questions.md A51). A subsystem marked `critical` failing is exactly
 * the case `runBeforeReady`'s doc above calls "must never be quiet", and
 * logging it is not loud enough: nobody reads a packaged app's main-process
 * console. `main/index.ts` calls this after each phase and, if it returns
 * non-null, fails startup instead of opening that window.
 */
export function criticalFailureMessage (failures: SubsystemFailure[]): string | null {
  const critical = failures.filter((failure) => failure.critical)
  if (critical.length === 0) return null
  const lines = critical.map((failure) => `${failure.name} (${failure.phase}): ${String(failure.error)}`)
  return `Orivon cannot start safely -- a critical subsystem failed:\n${lines.join('\n')}`
}
