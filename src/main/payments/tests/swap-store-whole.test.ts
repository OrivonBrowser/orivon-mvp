import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { rawRows } from '../../integrations/unread-rows.js'
import { MAX_FILE_BYTES, MAX_SWAPS, openSwapStore, SWAP_ASIDE_PREFIX, SWAP_FILE } from '../swap-store.js'
import type { SwapStoreProblem } from '../swap-store.js'
import { SWAP_SKIPPED_FILE } from '../swap-unread-copies.js'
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

describe('a swaps file of a version this build does not read', () => {
  const foreign = (dir: string, extra: Record<string, unknown> = {}): string => {
    const text = JSON.stringify({ version: 3, nextIndex: 5, swaps: [record(1)], ...extra })
    writeFileSync(join(dir, SWAP_FILE), text)
    return text
  }

  it('is copied and left where it is: the store is blocked, answers on the side of doubt, writes nothing and says so in fixed words', async () => {
    const dir = dirOf()
    const text = foreign(dir)
    const notes: SwapStoreProblem[] = []
    const store = open(dir, notes)
    expect(readFileSync(join(dir, SWAP_FILE), 'utf8')).toBe(text)
    expect(copiesOf(dir)).toHaveLength(1)
    expect(readFileSync(join(dir, copiesOf(dir)[0] as string), 'utf8')).toBe(text)
    expect(store.blocked()).toBeDefined()
    expect(store.canSetAside()).toBe(true)
    expect(store.find(record(1).address)).toBeUndefined()
    await expect(store.save(record(2))).rejects.toThrow('nothing is written over it')
    expect(() => store.takeIndex()).toThrow('nothing is written over it')
    expect(readFileSync(join(dir, SWAP_FILE), 'utf8')).toBe(text)
    expect(notes[0]?.code).toBe('swaps-foreign')
    expect(notes.map((note) => note.summary).join('\n')).not.toContain(dir)
    expect(store.aside()).toEqual(copiesOf(dir))
  })

  it('stays blocked at the next start, with the one copy, and is read at once when it is mended', () => {
    const dir = dirOf()
    foreign(dir)
    open(dir)
    const again = open(dir)
    expect(again.blocked()).toBeDefined()
    expect(copiesOf(dir)).toHaveLength(1)
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 5, swaps: [record(1)] }))
    expect(open(dir).find(record(1).address)?.id).toBe('swap0001')
  })

  it('stays blocked for a swaps member written twice and for a file past the size it is read at, as it does for a version', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), `{"version":2,"nextIndex":5,"swaps":[${JSON.stringify(record(1))}],"swaps":[${JSON.stringify(record(2))}]}`)
    expect(open(dir).canSetAside()).toBe(true)
    const big = dirOf()
    writeFileSync(join(big, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 5, swaps: [record(1, { account: 'a'.repeat(MAX_FILE_BYTES) })] }))
    const store = open(big)
    expect(store.blocked()).toBeDefined()
    expect(store.canSetAside()).toBe(true)
  })

  it('is moved aside only when the person says so: the copy is the file, listed, and the store then starts empty past every index the file named', async () => {
    const dir = dirOf()
    const text = foreign(dir, { swaps: [{ ...record(1), refundIndex: 60 }] })
    const store = open(dir)
    const done = store.setAside()
    expect(done).toMatchObject({ ok: true })
    expect(copiesOf(dir)).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8'))).toMatchObject({ version: 2, nextIndex: 61, swaps: [] })
    expect(readFileSync(join(dir, copiesOf(dir)[0] as string), 'utf8')).toBe(text)
    expect(store.aside()).toEqual(copiesOf(dir))
    expect(store.blocked()).toBeUndefined()
    expect(store.kept()).toBe(0)
    expect(store.takeIndex()).toBe(61)
    await store.save(record(2))
    expect(open(dir).find(record(2).address)?.id).toBe('swap0002')
    expect(store.setAside()).toEqual({ ok: false, reason: 'not-blocked' })
  })

  it('is not moved when it was mended since: it is read as it now is', () => {
    const dir = dirOf()
    foreign(dir)
    const store = open(dir)
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 5, swaps: [record(1)] }))
    expect(store.setAside()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(store.find(record(1).address)?.id).toBe('swap0001')
    expect(readFileSync(join(dir, SWAP_FILE), 'utf8')).toContain('swap0001')
  })

  it('lists the copies of the folder when asked, not as they were at the start', () => {
    const dir = dirOf()
    foreign(dir)
    const store = open(dir)
    expect(store.aside()).toHaveLength(1)
    rmSync(join(dir, copiesOf(dir)[0] as string))
    expect(store.aside()).toEqual([])
  })

  it('offers no set-aside for a file it could not read, and none when nothing is blocked', () => {
    const dir = dirOf()
    const fine = open(dir)
    expect(fine.canSetAside()).toBe(false)
    expect(fine.setAside()).toEqual({ ok: false, reason: 'not-blocked' })
  })
})

