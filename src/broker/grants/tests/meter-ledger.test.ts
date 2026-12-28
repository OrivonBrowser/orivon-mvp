import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MeterLedger, localDay } from '../meter-ledger.js'
import { meterStorageFor, nodeMeterStorage } from '../node-meter-storage.js'
import { originHash } from '../origin-hash.js'
import { MAX_METER_ROWS_PER_PRINCIPAL, MAX_ROOT_ROWS_PER_PRINCIPAL, parseMeterRows } from '../meter-storage.js'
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

const ROOT_A = 'https://a.eth'
const ROOT_B = 'https://b.eth'

describe('what a root spent through a holder', () => {
  it('counts a call under the holder\'s total and under its root, and the root\'s count is its own', () => {
    const { ledger } = clocked(at(6, 10))
    ledger.add(INTEGRATION, CODE, 'spend', 100, ROOT_A)
    ledger.add(INTEGRATION, CODE, 'spend', 30, ROOT_B)
    ledger.add(INTEGRATION, CODE, 'spend', 5)
    expect(ledger.used(INTEGRATION, CODE, 'spend'), 'the total holds every call').toBe(135)
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_A)).toBe(100)
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_B)).toBe(30)
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'spend', 'https://c.eth')).toBe(0)
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'other', ROOT_A), 'another group is another count').toBe(0)
    expect(ledger.usedForRoot(SITE, CODE, 'spend', ROOT_A), 'another holder is another count').toBe(0)
  })

  it('starts again at local midnight, with the total', () => {
    const { ledger, set } = clocked(at(6, 10))
    ledger.add(INTEGRATION, CODE, 'spend', 100, ROOT_A)
    set(at(7, 0, 0, 1))
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_A)).toBe(0)
    ledger.add(INTEGRATION, CODE, 'spend', 7, ROOT_A)
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_A)).toBe(7)
    expect(ledger.used(INTEGRATION, CODE, 'spend')).toBe(7)
  })

  it('is never in what the report and the integration\'s page read', () => {
    const { ledger } = clocked(at(6, 10))
    ledger.add(INTEGRATION, CODE, 'spend', 100, ROOT_A)
    ledger.refuse(INTEGRATION, CODE, 'spend')
    expect(ledger.today()).toEqual([{ principal: INTEGRATION, code: CODE, group: 'spend', used: 100, refused: 1 }])
  })

  it('is written in the holder\'s file under the hash of the root, never the root itself, after the totals', () => {
    const storage = memoryStorage()
    const { ledger } = clocked(at(6, 10), storage)
    ledger.add(INTEGRATION, CODE, 'spend', 100, ROOT_A)
    ledger.add(INTEGRATION, CODE, 'other', 4)
    const day = '2026-11-06'
    expect(storage.files.get(INTEGRATION)).toEqual([
      { code: CODE, group: 'spend', day, used: 100 },
      { code: CODE, group: 'other', day, used: 4 },
      { code: CODE, group: 'spend', day, used: 100, root: originHash(ROOT_A) }
    ])
    expect(JSON.stringify([...storage.files.values()])).not.toContain('a.eth')
  })

  it('survives a restart on a real folder, and the total with it', () => {
    const userData = mkdtempSync(join(tmpdir(), 'orivon-meter-'))
    clocked(at(6, 10), nodeMeterStorage(userData)).ledger.add(INTEGRATION, CODE, 'spend', 80, ROOT_A)
    const later = clocked(at(6, 18), nodeMeterStorage(userData)).ledger
    expect(later.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_A)).toBe(80)
    expect(later.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_B)).toBe(0)
    expect(later.used(INTEGRATION, CODE, 'spend')).toBe(80)
    later.add(INTEGRATION, CODE, 'spend', 20, ROOT_A)
    expect(clocked(at(6, 19), nodeMeterStorage(userData)).ledger.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_A)).toBe(100)
    expect(clocked(at(7, 0, 0, 5), nodeMeterStorage(userData)).ledger.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_A), 'and not the next day').toBe(0)
  })

  it('goes with the holder when the holder is forgotten, in memory and on disk', () => {
    const userData = mkdtempSync(join(tmpdir(), 'orivon-meter-'))
    const { ledger } = clocked(at(6, 10), nodeMeterStorage(userData))
    ledger.add(INTEGRATION, CODE, 'spend', 80, ROOT_A)
    ledger.add(SITE, CODE, 'spend', 3)
    ledger.forget(INTEGRATION)
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_A)).toBe(0)
    expect(ledger.used(INTEGRATION, CODE, 'spend')).toBe(0)
    expect(existsSync(join(userData, 'grants', originHash(INTEGRATION), 'meter.json'))).toBe(false)
    const again = clocked(at(6, 11), nodeMeterStorage(userData)).ledger
    expect(again.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_A), 'it does not come back after a restart').toBe(0)
    expect(again.used(SITE, CODE, 'spend')).toBe(3)
  })

  it('writes nothing to disk in a private session, and counts in memory', () => {
    const userData = mkdtempSync(join(tmpdir(), 'orivon-meter-'))
    const { ledger } = clocked(at(6, 10), meterStorageFor(userData, true))
    ledger.add(INTEGRATION, CODE, 'spend', 80, ROOT_A)
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'spend', ROOT_A)).toBe(80)
    expect(existsSync(join(userData, 'grants'))).toBe(false)
  })

  it('does not write a holder that is never stored (a local address), and counts it in memory all the same', () => {
    const local = integrationPrincipal('http://127.0.0.1:41000', 'assistant') ?? ''
    const storage = memoryStorage()
    const { ledger } = clocked(at(6, 10), storage)
    ledger.add(local, CODE, 'spend', 80, ROOT_A)
    expect(ledger.usedForRoot(local, CODE, 'spend', ROOT_A)).toBe(80)
    expect(storage.files.size).toBe(0)
  })

  it('is kept to a number of roots of its own, the newest, and never at the cost of the totals', () => {
    const storage = memoryStorage()
    const { ledger } = clocked(at(6, 10), storage)
    ledger.add(INTEGRATION, CODE, 'spend', 1)
    for (let index = 0; index < MAX_ROOT_ROWS_PER_PRINCIPAL + 5; index += 1) ledger.add(INTEGRATION, CODE, 'spend', 1, `https://site${String(index)}.eth`)
    const rows = storage.files.get(INTEGRATION) ?? []
    expect(rows.filter((row) => row.root === undefined), 'the total is still written').toEqual([{ code: CODE, group: 'spend', day: '2026-11-06', used: MAX_ROOT_ROWS_PER_PRINCIPAL + 6 }])
    expect(rows.filter((row) => row.root !== undefined)).toHaveLength(MAX_ROOT_ROWS_PER_PRINCIPAL)
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'spend', 'https://site0.eth'), 'the oldest roots went first').toBe(0)
    expect(ledger.usedForRoot(INTEGRATION, CODE, 'spend', `https://site${String(MAX_ROOT_ROWS_PER_PRINCIPAL + 4)}.eth`)).toBe(1)
  })
})

