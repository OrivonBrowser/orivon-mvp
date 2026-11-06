import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { rawRows } from '../../integrations/unread-rows.js'
import { MAX_SWAPS, openSwapStore, SWAP_ASIDE_PREFIX, SWAP_FILE } from '../swap-store.js'
import type { SwapStoreProblem } from '../swap-store.js'
import { record } from './swap-records.js'

const NOW = 1_800_000_000_000
const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-boltz-whole-'))
const BOM = '﻿'

function open (dir: string, notes: SwapStoreProblem[] = [], logs: string[] = []): ReturnType<typeof openSwapStore> {
  return openSwapStore({ dir, now: () => NOW, log: (line) => { logs.push(line) }, noteProblem: (problem) => { notes.push(problem) } })
}

const copiesOf = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith(SWAP_ASIDE_PREFIX)).sort()
const swapsOf = (dir: string): string[] => rawRows(readFileSync(join(dir, SWAP_FILE), 'utf8'), 'swaps') ?? []

describe('a swaps file that starts with a byte order mark', () => {
  it('is read as the file it is: the swap is found, nothing is set aside, and the next write has no mark', async () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), BOM + JSON.stringify({ version: 2, nextIndex: 5, swaps: [record(1)] }))
    const notes: SwapStoreProblem[] = []
    const store = open(dir, notes)
    expect(store.find(record(1).address)?.id).toBe('swap0001')
    expect(copiesOf(dir)).toEqual([])
    expect(store.aside()).toEqual([])
    expect(notes).toEqual([])
    await store.save(record(2))
    expect(readFileSync(join(dir, SWAP_FILE), 'utf8').startsWith('{')).toBe(true)
    expect(open(dir).find(record(1).address)?.id).toBe('swap0001')
  })

  it('keeps a record it cannot read, and the index it names, the same way', () => {
    const dir = dirOf()
    const unread = '{ "id": "future000",  "refundIndex": 70, "fee": 1.50 }'
    writeFileSync(join(dir, SWAP_FILE), `${BOM}{"version":2,"nextIndex":3,"swaps":[${unread}]}`)
    const store = open(dir)
    expect(store.kept()).toBe(1)
    expect(store.takeIndex()).toBe(71)
    expect(swapsOf(dir)).toEqual([unread])
  })
})

describe('a swaps file set aside as a whole', () => {
  it('is told to a report in fixed words that name no path, and its copy is listed for as long as it is there', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 3, nextIndex: 5, swaps: [record(1)] }))
    const notes: SwapStoreProblem[] = []
    const store = open(dir, notes)
    expect(notes.map((note) => note.code)).toEqual(['swaps-set-aside'])
    expect(notes[0]?.summary).not.toContain(dir)
    expect(notes[0]?.summary).toContain('copy')
    expect(store.aside()).toEqual(copiesOf(dir))
    expect(store.aside()).toHaveLength(1)
    expect(store.find(record(1).address)).toBeUndefined()
    const later: SwapStoreProblem[] = []
    expect(open(dir, later).aside()).toEqual(copiesOf(dir))
    expect(later.map((note) => note.code)).toEqual(['swaps-aside-copies'])
    expect(later[0]?.summary).not.toContain(dir)
  })

  it('is set aside when the swaps are written twice, so the earlier list is in a copy and not lost at the next save', () => {
    const dir = dirOf()
    const text = `{"version":2,"nextIndex":5,"swaps":[${JSON.stringify(record(1))}],"swaps":[${JSON.stringify(record(2))}]}`
    writeFileSync(join(dir, SWAP_FILE), text)
    const store = open(dir)
    expect(copiesOf(dir)).toHaveLength(1)
    expect(readFileSync(join(dir, copiesOf(dir)[0] as string), 'utf8')).toBe(text)
    expect(store.aside()).toHaveLength(1)
    expect(store.find(record(2).address)).toBeUndefined()
  })

  it('lists no copy when the file is read, and none that another file of the folder is named like', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 5, swaps: [record(1)] }))
    writeFileSync(join(dir, 'boltz-swaps.json.bak'), 'a backup')
    expect(open(dir).aside()).toEqual([])
  })
})