describe('a swaps file that is no JSON at all', () => {
  it('is copied, the copy read back, and the store goes on with none, in fixed words that promise no version reads the copy', () => {
    const dir = dirOf()
    const bytes = '{"version": 2, "swaps": [{"id": "swap0001", '
    writeFileSync(join(dir, SWAP_FILE), bytes)
    const notes: SwapStoreProblem[] = []
    const store = open(dir, notes)
    expect(store.blocked()).toBeUndefined()
    expect(store.aside()).toHaveLength(1)
    expect(readFileSync(join(dir, store.aside()[0] as string), 'utf8')).toBe(bytes)
    expect(notes.map((note) => note.code)).toEqual(['swaps-set-aside'])
    expect(notes[0]?.summary).toContain('by hand')
    expect(notes[0]?.summary).not.toContain('newer version')
    expect(notes[0]?.summary).not.toContain(dir)
    const later: SwapStoreProblem[] = []
    expect(open(dir, later).aside()).toHaveLength(1)
    expect(later.map((note) => note.code)).toEqual(['swaps-set-aside'])
  })

  it('lists no copy when the file is read, and none that another file of the folder is named like', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 5, swaps: [record(1)] }))
    writeFileSync(join(dir, 'boltz-swaps.json.bak'), 'a backup')
    expect(open(dir).aside()).toEqual([])
  })

  it('lists no copy that a stop left half written', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 5, swaps: [record(1)] }))
    writeFileSync(join(dir, `${SWAP_ASIDE_PREFIX}1799999999999.partial`), '{"version":3')
    expect(open(dir).aside()).toEqual([])
  })
})

describe('the next refund index after a file that is set aside', () => {
  const aside = (text: string): number => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), text)
    const store = open(dir)
    if (store.canSetAside()) store.setAside()
    return store.takeIndex()
  }

  it('jumps well past anything found when the counter cannot be read, in whatever form the records write theirs', () => {
    const index = aside(JSON.stringify({ version: 3, nextIndex: '9', swaps: [{ ...record(1), refundIndex: '8' }] }))
    expect(index).toBeGreaterThanOrEqual(2 ** 20)
    expect(index).toBeLessThan(0x7fffffff)
  })

  it('jumps past a quoted, a hex and an exponent form in a text that is no JSON', () => {
    expect(aside('{"version": 3, "nextIndex": "0x10", "swaps": [{"refundIndex": 1e2}, {"refundIndex": "77"} ')).toBeGreaterThanOrEqual(2 ** 20)
  })

  it('goes past the counter and every index of the records when the counter is a number', () => {
    expect(aside(JSON.stringify({ version: 3, nextIndex: 40, swaps: [{ refundIndex: 60 }] }))).toBe(61)
  })

  it('names an index kept in a member of a record, however deep, so a record of a newer build keeps its key', () => {
    expect(aside(JSON.stringify({ version: 2, nextIndex: 3, swaps: [{ id: 'future', legs: [{ refund: { refundIndex: 90 } }] }] }))).toBe(91)
  })
})

