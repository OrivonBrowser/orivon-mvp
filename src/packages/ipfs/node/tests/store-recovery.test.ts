import { describe, expect, it } from 'vitest'
import { MAX_CONDITION_WORDS } from '../../../../integrations/condition-report.js'
import { DATABASE_FILE, KEYS_FILE } from '../config.js'
import { inStore } from '../clear-store.js'
import { NEW_STORE_WORDS, NO_STORE_WORDS, SET_ASIDE_FILE, dropSetAside, runOverStore, setStoreAside, storeFailureOf } from '../store-recovery.js'
import type { RunEnd, RunOverStore, StoreUse } from '../store-recovery.js'
import { createPageFs } from '../storage/page-fs.js'
import { memoryBackend } from './memory-backend.test-helpers.js'

const DAMAGED: RunEnd = { code: 1, lines: ['Error: sqlite: database disk image is malformed'] }
const HELD: RunEnd = { code: 1, lines: ['Error: sqlite: database is locked'] }

/** Runs that end with each of `ends` in turn, then with 0: what each was over, and what was done between them. */
async function outcome (ends: readonly RunEnd[], over: Partial<RunOverStore> = {}): Promise<{ runs: StoreUse[], aside: number, dropped: number, waits: number[], lines: string[], last: RunEnd }> {
  const runs: StoreUse[] = []
  const waits: number[] = []
  const lines: string[] = []
  let aside = 0
  let dropped = 0
  const last = await runOverStore({
    run: async (use) => { runs.push(use); return ends[runs.length - 1] ?? { code: 0, lines: [] } },
    setAside: async () => { aside += 1 },
    dropSetAside: async () => { dropped += 1; return false },
    prepare: async () => {},
    stopped: () => false,
    wait: async (ms) => { waits.push(ms) },
    log: (line) => { lines.push(line) },
    ...over
  })
  return { runs, aside, dropped, waits, lines, last }
}

describe('what the last lines of a run say of the store', () => {
  it.each([
    [['Error: sqlite: database disk image is malformed'], 'damaged'],
    [['Error: sqlite: file is not a database'], 'damaged'],
    [['Error: sqlite: database is locked'], 'unusable'],
    [['Error: sqlite: database or disk is full'], 'unusable'],
    [['Error: sqlite: disk I/O error', 'Error code 10: disk I/O error'], 'unusable'],
    [['Error: the port is taken'], undefined],
    [[], undefined]
  ] as const)('%j is %s', (lines, said) => { expect(storeFailureOf(lines)).toBe(said) })

  it('is nothing for the file of the keys, which is never set aside for the store\'s sake', () => {
    expect(storeFailureOf(['Error: open keys.db', 'Caused by:', '    sqlite: file is not a database'])).toBeUndefined()
  })
})

describe('a node whose store cannot be opened', () => {
  it('runs once when it ends for another reason', async () => {
    expect((await outcome([{ code: 1, lines: ['a crash'] }])).runs).toEqual(['kept'])
  })

  it('has a damaged store set aside at once, and runs again over a new one', async () => {
    const { runs, aside, waits, lines } = await outcome([DAMAGED])
    expect(runs).toEqual(['kept', 'new'])
    expect(aside).toBe(1)
    expect(waits).toEqual([])
    expect(lines).toEqual([expect.stringContaining('damaged')])
  })

  it('waits for a store that is only held, twice, and touches nothing of it', async () => {
    const { runs, aside, waits } = await outcome([HELD, HELD])
    expect(runs).toEqual(['kept', 'kept', 'kept'])
    expect(waits).toEqual([1000, 3000])
    expect(aside).toBe(0)
  })

  it('runs with none for this run when it still cannot be used: what sites kept in it stays where it is', async () => {
    const { runs, aside, dropped, last } = await outcome(Array.from({ length: 5 }, () => HELD))
    expect(runs).toEqual(['kept', 'kept', 'kept', 'none'])
    expect(aside).toBe(0)
    expect(dropped).toBe(1)
    expect(last).toBe(HELD)
  })

  it('deletes one set aside before to make room, before it does without', async () => {
    let there = true
    const { runs, lines } = await outcome(Array.from({ length: 3 }, () => HELD), { dropSetAside: async () => { const was = there; there = false; return was } })
    expect(runs).toEqual(['kept', 'kept', 'kept', 'kept'])
    expect(lines.at(-1)).toContain('to make room')
  })

  it('runs with none when the damaged one cannot be set aside, or the new one is damaged too', async () => {
    expect((await outcome([DAMAGED], { setAside: async () => { throw new Error('EACCES') } })).runs).toEqual(['kept', 'none'])
    const twice = await outcome([DAMAGED, DAMAGED])
    expect(twice.runs).toEqual(['kept', 'new', 'none'])
    expect(twice.aside).toBe(1)
  })

  it('runs no more once it is stopped', async () => {
    let runs = 0
    await outcome([DAMAGED], { run: async () => { runs += 1; return DAMAGED }, stopped: () => runs > 0 })
    expect(runs).toBe(1)
  })
})

describe('a store set aside', () => {
  const text = (bytes: Uint8Array | undefined): string | undefined => bytes === undefined ? undefined : new TextDecoder().decode(bytes)

  it('is kept whole beside the new one, in place of the last, and never touches the keys', async () => {
    const backend = memoryBackend()
    const put = (name: string, value: string): void => { backend.files.set(name, new TextEncoder().encode(value)) }
    put(DATABASE_FILE, 'blocks'); put(`${DATABASE_FILE}-wal`, 'log'); put(KEYS_FILE, 'keys'); put(SET_ASIDE_FILE, 'older'); put(`${SET_ASIDE_FILE}-shm`, 'older')
    const fs = createPageFs(backend)
    await setStoreAside(fs)
    expect([...backend.files.keys()].sort()).toEqual([SET_ASIDE_FILE, `${SET_ASIDE_FILE}-wal`, KEYS_FILE].sort())
    expect(text(backend.files.get(SET_ASIDE_FILE))).toBe('blocks')
    expect(text(backend.files.get(`${SET_ASIDE_FILE}-wal`))).toBe('log')
    expect(await dropSetAside(fs)).toBe(true)
    expect([...backend.files.keys()]).toEqual([KEYS_FILE])
    expect(await dropSetAside(fs)).toBe(false)
  })

  it('goes with the store when cached data is cleared', () => {
    for (const side of ['', '-wal', '-shm', '-journal']) expect(inStore(`${SET_ASIDE_FILE}${side}`)).toBe(true)
  })
})

it('says how the node stands in words a condition holds whole', () => {
  for (const words of [NO_STORE_WORDS, NEW_STORE_WORDS]) expect(words.length).toBeLessThanOrEqual(MAX_CONDITION_WORDS)
})
