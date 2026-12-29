import { describe, expect, it, vi } from 'vitest'
import { FIRST_RESTART_MS, MAX_RESTART_MS, STABLE_AFTER_MS, superviseBackground } from '../background-run.js'
import type { BackgroundInstance } from '../background-run.js'

const flush = async (): Promise<void> => { for (let turn = 0; turn < 6; turn++) await Promise.resolve() }

interface Rig {
  readonly instance: BackgroundInstance & { readonly starts: number[], readonly stops: number[], end: (failure?: string, by?: 'erasure') => void }
  readonly time: { at: number }
  readonly timers: Array<{ at: number, run: () => void, cancelled: boolean }>
  readonly ended: Array<string | undefined>
  /** Runs the timers due at `time.at` and lets the start they made finish. */
  readonly fire: () => Promise<void>
  readonly supervisor: ReturnType<typeof superviseBackground>
}

function rig (hasRun = true): Rig {
  const time = { at: 1_000_000 }
  const timers: Rig['timers'] = []
  const ended: Rig['ended'] = []
  let listener: ((failure: string | undefined, by?: 'erasure') => void) | undefined
  const starts: number[] = []
  const stops: number[] = []
  const instance: Rig['instance'] = {
    starts,
    stops,
    start: vi.fn(async () => { starts.push(time.at); return hasRun }),
    stop: vi.fn(() => { stops.push(time.at) }),
    onEnded: (next) => { listener = next },
    end: (failure, by) => { listener?.(failure, by) }
  }
  const supervisor = superviseBackground({
    instance,
    ended: (failure) => { ended.push(failure) },
    now: () => time.at,
    setTimer: (run, ms) => {
      const timer = { at: time.at + ms, run, cancelled: false }
      timers.push(timer)
      return timer
    },
    clearTimer: (timer) => { (timer as Rig['timers'][number]).cancelled = true }
  })
  return {
    instance,
    time,
    timers,
    ended,
    supervisor,
    fire: async () => {
      for (const timer of timers.filter((candidate) => !candidate.cancelled && candidate.at <= time.at)) { timer.cancelled = true; timer.run() }
      await flush()
    }
  }
}

describe('a background instance that keeps running', () => {
  it('is started at once', async () => {
    const { instance } = rig()
    await flush()
    expect(instance.starts).toHaveLength(1)
  })

  it('is started again after each ending, waiting twice as long each time up to a minute', async () => {
    const { instance, time, timers, fire } = rig()
    const waits: number[] = []
    for (let ending = 0; ending < 9; ending++) {
      instance.end('unavailable')
      const timer = timers[timers.length - 1]!
      waits.push(timer.at - time.at)
      time.at = timer.at
      await fire()
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000])
    expect(FIRST_RESTART_MS).toBe(1_000)
    expect(MAX_RESTART_MS).toBe(60_000)
    expect(instance.starts).toHaveLength(10)
  })

  it('starts the waits over when a run lasted long enough to be well', async () => {
    const { instance, time, timers, fire } = rig()
    instance.end()
    time.at += 1_000
    await fire()
    instance.end()
    time.at += 2_000
    await fire()
    time.at += STABLE_AFTER_MS
    instance.end()
    const timer = timers[timers.length - 1]!
    expect(timer.at - time.at).toBe(FIRST_RESTART_MS)
  })

  it('does not start the waits over for a run that ended just short of the time', async () => {
    const { instance, time, timers, fire } = rig()
    instance.end()
    time.at += 1_000
    await fire()
    time.at += STABLE_AFTER_MS - 1
    instance.end()
    expect(timers[timers.length - 1]!.at - time.at).toBe(2_000)
  })

  it('reports every ending with the failure it ended in', () => {
    const { instance, ended } = rig()
    instance.end('timeout')
    instance.end()
    expect(ended).toEqual(['timeout', undefined])
  })

  it('stops the instance and the restart that was waiting', async () => {
    const { instance, supervisor, time, timers, fire } = rig()
    await flush()
    instance.end()
    supervisor.stop()
    time.at += FIRST_RESTART_MS
    await fire()
    expect(instance.starts).toHaveLength(1)
    expect(timers.every((timer) => timer.cancelled)).toBe(true)
    expect(instance.stops).toHaveLength(1)
  })

  it('ignores an ending that comes after it was stopped', () => {
    const { instance, supervisor, ended, timers } = rig()
    supervisor.stop()
    instance.end('limit')
    expect(ended).toEqual([])
    expect(timers).toHaveLength(0)
  })

  it('stops an instance that was still starting when it was stopped', async () => {
    const time = { at: 0 }
    let release: (runs: boolean) => void = () => {}
    const stops: number[] = []
    const supervisor = superviseBackground({
      instance: { start: async () => await new Promise<boolean>((resolve) => { release = resolve }), stop: () => { stops.push(time.at) }, onEnded: () => {} },
      ended: () => {},
      now: () => time.at
    })
    supervisor.stop()
    expect(stops).toHaveLength(1)
    release(true)
    await flush()
    expect(stops).toHaveLength(2)
  })
})

describe('a background instance the browser stopped for an erasure', () => {
  it('is started again at once, with no ending reported', async () => {
    const { instance, ended, timers } = rig()
    await flush()
    instance.end(undefined, 'erasure')
    await flush()
    expect(instance.starts).toHaveLength(2)
    expect(ended).toEqual([])
    expect(timers).toHaveLength(0)
  })

  it('leaves the wait where it was: the next ending of the component\'s own waits as it would have, however many erasures came between', async () => {
    const { instance, time, timers, fire, ended } = rig()
    await flush()
    instance.end('unavailable')
    expect(timers.at(-1)!.at - time.at).toBe(1_000)
    time.at = timers.at(-1)!.at
    await fire()
    for (let erasure = 0; erasure < 5; erasure++) { instance.end(undefined, 'erasure'); await flush() }
    instance.end('unavailable')
    expect(timers.at(-1)!.at - time.at).toBe(2_000)
    expect(ended).toEqual(['unavailable', 'unavailable'])
  })

  it('does not start a second instance while a wait armed by an ending is still running down', async () => {
    const { instance, time, timers, fire } = rig()
    await flush()
    instance.end('unavailable')
    const starts = instance.starts.length
    instance.end(undefined, 'erasure')
    await flush()
    expect(instance.starts).toHaveLength(starts)
    time.at = timers.at(-1)!.at
    await fire()
    expect(instance.starts).toHaveLength(starts + 1)
  })

  it('is ignored after the supervisor was stopped', async () => {
    const { instance, supervisor } = rig()
    await flush()
    supervisor.stop()
    instance.end(undefined, 'erasure')
    await flush()
    expect(instance.starts).toHaveLength(1)
  })
})

describe('a component with nothing to run in the background', () => {
  it('is left alone: no restart is planned and no ending is reported', async () => {
    const { instance, ended, timers } = rig(false)
    await flush()
    expect(instance.starts).toHaveLength(1)
    expect(ended).toEqual([])
    expect(timers).toHaveLength(0)
  })
})
