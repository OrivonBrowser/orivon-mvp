import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { rawMembers, rawRows } from '../../integrations/unread-rows.js'
import { MAX_FILE_BYTES, MAX_SWAPS, openSwapStore, SWAP_ASIDE_PREFIX, SWAP_FILE } from '../swap-store.js'
import type { SwapStoreProblem } from '../swap-store.js'
import { BIP84, ownAddress } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { record } from './swap-records.js'

const NOW = 1_800_000_000_000
const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-boltz-kept-'))
const fresh = { refundAddress: ownAddress(BIP84(7), 'p2wpkh'), refundAddressPath: BIP84(7) }

function open (dir: string | undefined, notes: SwapStoreProblem[] = []): ReturnType<typeof openSwapStore> {
  return openSwapStore({ ...(dir === undefined ? {} : { dir }), now: () => NOW, log: () => {}, noteProblem: (problem) => { notes.push(problem) } })
}

/** A record a newer build wrote that this one does not read, spelled so that writing it again from what was parsed would change its bytes. */
const future = (n: number): string => `{ "id": "future${String(n).padStart(3, '0')}",  "refundIndex": ${String(1000 + n)}, "fee": 1.50, "legs": [ {"k":  "v"} ] }`

const swapsOf = (dir: string): string[] => rawRows(readFileSync(join(dir, SWAP_FILE), 'utf8'), 'swaps') ?? []