describe('the refund index when a swaps file goes away', () => {
  const quiet = (): void => {}
  const reading = (dir: string) => openSwapStore({ dir, now: () => NOW, log: quiet, readAgainMs: 0 })
  const counterOn = (dir: string): number => (JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8')) as { nextIndex: number }).nextIndex

  it('is on disk the moment the person sets a file aside, so a start before any swap hands out no index the file used', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 3, nextIndex: 41, swaps: [{ ...record(1), refundIndex: 40 }] }))
    expect(open(dir).setAside()).toMatchObject({ ok: true })
    expect(counterOn(dir)).toBe(41)
    expect(open(dir).takeIndex()).toBe(41)
  })

  it('is on disk too when the counter could not be read, jumped past anything the file named', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 3, nextIndex: 'nine', swaps: [{ ...record(1), refundIndex: 8 }] }))
    expect(open(dir).setAside()).toMatchObject({ ok: true })
    expect(counterOn(dir)).toBeGreaterThanOrEqual(2 ** 20)
    expect(open(dir).takeIndex()).toBeGreaterThanOrEqual(2 ** 20)
  })

  it('is read from a file that is moved away by hand while Orivon runs, and is on disk before the next swap', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 3, nextIndex: 41, swaps: [{ ...record(1), refundIndex: 40 }] }))
    const store = reading(dir)
    expect(store.blocked()).toBeDefined()
    rmSync(join(dir, SWAP_FILE))
    expect(store.blocked()).toBeUndefined()
    expect(counterOn(dir)).toBe(41)
    expect(open(dir).takeIndex()).toBe(41)
  })

  it.each([
    ['is too large to read', (path: string): void => { writeFileSync(path, ''); truncateSync(path, 33_554_433) }, (path: string): void => { rmSync(path) }],
    ['cannot be read', (path: string): void => { mkdirSync(path) }, (path: string): void => { rmSync(path, { recursive: true }) }]
  ])('jumps past anything a file that %s may have named once it is gone, and the jump is on disk', (_name, make, remove) => {
    const dir = dirOf()
    const path = join(dir, SWAP_FILE)
    make(path)
    const store = reading(dir)
    expect(store.blocked()).toBeDefined()
    remove(path)
    expect(store.blocked()).toBeUndefined()
    expect(counterOn(dir)).toBeGreaterThanOrEqual(2 ** 20)
    expect(open(dir).takeIndex()).toBeGreaterThanOrEqual(2 ** 20)
    expect(store.takeIndex()).toBeGreaterThanOrEqual(2 ** 20)
  })
})

