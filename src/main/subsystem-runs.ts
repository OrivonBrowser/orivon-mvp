// Runs the subsystems' hooks and says which failures stop the start. Split from ./registry.ts, which re-exports it.
import type { Subsystem, SubsystemContext, SubsystemFailure } from './registry.js'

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
 * Logging a critical subsystem's failure is not loud enough: nobody reads a
 * packaged app's main-process console, and the app would boot a normal-looking
 * window with every `orivon.*` call from every app silently unroutable
 * (open-questions.md A51). `main/index.ts` calls this with the failures of the
 * phases it has run and, if it returns non-null, fails startup instead of
 * opening that window.
 */
export function criticalFailureMessage (failures: SubsystemFailure[]): string | null {
  const critical = failures.filter((failure) => failure.critical)
  if (critical.length === 0) return null
  const lines = critical.map((failure) => `${failure.name} (${failure.phase}): ${String(failure.error)}`)
  return `Orivon cannot start safely -- a critical subsystem failed:\n${lines.join('\n')}`
}
