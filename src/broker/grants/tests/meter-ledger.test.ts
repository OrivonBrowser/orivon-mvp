import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MeterLedger, localDay } from '../meter-ledger.js'
import { nodeMeterStorage } from '../node-meter-storage.js'
import { originHash } from '../origin-hash.js'
import { parseMeterRows } from '../meter-storage.js'
import type { MeterRow, MeterStorage } from '../meter-storage.js'
import { integrationPrincipal } from '../../policy/principal.js'

const SITE = 'https://bisq.eth'
const INTEGRATION = integrationPrincipal(SITE, 'assistant') ?? ''
const CODE = 'TOKENS_0_1@tokens.eth'
/** A moment of local time, so the day a test lives in is the same in every time zone. */
const at = (day: number, hour: number, minute = 0, second = 0): number => new Date(2026, 10, day, hour, minute, second).getTime()

function memoryStorage (): MeterStorage & { readonly files: Map<string, readonly MeterRow[]> } {
  const files = new Map<string, readonly MeterRow[]>()
  return {
    files,
    read: (principal) => files.get(principal),
    write: (principal, rows) => { files.set(principal, rows) },
    delete: (principal) => { files.delete(principal) },
    listPrincipals: () => [...files.keys()]
  }
}

function clocked (start: number, storage?: MeterStorage): { ledger: MeterLedger, set: (to: number) => void } {
  let now = start
  return { ledger: new MeterLedger({ ...(storage === undefined ? {} : { storage }), now: () => now }), set: (to) => { now = to } }
}