describe('the swaps a build cannot read', () => {
  it('keeps twelve records it cannot read byte for byte, and the unknown key of the file, when the one it can read is refunded and saved', () => {
    const dir = dirOf()
    const unread = Array.from({ length: 12 }, (_, n) => future(n))
    const items = [...unread.slice(0, 6), JSON.stringify(record(1)), ...unread.slice(6)]
    writeFileSync(join(dir, SWAP_FILE), `{ "version": 2, "nextIndex": 3, "swaps": [${items.join(',\n  ')}], "newer": { "note": [1, 2.0] } }`)
    const store = open(dir)
    store.update(record(1).id, fresh)
    store.settle(record(1).id)
    const after = swapsOf(dir)
    expect(after.filter((_, at) => at !== 6)).toEqual(unread)
    expect(JSON.parse(after[6] as string)).toEqual({ ...record(1), ...fresh, settledAt: NOW })
    expect(rawMembers(readFileSync(join(dir, SWAP_FILE), 'utf8'))?.find((member) => member.key === 'newer')?.member).toBe('"newer":{ "note": [1, 2.0] }')
    expect(store.kept()).toBe(12)
    expect(open(dir).kept()).toBe(12)
  })

  it('keeps every one of any number, and a kept record does not count against the room for swaps', async () => {
    const dir = dirOf()
    const many = Array.from({ length: MAX_SWAPS + 40 }, (_, n) => future(n))
    writeFileSync(join(dir, SWAP_FILE), `{"version":2,"nextIndex":0,"swaps":[${many.join(',')}]}`)
    const store = open(dir)
    await store.save(record(1))
    expect(store.kept()).toBe(MAX_SWAPS + 40)
    expect(swapsOf(dir).filter((text) => text.includes('future'))).toEqual(many)
    expect(open(dir).find(record(1).address)?.id).toBe('swap0001')
  })

  it('never finds a record it cannot read by an address it names, nor one that repeats an id or an address, so no refund is made from it', () => {
    const dir = dirOf()
    const odd = JSON.stringify({ ...record(2), refundPublicKey: 'a key of a newer kind' })
    const sameId = JSON.stringify(record(1, { address: 'bc1pelsewhereqqqqqqqqqq' }))
    const sameAddress = JSON.stringify(record(3, { address: record(1).address }))
    writeFileSync(join(dir, SWAP_FILE), `{"version":2,"nextIndex":9,"swaps":[${[JSON.stringify(record(1)), odd, sameId, sameAddress].join(',')}]}`)
    const store = open(dir)
    expect(store.find(record(1).address)?.id).toBe('swap0001')
    expect(store.find(record(2).address)).toBeUndefined()
    expect(store.find('bc1pelsewhereqqqqqqqqqq')).toBeUndefined()
    expect(store.kept()).toBe(3)
  })

  it('keeps the keys of a record it reads that it does not know through a refund address, a settlement and a restart', async () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), `{"version":2,"nextIndex":9,"swaps":[${JSON.stringify(record(1)).slice(0, -1)}, "tag": { "a": 2.0 }, "later": [ 1 ]}]}`)
    const store = open(dir)
    store.update(record(1).id, fresh)
    store.settle(record(1).id)
    await store.save(record(2))
    const [first] = swapsOf(dir)
    expect(first).toContain('"tag":{ "a": 2.0 }')
    expect(JSON.parse(first as string)).toMatchObject({ id: 'swap0001', tag: { a: 2 }, later: [1], settledAt: NOW, ...fresh })
    expect(open(dir).find(record(1).address)).toMatchObject({ id: 'swap0001', settledAt: NOW })
  })

  it('does not give out a refund index a record it cannot read names, nor the counter the file holds', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), `{"version":2,"nextIndex":3,"swaps":[${future(5)}, ${JSON.stringify(record(1))}]}`)
    expect(open(dir).takeIndex()).toBe(1006)
    expect(JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8')).nextIndex).toBe(1007)
  })

  it('keeps a record the earlier version kept as text, where the list holds it, and writes no list of them again', async () => {
    const dir = dirOf()
    const text = JSON.stringify({ id: 'older', refundIndex: 40, shape: 'cut' })
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: 3, swaps: [record(1)], unreadable: [text, '{"cut":"in the mid'] }))
    const store = open(dir)
    expect(store.kept()).toBe(2)
    await store.save(record(2))
    const written = readFileSync(join(dir, SWAP_FILE), 'utf8')
    expect(JSON.parse(written)).not.toHaveProperty('unreadable')
    expect(swapsOf(dir).slice(1, 3)).toEqual([text, JSON.stringify('{"cut":"in the mid')])
    expect(open(dir).kept()).toBe(2)
    expect(open(dir).takeIndex()).toBe(41)
  })

  it('refuses a swap whose id a kept record names, rather than writing a second beside it', async () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), `{"version":2,"nextIndex":3,"swaps":[{"id":"swap0007","other":"shape"}]}`)
    const store = open(dir)
    await expect(store.save(record(7))).rejects.toThrow('kept as the file has it')
    await store.save(record(8))
    expect(swapsOf(dir)).toHaveLength(2)
  })

  it('takes a repeat of a swap with the swap when the room needed drops it, so a restart does not bring it back', async () => {
    const dir = dirOf()
    const swaps = Array.from({ length: MAX_SWAPS }, (_, n) => n === 0 ? record(n, { settledAt: 5 } as never) : record(n))
    const repeat = record(0, { address: 'bc1prepeatsqqqqqqqqqqqq' })
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 2, nextIndex: MAX_SWAPS, swaps: [...swaps, repeat] }))
    const store = open(dir)
    expect(store.kept()).toBe(1)
    await store.save(record(MAX_SWAPS))
    expect(store.find(record(0).address)).toBeUndefined()
    const again = open(dir)
    expect(again.kept()).toBe(0)
    expect(again.find('bc1prepeatsqqqqqqqqqqqq')).toBeUndefined()
    expect(again.find(record(MAX_SWAPS).address)?.id).toBe(record(MAX_SWAPS).id)
  }, 30_000)

  it('refuses a write that would pass the size the file is read at, says so, and drops nothing', async () => {
    const dir = dirOf()
    const head = '{"version":2,"nextIndex":9,"swaps":[{"id":"future","pad":"'
    const tail = '"}]}'
    const text = `${head}${'x'.repeat(MAX_FILE_BYTES - 1 - head.length - tail.length)}${tail}`
    writeFileSync(join(dir, SWAP_FILE), text)
    const notes: SwapStoreProblem[] = []
    const store = open(dir, notes)
    notes.length = 0
    await expect(store.save(record(1))).rejects.toThrow('full')
    expect(() => store.takeIndex()).toThrow('full')
    expect(notes.map((note) => note.code)).toEqual(['swaps-file-full', 'swaps-file-full'])
    expect(readFileSync(join(dir, SWAP_FILE), 'utf8')).toBe(text)
    expect(open(dir).kept()).toBe(1)
  })

  it('tells a report how many records it keeps, in fixed words that name no path, and a file with none tells nothing', async () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), `{"version":2,"nextIndex":3,"swaps":[${future(1)},${future(2)},${JSON.stringify(record(1))}]}`)
    const notes: SwapStoreProblem[] = []
    open(dir, notes)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ code: 'kept-records' })
    expect(notes[0]?.summary).toContain('2 records')
    expect(notes[0]?.summary).not.toContain(dir)
    const quiet: SwapStoreProblem[] = []
    await open(dirOf(), quiet).save(record(1))
    expect(quiet).toEqual([])
  })
})

describe('a file of swaps that cannot be read as a whole', () => {
  it('is set aside under a name that is free, so an earlier copy is never written over', () => {
    const dir = dirOf()
    writeFileSync(join(dir, `${SWAP_ASIDE_PREFIX}${String(NOW)}`), 'the first copy')
    writeFileSync(join(dir, SWAP_FILE), '{"version":9')
    open(dir)
    const copies = readdirSync(dir).filter((name) => name.startsWith(SWAP_ASIDE_PREFIX)).sort()
    expect(copies).toHaveLength(2)
    expect(readFileSync(join(dir, copies[0] as string), 'utf8')).toBe('the first copy')
    expect(readFileSync(join(dir, copies[1] as string), 'utf8')).toBe('{"version":9')
  })

  it('does not hand a refund key out that a record of the set aside file named, kept records included', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 7, nextIndex: 2, swaps: [{ refundIndex: 60 }] }))
    expect(open(dir).takeIndex()).toBeGreaterThanOrEqual(61)
  })
})
