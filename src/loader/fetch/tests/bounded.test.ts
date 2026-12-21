// The bounded pool both the bundle's asset fetch and the restore of the installed apps run through: how many items run at
// once, what it does with the ones that fail, and what comes back.

import { describe, expect, it } from 'vitest'
import { inputOrder, mapBounded } from '../bounded.js'

/** Work that answers only when the test says so, and counts how many items are in it at once. */
function held (): { work: (item: number) => Promise<number>, release: () => Promise<void>, peak: () => number, started: () => number[] } {
  const waiting: Array<() => void> = []
  const started: number[] = []
  let inside = 0
  let peak = 0
  return {
    work: async (item) => {
      started.push(item)
      inside += 1
      peak = Math.max(peak, inside)
      await new Promise<void>((resolve) => { waiting.push(resolve) })
      inside -= 1
      return item * 10
    },
    release: async () => {
      waiting.splice(0).forEach((resolve) => { resolve() })
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
    peak: () => peak,
    started: () => [...started]
  }
}

describe('mapBounded', () => {
  it('works at most `limit` items at once, and all of them in the end', async () => {
    const pool = held()
    const done = mapBounded([1, 2, 3, 4, 5, 6, 7], 3, pool.work)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(pool.started()).toEqual([1, 2, 3])
    for (let round = 0; round < 4; round++) await pool.release()
    expect(await done).toEqual([10, 20, 30, 40, 50, 60, 70])
    expect(pool.peak()).toBe(3)
  })

  it('returns the results in the order of the items, whatever order they finish in', async () => {
    const delays = [30, 1, 15, 5]
    const order: number[] = []
    const results = await mapBounded(delays, 4, async (delay, index) => {
      await new Promise((resolve) => setTimeout(resolve, delay))
      order.push(index)
      return `item ${String(index)}`
    })
    expect(order).toEqual([1, 3, 2, 0])
    expect(results).toEqual(['item 0', 'item 1', 'item 2', 'item 3'])
  })

  it('goes on past a result that says it failed: every item is worked', async () => {
    const worked: number[] = []
    const results = await mapBounded([1, 2, 3, 4], 2, async (item) => {
      worked.push(item)
      return item % 2 === 0 ? { ok: false as const } : { ok: true as const }
    })
    expect(worked.sort()).toEqual([1, 2, 3, 4])
    expect(results.map((result) => result.ok)).toEqual([true, false, true, false])
  })

  it('starts the items in the order `nextIndex` names them, and stops when it runs out', async () => {
    const started: string[] = []
    const order = [2, 0]
    const results = await mapBounded(['a', 'b', 'c'], 1, async (item) => { started.push(item); return item.toUpperCase() }, () => order.shift())
    expect(started).toEqual(['c', 'a'])
    expect(results[2]).toBe('C')
    expect(results[0]).toBe('A')
    expect(1 in results).toBe(false)
  })

  it('works nothing for no items, and with more lanes than items starts only as many as there are items', async () => {
    expect(await mapBounded([], 4, async () => 1)).toEqual([])
    const pool = held()
    const done = mapBounded([1, 2], 9, pool.work)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await pool.release()
    await done
    expect(pool.peak()).toBe(2)
  })

  it('adds `more.lanes` once `more.when` settles, and not before', async () => {
    const pool = held()
    let widen = (): void => {}
    const when = new Promise<void>((resolve) => { widen = resolve })
    const done = mapBounded([1, 2, 3, 4, 5, 6], 2, pool.work, undefined, { lanes: 3, when })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(pool.started()).toEqual([1, 2])
    widen()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(pool.started()).toEqual([1, 2, 3, 4, 5])
    for (let round = 0; round < 4; round++) await pool.release()
    expect(await done).toEqual([10, 20, 30, 40, 50, 60])
    expect(pool.peak()).toBe(5)
  })

  it('finishes at the narrow width when `more.when` never settles', async () => {
    const pool = held()
    const done = mapBounded([1, 2, 3, 4], 2, pool.work, undefined, { lanes: 4, when: new Promise(() => {}) })
    for (let round = 0; round < 3; round++) await pool.release()
    expect(await done).toEqual([10, 20, 30, 40])
    expect(pool.peak()).toBe(2)
  })

  it('rejects, and ends the lane, when `work` throws', async () => {
    await expect(mapBounded([1, 2, 3], 1, async (item) => { if (item === 2) throw new Error('boom'); return item })).rejects.toThrow('boom')
  })
})

describe('inputOrder', () => {
  it('gives each index once, in order, then undefined', () => {
    const next = inputOrder(2)
    expect([next(), next(), next(), next()]).toEqual([0, 1, undefined, undefined])
  })
})