describe('the count of a day', () => {
  it('adds what each call used, for one principal, code and group', () => {
    const { ledger } = clocked(at(6, 10))
    expect(ledger.used(SITE, CODE, 'spend')).toBe(0)
    ledger.add(SITE, CODE, 'spend', 100)
    ledger.add(SITE, CODE, 'spend', 250)
    ledger.add(SITE, CODE, 'other', 7)
    ledger.add(INTEGRATION, CODE, 'spend', 9)
    expect(ledger.used(SITE, CODE, 'spend')).toBe(350)
    expect(ledger.used(SITE, CODE, 'other')).toBe(7)
    expect(ledger.used(INTEGRATION, CODE, 'spend')).toBe(9)
    expect(ledger.used('https://other.eth', CODE, 'spend')).toBe(0)
  })

  it('ignores an amount that is not a whole number of at least zero, and never goes past what a number holds', () => {
    const { ledger } = clocked(at(6, 10))
    for (const amount of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) ledger.add(SITE, CODE, 'spend', amount)
    expect(ledger.used(SITE, CODE, 'spend')).toBe(0)
    ledger.add(SITE, CODE, 'spend', Number.MAX_SAFE_INTEGER)
    ledger.add(SITE, CODE, 'spend', 5)
    expect(ledger.used(SITE, CODE, 'spend')).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('starts again at local midnight, and not a minute before', () => {
    const { ledger, set } = clocked(at(6, 23, 59, 30))
    ledger.add(SITE, CODE, 'spend', 900)
    set(at(6, 23, 59, 59))
    expect(ledger.used(SITE, CODE, 'spend')).toBe(900)
    set(at(7, 0, 0, 1))
    expect(ledger.used(SITE, CODE, 'spend')).toBe(0)
    ledger.add(SITE, CODE, 'spend', 40)
    expect(ledger.used(SITE, CODE, 'spend')).toBe(40)
  })

  it('names a day by the local date', () => {
    expect(localDay(at(6, 23, 59, 59))).toBe('2026-11-06')
    expect(localDay(at(7, 0, 0, 0))).toBe('2026-11-07')
  })

  it('counts the calls refused today and forgets them at midnight', () => {
    const { ledger, set } = clocked(at(6, 10))
    ledger.refuse(SITE, CODE, 'spend')
    ledger.refuse(SITE, CODE, 'spend')
    expect(ledger.refused(SITE, CODE, 'spend')).toBe(2)
    set(at(7, 9))
    expect(ledger.refused(SITE, CODE, 'spend')).toBe(0)
  })
})

describe('the count across a restart', () => {
  it('is read back from the storage the same day, and not the next', () => {
    const storage = memoryStorage()
    clocked(at(6, 10), storage).ledger.add(SITE, CODE, 'spend', 1234)
    expect(clocked(at(6, 22), storage).ledger.used(SITE, CODE, 'spend')).toBe(1234)
    expect(clocked(at(7, 0, 0, 5), storage).ledger.used(SITE, CODE, 'spend')).toBe(0)
  })

  it('keeps counting on what was stored', () => {
    const storage = memoryStorage()
    clocked(at(6, 10), storage).ledger.add(SITE, CODE, 'spend', 1000)
    const later = clocked(at(6, 11), storage)
    later.ledger.add(SITE, CODE, 'spend', 500)
    expect(storage.files.get(SITE)).toEqual([{ code: CODE, group: 'spend', day: '2026-11-06', used: 1500 }])
    expect(clocked(at(6, 12), storage).ledger.used(SITE, CODE, 'spend')).toBe(1500)
  })

  it('does not write a site that is never stored (a local address), and counts it in memory all the same', () => {
    const storage = memoryStorage()
    const { ledger } = clocked(at(6, 10), storage)
    ledger.add('http://127.0.0.1:41000', CODE, 'spend', 80)
    expect(ledger.used('http://127.0.0.1:41000', CODE, 'spend')).toBe(80)
    expect(storage.files.size).toBe(0)
  })

  it('does not stop counting when the disk refuses a write', () => {
    const storage: MeterStorage = { ...memoryStorage(), write: () => { throw new Error('disk full') } }
    const { ledger } = clocked(at(6, 10), storage)
    expect(() => { ledger.add(SITE, CODE, 'spend', 30) }).not.toThrow()
    expect(ledger.used(SITE, CODE, 'spend')).toBe(30)
  })

  it('forgets a principal in memory and on disk', () => {
    const storage = memoryStorage()
    const { ledger } = clocked(at(6, 10), storage)
    ledger.add(SITE, CODE, 'spend', 80)
    ledger.add(INTEGRATION, CODE, 'spend', 20)
    ledger.forget(SITE)
    expect(ledger.used(SITE, CODE, 'spend')).toBe(0)
    expect(storage.files.has(SITE)).toBe(false)
    expect(ledger.used(INTEGRATION, CODE, 'spend')).toBe(20)
  })
})

describe('what a report may read', () => {
  it('lists today\'s rows for every principal, those only stored too, and none of an earlier day', () => {
    const storage = memoryStorage()
    clocked(at(5, 10), storage).ledger.add('https://old.eth', CODE, 'spend', 5)
    clocked(at(6, 9), storage).ledger.add(SITE, CODE, 'spend', 70)
    const { ledger } = clocked(at(6, 10), storage)
    ledger.add(INTEGRATION, CODE, 'spend', 20)
    ledger.refuse(INTEGRATION, CODE, 'spend')
    const rows = ledger.today().map(({ principal, code, group, used, refused }) => ({ principal, code, group, used, refused }))
    expect(rows).toEqual(expect.arrayContaining([
      { principal: SITE, code: CODE, group: 'spend', used: 70, refused: 0 },
      { principal: INTEGRATION, code: CODE, group: 'spend', used: 20, refused: 1 }
    ]))
    expect(rows).toHaveLength(2)
  })
})

describe('parseMeterRows', () => {
  it('keeps the rows that are well formed, the first of each code and group', () => {
    const good = { code: CODE, group: 'spend', day: '2026-11-06', used: 3 }
    const rows = parseMeterRows([good, { ...good, used: 9 }, { ...good, group: 'Bad Group' }, { ...good, day: 'today' }, { ...good, used: -1 }, { ...good, used: 1.5 }, { ...good, code: 'nope' }, 'text', null])
    expect(rows).toEqual([good])
    expect(parseMeterRows({})).toBeUndefined()
  })
})

describe('nodeMeterStorage', () => {
  const root = (): string => mkdtempSync(join(tmpdir(), 'orivon-meter-'))
  const file = (userData: string, principal: string): string => join(userData, 'grants', originHash(principal), 'meter.json')

  it('round-trips through userData/grants/<hash>/meter.json, version 1, and lists who has one', () => {
    const userData = root()
    const storage = nodeMeterStorage(userData)
    const rows = [{ code: CODE, group: 'spend', day: '2026-11-06', used: 12 }]
    expect(storage.read(SITE)).toBeUndefined()
    storage.write(SITE, rows)
    storage.write(INTEGRATION, rows)
    expect(storage.read(SITE)).toEqual(rows)
    expect(JSON.parse(readFileSync(file(userData, SITE), 'utf8'))).toMatchObject({ version: 1, principal: SITE })
    expect([...storage.listPrincipals()].sort()).toEqual([INTEGRATION, SITE].sort())
    storage.delete(SITE)
    storage.delete(SITE)
    expect(storage.read(SITE)).toBeUndefined()
  })

  it('serves a ledger across a restart on a real folder', () => {
    const userData = root()
    clocked(at(6, 10), nodeMeterStorage(userData)).ledger.add(SITE, CODE, 'spend', 4242)
    expect(clocked(at(6, 18), nodeMeterStorage(userData)).ledger.used(SITE, CODE, 'spend')).toBe(4242)
  })

  it('reads nothing from a file that is not its own: another principal\'s, another version, or no JSON', () => {
    const userData = root()
    const storage = nodeMeterStorage(userData)
    storage.write(SITE, [{ code: CODE, group: 'spend', day: '2026-11-06', used: 1 }])
    expect(storage.read('https://other.eth')).toBeUndefined()
    expect(storage.read('internal:browser')).toBeUndefined()
    expect(() => { storage.write('internal:browser', []) }).toThrow()
  })
})
