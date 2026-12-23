// Bundled against the shim by ./e2e-node-hooks.test.ts into the fixture app's page script: what a program counts on from
// `perf_hooks`. `createHistogram` over a fixed corpus (its counts, extremes, mean, deviation and percentiles, `add`, `reset` and
// the refusals), `monitorEventLoopDelay` (enable, disable and a histogram that fills while it runs) and `constants`. Each step
// returns its own error rather than throwing, so a red test names the call that failed. A case waits for a count to move, and
// never for a stretch of the clock, and no value read off a clock is returned. Run under Node 24 itself this file gives the same
// answers to every case.

import { constants, createHistogram, monitorEventLoopDelay } from 'perf_hooks'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try {
    return await step()
  } catch (error) {
    return { error: String((error as Error)?.stack ?? error) }
  }
}

function failureOf (error: unknown): Failure {
  const { name, code, message } = error as { name: string, code?: string, message: string }
  return { name, code, message }
}

function failed (step: () => unknown): Failure | 'returned' {
  try {
    step()
    return 'returned'
  } catch (error) {
    return failureOf(error)
  }
}

/** Resolves on the next turn of the event loop after every callback queued so far has run. */
const turn = async (): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, 1) })

/** Resolves once `ready` says so, asking after each turn: a wait on state, never on a stretch of the clock. */
async function until (ready: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 5000; i++) {
    if (ready()) return
    await turn()
  }
  throw new Error(`${label} never happened`)
}

export interface PerfHooksResults {
  /** A histogram over a fixed corpus: the counts, extremes, mean, standard deviation and percentiles, then `add`, `reset` and the refusals. */
  readonly histogram?: Outcome<{
    shape: { count: number, min: number, max: number, exceeds: number, mean: number, stddev: number, minBigInt: string, maxBigInt: string, countBigInt: string }
    percentiles: Record<string, number>
    percentileBigInt: string
    map: Array<[number, number]>
    custom: { count: number, min: number, max: number, mean: number, stddev: number, exceeds: number, p50: number, p99: number }
    added: { count: number, max: number, min: number }
    reset: { count: number, min: number, max: number, stddev: string }
    refused: { zero: Failure | 'returned', text: Failure | 'returned', percentile: Failure | 'returned', badOption: Failure | 'returned', badHighest: Failure | 'returned', badAdd: Failure | 'returned' }
  }>
  /** `monitorEventLoopDelay`: enable and disable answer whether the state changed, the histogram fills while it runs and stops when it is off. */
  readonly loopDelay?: Outcome<{
    enable: boolean[]
    filled: boolean
    valuesAreNumbers: boolean
    stoppedAfterDisable: boolean
    disable: boolean[]
    resetCount: number
    refused: { zero: Failure | 'returned', text: Failure | 'returned' }
  }>
  /** `perf_hooks.constants`: Node's table, read-only. */
  readonly constants?: Outcome<{ table: Record<string, number>, frozen: boolean, assignmentKept: boolean }>
  readonly error?: string
}

/** Values spread over several magnitudes: the buckets the histogram keeps them in, its mean, its deviation and its percentiles are fixed by them. */
const CORPUS = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377, 610, 987, 1597, 2584, 4181, 6765, 10946, 17711, 28657, 46368, 75025, 121393]

function histogram (): NonNullable<PerfHooksResults['histogram']> {
  const h = createHistogram()
  for (const value of CORPUS) h.record(value)
  const shape = { count: h.count, min: h.min, max: h.max, exceeds: h.exceeds, mean: h.mean, stddev: h.stddev, minBigInt: String(h.minBigInt), maxBigInt: String(h.maxBigInt), countBigInt: String(h.countBigInt) }
  const percentiles: Record<string, number> = {}
  for (const p of [1, 25, 50, 75, 90, 99, 99.9, 100]) percentiles[String(p)] = h.percentile(p)
  const custom = createHistogram({ lowest: 1, highest: 100_000, figures: 2 })
  for (const value of CORPUS) custom.record(value)
  const other = createHistogram()
  other.record(500_000)
  other.record(4)
  h.add(other)
  const added = { count: h.count, max: h.max, min: h.min }
  const map = [...h.percentiles.entries()].slice(0, 6).map(([percent, value]): [number, number] => [percent, value])
  h.reset()
  return {
    shape,
    percentiles,
    percentileBigInt: String(createHistogram().percentileBigInt(50)),
    map,
    custom: { count: custom.count, min: custom.min, max: custom.max, mean: custom.mean, stddev: custom.stddev, exceeds: custom.exceeds, p50: custom.percentile(50), p99: custom.percentile(99) },
    added,
    reset: { count: h.count, min: h.min, max: h.max, stddev: String(h.stddev) },
    refused: {
      zero: failed(() => createHistogram().record(0)),
      text: failed(() => createHistogram().record('1' as unknown as number)),
      percentile: failed(() => createHistogram().percentile(101)),
      badOption: failed(() => createHistogram({ lowest: 0 })),
      badHighest: failed(() => createHistogram({ lowest: 10, highest: 15 })),
      badAdd: failed(() => createHistogram().add({} as unknown as ReturnType<typeof createHistogram>))
    }
  }
}

async function loopDelay (): Promise<NonNullable<PerfHooksResults['loopDelay']>> {
  const monitor = monitorEventLoopDelay({ resolution: 5 })
  const enable = [monitor.enable(), monitor.enable()]
  await until(() => monitor.count > 0, 'the first sample of the loop delay')
  const filled = monitor.count > 0
  const valuesAreNumbers = [monitor.min, monitor.max, monitor.mean, monitor.stddev, monitor.percentile(50)].every((value) => typeof value === 'number' && !Number.isNaN(value) && value >= 0)
  const disable = [monitor.disable(), monitor.disable()]
  const stopped = monitor.count
  for (let i = 0; i < 20; i++) await turn()
  const stoppedAfterDisable = monitor.count === stopped
  monitor.reset()
  return {
    enable,
    filled,
    valuesAreNumbers,
    stoppedAfterDisable,
    disable,
    resetCount: monitor.count,
    refused: {
      zero: failed(() => monitorEventLoopDelay({ resolution: 0 })),
      text: failed(() => monitorEventLoopDelay({ resolution: 'fast' as unknown as number }))
    }
  }
}

function perfConstants (): NonNullable<PerfHooksResults['constants']> {
  const table: Record<string, number> = {}
  for (const name of Object.keys(constants).sort()) table[name] = (constants as unknown as Record<string, number>)[name] as number
  let assignmentKept = false
  try {
    (constants as unknown as Record<string, number>).NODE_PERFORMANCE_GC_MAJOR = 99
    assignmentKept = (constants as unknown as Record<string, number>).NODE_PERFORMANCE_GC_MAJOR === 99
  } catch {
    assignmentKept = false
  }
  return { table, frozen: Object.isFrozen(constants), assignmentKept }
}

async function run (): Promise<PerfHooksResults> {
  return {
    histogram: await attempt(histogram),
    loopDelay: await attempt(loopDelay),
    constants: await attempt(perfConstants)
  }
}

;(globalThis as unknown as { perfHooksE2e: { run: () => Promise<PerfHooksResults> } }).perfHooksE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
