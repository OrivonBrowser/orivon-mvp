import { describe, expect, it } from 'vitest'
import type { NodeStore } from '../kind.js'
import { runOverStore } from '../store-recovery.js'
import type { RunEnd } from '../store-recovery.js'

const store: NodeStore = {
  failureOf: (lines) => lines.includes('damaged') ? 'damaged' : lines.includes('unusable') ? 'unusable' : undefined,
  remove: async () => {},
  withoutStore: () => ['node', 'memory']
}

/** Runs that end with each of `ends` in turn; `removed` and `waits` record what was done between them. */
async function outcome (ends: readonly RunEnd[], kept: NodeStore | null = store): Promise<{ runs: Array<readonly string[]>, removed: number, waits: number[], last: RunEnd }> {
  const runs: Array<readonly string[]> = []
  const waits: number[] = []
  let removed = 0
  const last = await runOverStore({
    args: ['node', 'db'],
    store: kept === null ? undefined : { ...kept, remove: async () => { removed += 1 } },
    run: async (args) => { runs.push(args); return ends[runs.length - 1] ?? { code: 0, lines: [] } },
    prepare: async () => {},
    stopped: () => false,
    wait: async (ms) => { waits.push(ms) },
    log: () => {}
  })
  return { runs, removed, waits, last }
}

const failed = (why: string): RunEnd => ({ code: 1, lines: [why] })

describe('runOverStore', () => {
  it('runs once when the node ends for another reason, or has no store', async () => {
    expect((await outcome([failed('a crash')])).runs).toHaveLength(1)
    expect((await outcome([failed('damaged')], null)).runs).toHaveLength(1)
  })

  it('removes a damaged store at once and runs again over a new one', async () => {
    const { runs, removed, waits } = await outcome([failed('damaged')])
    expect(runs).toEqual([['node', 'db'], ['node', 'db']])
    expect(removed).toBe(1)
    expect(waits).toEqual([])
  })

  it('waits for a store another program holds before it removes anything', async () => {
    const { runs, removed, waits } = await outcome([failed('unusable')])
    expect(runs).toHaveLength(2)
    expect(removed).toBe(0)
    expect(waits).toEqual([1000])
  })

  it('tries twice more, then removes the store, then runs without one', async () => {
    const all = Array.from({ length: 5 }, () => failed('unusable'))
    const { runs, removed, waits, last } = await outcome(all)
    expect(waits).toEqual([1000, 3000])
    expect(removed).toBe(1)
    expect(runs).toEqual([['node', 'db'], ['node', 'db'], ['node', 'db'], ['node', 'db'], ['node', 'memory']])
    expect(last.code).toBe(1)
  })

  it('runs without a store it cannot remove, with no further run over it', async () => {
    const stuck: NodeStore = { ...store, remove: async () => { throw new Error('EACCES') } }
    const runs: Array<readonly string[]> = []
    await runOverStore({ args: ['node', 'db'], store: { ...stuck, remove: async () => { await stuck.remove('') } }, run: async (args) => { runs.push(args); return runs.length === 1 ? failed('damaged') : { code: 0, lines: [] } }, prepare: async () => {}, stopped: () => false, wait: async () => {}, log: () => {} })
    expect(runs).toEqual([['node', 'db'], ['node', 'memory']])
  })

  it('runs no more once the node is stopped', async () => {
    let runs = 0
    await runOverStore({ args: [], store: { ...store, remove: async () => {} }, run: async () => { runs += 1; return failed('damaged') }, prepare: async () => {}, stopped: () => runs > 0, wait: async () => {}, log: () => {} })
    expect(runs).toBe(1)
  })
})
