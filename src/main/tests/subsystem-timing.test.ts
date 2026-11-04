import { describe, expect, it } from 'vitest'
import { createSubsystemContext, runAfterReady, runBeforeReady } from '../registry.js'
import type { Subsystem } from '../registry.js'
import { SLOWEST_SHOWN, startTiming, startupSummary } from '../subsystem-timing.js'
import type { SubsystemTiming } from '../subsystem-timing.js'
import type { App } from 'electron'

const timing = (name: string, ms: number, phase: SubsystemTiming['phase'] = 'afterReady'): SubsystemTiming => ({ name, phase, ms })

describe('startupSummary', () => {
  it('is one line with the total and the three slowest hooks, slowest first', () => {
    const line = startupSummary([timing('a', 10), timing('verifier', 410.4), timing('b', 5), timing('extensions', 220), timing('loader', 90.6), timing('c', 1)])
    expect(line).toBe('[orivon][startup] 6 subsystems started in 737 ms; slowest: verifier afterReady 410 ms, extensions afterReady 220 ms, loader afterReady 91 ms')
    expect(line).not.toContain('\n')
    expect(SLOWEST_SHOWN).toBe(3)
  })

  it('names fewer when fewer subsystems started', () => {
    expect(startupSummary([timing('only', 12)])).toBe('[orivon][startup] 1 subsystems started in 12 ms; slowest: only afterReady 12 ms')
  })

  it('counts a subsystem once however many phases it has, and names the phase of each slow hook', () => {
    const line = startupSummary([timing('verifier', 30, 'beforeReady'), timing('verifier', 400), timing('route', 5)])
    expect(line).toContain('2 subsystems started in 435 ms')
    expect(line).toContain('slowest: verifier afterReady 400 ms, verifier beforeReady 30 ms, route afterReady 5 ms')
  })

  it('still says the start happened when nothing was timed', () => {
    expect(startupSummary([])).toBe('[orivon][startup] 0 subsystems started in 0 ms')
  })
})

describe('startTiming', () => {
  it('records the time between its call and the returned function\'s', () => {
    const timings: SubsystemTiming[] = []
    let clock = 100
    const done = startTiming(timings, 'x', 'beforeReady', () => clock)
    clock = 142.5
    done()
    expect(timings).toEqual([{ name: 'x', phase: 'beforeReady', ms: 42.5 }])
  })

  it('measures nothing when no list was given', () => {
    expect(() => { startTiming(undefined, 'x', 'afterReady')() }).not.toThrow()
  })
})

describe('the run functions with a list of timings', () => {
  const ctx = createSubsystemContext({} as unknown as App)

  it('record each hook that ran, by subsystem and phase, in order, including one that threw', async () => {
    const list: Subsystem[] = [
      { name: 'a', beforeReady: () => {}, afterReady: async () => {} },
      { name: 'passive' },
      { name: 'broken', beforeReady: () => { throw new Error('no') } }
    ]
    const timings: SubsystemTiming[] = []

    const before = runBeforeReady(list, timings)
    await runAfterReady(list, ctx, timings)

    expect(before).toHaveLength(1)
    expect(timings.map(({ name, phase }) => `${name}:${phase}`)).toEqual(['a:beforeReady', 'broken:beforeReady', 'a:afterReady'])
    for (const { ms } of timings) expect(ms).toBeGreaterThanOrEqual(0)
  })

  it('wait for a slow afterReady and count it', async () => {
    const timings: SubsystemTiming[] = []
    await runAfterReady([{ name: 'slow', afterReady: async () => { await new Promise((resolve) => { setTimeout(resolve, 30) }) } }], ctx, timings)
    expect(timings[0]!.ms).toBeGreaterThanOrEqual(25)
  })
})