describe('the next refund index after a file that is set aside', () => {
  it('jumps well past anything found when the counter cannot be read, in whatever form the records write theirs', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 3, nextIndex: '9', swaps: [{ ...record(1), refundIndex: '8' }] }))
    const index = open(dir).takeIndex()
    expect(index).toBeGreaterThanOrEqual(2 ** 20)
    expect(index).toBeLessThan(0x7fffffff)
  })

  it('jumps past a quoted, a hex and an exponent form in a text that is no JSON', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), '{"version": 3, "nextIndex": "0x10", "swaps": [{"refundIndex": 1e2}, {"refundIndex": "77"} ')
    expect(open(dir).takeIndex()).toBeGreaterThanOrEqual(2 ** 20)
  })

  it('goes past the counter and every index of the records when the counter is a number', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 3, nextIndex: 40, swaps: [{ refundIndex: 60 }] }))
    expect(open(dir).takeIndex()).toBe(61)
  })

  it('names an index kept in a member of a record, however deep, so a record of a newer build keeps its key', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 3, swaps: [{ id: 'future', legs: [{ refund: { refundIndex: 90 } }] }] }))
    expect(open(dir).takeIndex()).toBe(91)
  })

  it('does not hand out an index twice across restarts, whatever the file says in between', () => {
    const dir = dirOf()
    const first = open(dir)
    const taken = [first.takeIndex(), first.takeIndex()]
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 0, swaps: [] }))
    const second = open(dir)
    taken.push(second.takeIndex())
    expect(new Set(taken).size).toBe(3)
  })
})

describe('a swap whose account name does not fit', () => {
  it('stays in the file as written, unread, rather than losing its name at the next save', async () => {
    const dir = dirOf()
    const named = JSON.stringify(record(1, { account: 'a'.repeat(121) }))
    writeFileSync(join(dir, SWAP_FILE), `{"version":2,"nextIndex":9,"swaps":[${named}]}`)
    const store = open(dir)
    expect(store.kept()).toBe(1)
    await store.save(record(2))
    expect(swapsOf(dir)[0]).toBe(named)
  })

  it('reads one whose name is empty, which says nothing', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), `{"version":2,"nextIndex":9,"swaps":[${JSON.stringify(record(1, { account: '' }))}]}`)
    expect(open(dir).find(record(1).address)?.id).toBe('swap0001')
  })
})

describe('the room a settled swap leaves', () => {
  const full = (): { dir: string, swaps: unknown[] } => {
    const dir = dirOf()
    return { dir, swaps: Array.from({ length: MAX_SWAPS }, (_, n) => n === 0 ? { ...record(n), settledAt: 5 } : record(n)) }
  }

  it('does not take another lockup with it: a record that repeats only the id stays, and is read once the id is free', async () => {
    const { dir, swaps } = full()
    const other = record(0, { address: 'bc1pelsewhereqqqqqqqqqq', paymentHash: 'ff'.repeat(32) })
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: MAX_SWAPS, swaps: [...swaps, other] }))
    const store = open(dir)
    expect(store.kept()).toBe(1)
    await store.save(record(MAX_SWAPS))
    expect(swapsOf(dir).filter((text) => text.includes('bc1pelsewhere'))).toHaveLength(1)
    expect(open(dir).find('bc1pelsewhereqqqqqqqqqq')?.id).toBe('swap0000')
  }, 30_000)

  it('takes a copy of it with it: a record that repeats the address and the payment hash goes, so it does not come back live', async () => {
    const { dir, swaps } = full()
    const copy = record(0, { id: 'swapcopy' })
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: MAX_SWAPS, swaps: [...swaps, copy] }))
    const store = open(dir)
    expect(store.kept()).toBe(1)
    await store.save(record(MAX_SWAPS))
    expect(swapsOf(dir).some((text) => text.includes('swapcopy'))).toBe(false)
    expect(open(dir).find(record(0).address)).toBeUndefined()
  }, 30_000)

  it('keeps a record that names the address with another payment hash, as the file has it', async () => {
    const { dir, swaps } = full()
    const twin = record(999, { address: record(0).address })
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 2000, swaps: [...swaps, twin] }))
    const store = open(dir)
    await store.save(record(MAX_SWAPS))
    expect(swapsOf(dir).some((text) => text.includes('swap0999'))).toBe(true)
  }, 30_000)
})
