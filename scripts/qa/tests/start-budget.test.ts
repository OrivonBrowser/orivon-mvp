import { describe, expect, it } from 'vitest'
import { BUDGET_FACTOR_PACKAGE, BUDGET_FACTOR_SOURCE, BUDGET_FLOOR_MS, judge, median, STRETCHES, withinBudget } from '../start-budget.mjs'
import { parseBareLine } from '../start-launch.mjs'

const bare = (...times: number[]): Array<{ windowShownMs: number, skewMs: number }> => times.map((windowShownMs) => ({ windowShownMs, skewMs: 0 }))
const record = (marks: Partial<Record<string, number>> = {}, hooks: object = {}): object => ({
  schema: 2,
  base: 'process-creation',
  marks: { entry: 150, launched: 155, bootStart: 270, appReady: 340, firstWindowStart: 500, windowShown: 750, ...marks },
  hooks
})

describe('median', () => {
  it('takes the middle, or the mean of the two middle values', () => {
    expect(median([900, 100, 300])).toBe(300)
    expect(median([1, 2, 3, 10])).toBe(3)
  })
})

describe('the constants', () => {
  it('holds the build from source to a looser factor than the package, over shares that cover the whole start', () => {
    expect(BUDGET_FACTOR_SOURCE).toBeGreaterThan(BUDGET_FACTOR_PACKAGE)
    expect(STRETCHES.reduce((sum, stretch) => sum + stretch.share, 0)).toBeCloseTo(1)
  })
})

describe('judge', () => {
  it('passes a start within the floor however fast the bare app is', () => {
    const judged = judge({ bare: bare(100, 100, 100), records: [record(), record(), record()], factor: 4 })
    expect(judged).toMatchObject({ ok: true, budgetMs: BUDGET_FLOOR_MS, windowShownMs: 750, bareMs: 100 })
  })

  it('grows the budget with the bare app on a slow machine', () => {
    const judged = judge({ bare: bare(500), records: [record({ windowShown: 1900 })], factor: 4 })
    expect(judged).toMatchObject({ ok: true, budgetMs: 2000 })
  })

  it('names the stretch that took the most over its share, how much over, and the slowest hooks before the window', () => {
    const late = record({ firstWindowStart: 3340, windowShown: 3590 }, { afterReady: { extensions: 3000, route: 20 }, afterWindow: { loader: 9000 } })
    const judged = judge({ bare: bare(310), records: [late, late, late], factor: 4 })
    expect(judged.ok).toBe(false)
    expect(judged.stretch).toEqual({ from: 'appReady', to: 'firstWindowStart', ms: 3000, normalMs: 205 })
    expect(judged.message).toBe('the first window took 3590 ms, over the 1240 ms budget by 2350 ms (bare Electron 310 ms x 4.0): 3000 ms of it between appReady and firstWindowStart, which normally takes 205 ms; slowest hooks: extensions (afterReady) 3000 ms, route (afterReady) 20 ms')
  })

  it('takes a creation time the system reports early off every mark, the first stretch included', () => {
    const skewed = record({ entry: 750, launched: 755, bootStart: 870, appReady: 940, firstWindowStart: 1100, windowShown: 1350 })
    expect(judge({ bare: [{ windowShownMs: 300, skewMs: 600 }], records: [skewed], factor: 4 })).toMatchObject({ ok: true, windowShownMs: 750 })
  })

  it('fails a launch that gave no record, or no mark up to the window, and says so', () => {
    expect(judge({ bare: bare(300), records: [record(), null], factor: 4 }).message).toBe('1 of 2 launches of Orivon gave no start-up record up to windowShown')
    expect(judge({ bare: bare(300), records: [record({ windowShown: undefined })], factor: 4 }).ok).toBe(false)
  })

  it('fails when the bare app gave no time to judge against', () => {
    expect(judge({ bare: [{ error: 'no window' }], records: [record()], factor: 4 }).message).toBe('1 of 1 launches of the bare app gave no time: no window')
    expect(judge({ bare: [], records: [record()], factor: 4 }).ok).toBe(false)
  })
})

describe('withinBudget', () => {
  const slow = { bare: bare(300), records: [record({ windowShown: 5000 })] }
  const fine = { bare: bare(300), records: [record()] }

  it('measures once when the first run is within', async () => {
    const result = await withinBudget(async () => fine, 4)
    expect(result).toMatchObject({ ok: true })
    expect(result.attempts).toHaveLength(1)
  })

  it('runs a series over budget once more, and only two failures fail', async () => {
    const runs = [slow, fine]
    expect((await withinBudget(async () => runs.shift() as typeof fine, 4)).ok).toBe(true)
    const twice = await withinBudget(async () => slow, 4)
    expect(twice.ok).toBe(false)
    expect(twice.attempts).toHaveLength(2)
  })
})

describe('parseBareLine', () => {
  it('counts from the spawn to the window, and reports how early the creation time is', () => {
    expect(parseBareLine('noise\n[orivon][bare] {"createdAt":9600,"shownAt":10400}\n', 10_000)).toEqual({ windowShownMs: 400, skewMs: 400 })
    expect(parseBareLine('nothing yet', 0)).toBeUndefined()
  })
})