describe('parseMeterRows', () => {
  it('keeps a row of a root only with the hash of one, apart from the holder\'s own row of the same group', () => {
    const total = { code: CODE, group: 'spend', day: '2026-11-06', used: 3 }
    const rooted = { ...total, used: 2, root: originHash(ROOT_A) }
    expect(parseMeterRows([total, rooted, { ...rooted, used: 9 }, { ...rooted, root: originHash(ROOT_B) }])).toEqual([total, rooted, { ...rooted, root: originHash(ROOT_B) }])
    for (const root of ['https://a.eth', originHash(ROOT_A).toUpperCase(), originHash(ROOT_A).slice(1), '', 5, null]) {
      expect(parseMeterRows([total, { ...rooted, group: 'other', root }]), String(root)).toEqual([total])
    }
  })

  it('keeps the newest roots past their cap and the first totals past theirs, each apart from the other', () => {
    const rows: MeterRow[] = []
    for (let index = 0; index < MAX_METER_ROWS_PER_PRINCIPAL + 3; index += 1) rows.push({ code: CODE, group: `group-${String(index)}`, day: '2026-11-06', used: index })
    for (let index = 0; index < MAX_ROOT_ROWS_PER_PRINCIPAL + 3; index += 1) rows.push({ code: CODE, group: 'spend', day: '2026-11-06', used: index, root: originHash(`https://site${String(index)}.eth`) })
    const read = parseMeterRows(rows) ?? []
    expect(read.filter((row) => row.root === undefined)).toEqual(rows.slice(0, MAX_METER_ROWS_PER_PRINCIPAL))
    expect(read.filter((row) => row.root !== undefined)).toEqual(rows.slice(-MAX_ROOT_ROWS_PER_PRINCIPAL))
  })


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

describe('what the roots spent today, for the browser\'s own report', () => {
  it('lists each root\'s count of today under the holder, by the hash of the root and never the root, and the totals are not among them', () => {
    const { ledger, set } = clocked(at(6, 10))
    ledger.add(INTEGRATION, CODE, 'spend', 100, ROOT_A)
    ledger.add(INTEGRATION, CODE, 'spend', 30, ROOT_B)
    ledger.add(INTEGRATION, CODE, 'spend', 5)
    const roots = ledger.rootsToday()
    expect(roots).toHaveLength(2)
    expect(roots).toContainEqual({ principal: INTEGRATION, code: CODE, group: 'spend', root: originHash(ROOT_A), used: 100 })
    expect(roots).toContainEqual({ principal: INTEGRATION, code: CODE, group: 'spend', root: originHash(ROOT_B), used: 30 })
    expect(JSON.stringify(roots.map(({ root }) => root))).not.toMatch(/a\.eth|b\.eth/)
    set(at(7, 0, 0, 1))
    expect(ledger.rootsToday(), 'an earlier day is not today').toEqual([])
  })

  it('finds the counts of a holder that is only on disk', () => {
    const storage = memoryStorage()
    const first = clocked(at(6, 10), storage)
    first.ledger.add(INTEGRATION, CODE, 'spend', 100, ROOT_A)
    const second = clocked(at(6, 11), storage)
    expect(second.ledger.rootsToday()).toEqual([{ principal: INTEGRATION, code: CODE, group: 'spend', root: originHash(ROOT_A), used: 100 }])
  })
})
