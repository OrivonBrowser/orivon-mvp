// How long each subsystem's start hooks took, and the one line of main's log that says so: the total, and the slowest
// few, so a report about a slow start names where the time went without a line per subsystem. Pure: the clock is passed in.

export interface SubsystemTiming {
  readonly name: string
  readonly phase: 'beforeReady' | 'afterReady'
  readonly ms: number
}

/** The slowest hooks the summary names. */
export const SLOWEST_SHOWN = 3

/**
 * Starts timing one hook: the returned function records it in `timings`. With no `timings` nothing is measured, so the
 * run functions of registry.ts are unchanged for a caller that does not ask.
 */
export function startTiming (timings: SubsystemTiming[] | undefined, name: string, phase: SubsystemTiming['phase'], now: () => number = performance.now.bind(performance)): () => void {
  const began = now()
  return () => { timings?.push({ name, phase, ms: now() - began }) }
}

/** The summary of a start: the time the hooks took together and the slowest few. */
export function startupSummary (timings: readonly SubsystemTiming[]): string {
  const total = timings.reduce((sum, timing) => sum + timing.ms, 0)
  const slowest = [...timings].sort((a, b) => b.ms - a.ms).slice(0, SLOWEST_SHOWN)
  const subsystems = new Set(timings.map((timing) => timing.name)).size
  const named = slowest.map((timing) => `${timing.name} ${timing.phase} ${String(Math.round(timing.ms))} ms`).join(', ')
  return `[orivon][startup] ${String(subsystems)} subsystems started in ${String(Math.round(total))} ms${named === '' ? '' : `; slowest: ${named}`}`
}