describe('the refund index when a copy of the swaps file is all that holds the indexes a file used', () => {
  const foreign = (dir: string): void => { writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 3, nextIndex: 41, swaps: [{ ...record(1), refundIndex: 40 }] })) }
  const counterOn = (dir: string): number => (JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8')) as { nextIndex: number }).nextIndex

  it('is not handed out again when the file that holds only the counter is deleted while Orivon is closed', () => {
    const dir = dirOf()
    foreign(dir)
    expect(open(dir).setAside()).toMatchObject({ ok: true })
    rmSync(join(dir, SWAP_FILE))
    expect(open(dir).takeIndex()).toBe(41)
  })

  it('is on disk the moment the store is opened over the copy, so a copy that is deleted afterwards leaves it right', () => {
    const dir = dirOf()
    foreign(dir)
    expect(open(dir).setAside()).toMatchObject({ ok: true })
    rmSync(join(dir, SWAP_FILE))
    open(dir)
    expect(counterOn(dir)).toBe(41)
    for (const copy of copiesOf(dir)) rmSync(join(dir, copy))
    expect(open(dir).takeIndex()).toBe(41)
  })

  it('is not handed out again when the person puts the copy back under the name of the file, as the words say, after the file that was there was kept under a name of its own', () => {
    const dir = dirOf()
    foreign(dir)
    const first = open(dir)
    const set = first.setAside()
    expect([first.takeIndex(), first.takeIndex(), first.takeIndex()]).toEqual([41, 42, 43])
    renameSync(join(dir, SWAP_FILE), join(dir, `${SWAP_ASIDE_PREFIX}mine`))
    if (set.ok) renameSync(join(dir, set.copy), join(dir, SWAP_FILE))
    const restored = open(dir)
    expect(restored.canSetAside()).toBe(true)
    expect(restored.aside()).toContain(`${SWAP_ASIDE_PREFIX}mine`)
    expect(restored.setAside()).toMatchObject({ ok: true })
    expect(restored.takeIndex()).toBe(44)
  })

  it('goes past the counter of a copy that is no JSON, as it does for a file that is no JSON', () => {
    const dir = dirOf()
    writeFileSync(join(dir, `${SWAP_ASIDE_PREFIX}0`), '{"nextIndex": "9", "swaps": [{"refundIndex": 5')
    expect(open(dir).takeIndex()).toBeGreaterThanOrEqual(2 ** 20)
  })

  it.each([
    ['is past what is read', (path: string): void => { writeFileSync(path, ''); truncateSync(path, 33_554_433) }],
    ['is a half-written copy', (path: string): void => { writeFileSync(`${path}.partial`, '{"nextIndex": 900, "swaps": []}') }]
  ])('is not held up by a copy that %s', (_name, make) => {
    const dir = dirOf()
    make(join(dir, `${SWAP_ASIDE_PREFIX}0`))
    expect(open(dir).takeIndex()).toBe(0)
  })

  describe('a copy that cannot be read when the store opens', () => {
    const copyPath = (dir: string): string => join(dir, `${SWAP_ASIDE_PREFIX}0`)

    it('is read again before an index is handed out, and the counter goes past what it names once it can be read', () => {
      const dir = dirOf()
      mkdirSync(copyPath(dir))
      const store = open(dir)
      rmSync(copyPath(dir), { recursive: true })
      writeFileSync(copyPath(dir), JSON.stringify({ version: 2, nextIndex: 900, swaps: [] }))
      expect(store.takeIndex()).toBe(900)
      expect(store.takeIndex()).toBe(901)
    })

    it('counts as a file never seen while it still cannot be read: the counter jumps past anything it may name, once, and the jump is on disk', () => {
      const dir = dirOf()
      mkdirSync(copyPath(dir))
      const store = open(dir)
      const first = store.takeIndex()
      expect(first).toBeGreaterThanOrEqual(2 ** 20)
      expect(store.takeIndex()).toBe(first + 1)
      expect(open(dir).takeIndex()).toBeGreaterThanOrEqual(first + 2)
    })

    it('still counts as a file never seen when it is gone by the time an index is handed out', () => {
      const dir = dirOf()
      mkdirSync(copyPath(dir))
      const store = open(dir)
      rmSync(copyPath(dir), { recursive: true })
      expect(store.takeIndex()).toBeGreaterThanOrEqual(2 ** 20)
    })

    it('is told to a report once a start, in fixed words that name no path, and a copy that reads tells nothing', () => {
      const dir = dirOf()
      mkdirSync(copyPath(dir))
      const notes: SwapStoreProblem[] = []
      const store = open(dir, notes)
      store.takeIndex()
      store.takeIndex()
      const told = notes.filter((note) => note.code === 'swaps-copy-unreadable')
      expect(told).toHaveLength(1)
      expect(told[0]?.summary).not.toContain(dir)
      expect(told[0]?.summary).toContain('could not be read')
      open(dir, notes)
      expect(notes.filter((note) => note.code === 'swaps-copy-unreadable')).toHaveLength(2)
      rmSync(copyPath(dir), { recursive: true })
      writeFileSync(copyPath(dir), JSON.stringify({ version: 2, nextIndex: 5, swaps: [] }))
      open(dir, notes)
      expect(notes.filter((note) => note.code === 'swaps-copy-unreadable')).toHaveLength(2)
    })

    it('costs the jump once while it stays unreadable, not at every start, and again for a copy that is not the one the counter went past', () => {
      const dir = dirOf()
      mkdirSync(copyPath(dir))
      const first = open(dir).takeIndex()
      expect(first).toBeGreaterThanOrEqual(2 ** 20)
      expect(open(dir).takeIndex()).toBe(first + 1)
      expect(open(dir).takeIndex()).toBe(first + 2)
      mkdirSync(join(dir, `${SWAP_ASIDE_PREFIX}1`))
      expect(open(dir).takeIndex()).toBeGreaterThanOrEqual(first + 2 ** 20)
    })

    it('jumps again when what says it already did cannot be read', () => {
      const dir = dirOf()
      mkdirSync(copyPath(dir))
      const first = open(dir).takeIndex()
      writeFileSync(join(dir, SWAP_SKIPPED_FILE), 'not json')
      expect(open(dir).takeIndex()).toBeGreaterThanOrEqual(first + 2 ** 20)
    })

    it('does not move the counter when it reads, at a start after the copy was mended', () => {
      const dir = dirOf()
      mkdirSync(copyPath(dir))
      open(dir)
      rmSync(copyPath(dir), { recursive: true })
      writeFileSync(copyPath(dir), JSON.stringify({ version: 2, nextIndex: 5, swaps: [] }))
      expect(open(dir).takeIndex()).toBe(5)
    })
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
