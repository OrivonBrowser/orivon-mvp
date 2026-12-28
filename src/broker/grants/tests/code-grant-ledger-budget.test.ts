import { describe, expect, it } from 'vitest'
import { CodeGrantLedger } from '../code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, NO_DAILY_LIMIT, largerBudget, parsePersistedCodeGrants, reachedBudget } from '../code-grant-storage.js'
import type { CodeGrantStorage, PersistedCodeGrant } from '../code-grant-storage.js'
import { integrationPrincipal } from '../../policy/principal.js'

const SITE = 'https://bisq.eth'
const INTEGRATION = integrationPrincipal(SITE, 'assistant') ?? ''
const CODE = 'TOKENS_0_1@tokens.eth'

function memoryStorage (): CodeGrantStorage & { readonly files: Map<string, readonly PersistedCodeGrant[]> } {
  const files = new Map<string, readonly PersistedCodeGrant[]>()
  return {
    files,
    read: (principal) => files.get(principal),
    write: (principal, grants) => { files.set(principal, grants) },
    delete: (principal) => { files.delete(principal) },
    listPrincipals: () => [...files.keys()]
  }
}

const ledgerWith = (storage?: CodeGrantStorage): CodeGrantLedger => new CodeGrantLedger({ ...(storage === undefined ? {} : { storage }), now: () => 1000 })

describe('the daily budget of a grant', () => {
  it('is kept on the rows of the groups it was given for, and on no other', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, CODE, ['spend', 'read'], { duration: 'remembered', budgets: { spend: 50_000 } })
    const rows = Object.fromEntries(ledger.granted(SITE).map((row) => [row.group, row.dailyBudget]))
    expect(rows).toEqual({ spend: 50_000, read: undefined })
  })

  it('is held by an integration as by a site', () => {
    const ledger = ledgerWith()
    ledger.grant(INTEGRATION, CODE, ['spend'], { duration: 'remembered', askedAtInstall: true, budgets: { spend: DEFAULT_DAILY_BUDGET } })
    expect(ledger.granted(INTEGRATION)[0]?.dailyBudget).toBe(DEFAULT_DAILY_BUDGET)
  })

  it('stays when the group is granted again without one, and is replaced when it is granted again with one', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, CODE, ['spend'], { duration: 'this-time', budgets: { spend: 1000 } })
    ledger.grant(SITE, CODE, ['spend'], { duration: 'remembered' })
    expect(ledger.granted(SITE)[0]).toMatchObject({ duration: 'remembered', dailyBudget: 1000 })
    ledger.grant(SITE, CODE, ['spend'], { duration: 'remembered', budgets: { spend: 2000 } })
    expect(ledger.granted(SITE)[0]?.dailyBudget).toBe(2000)
  })

  it('is refused when it is no whole number from 1 to the most a budget may be', () => {
    const ledger = ledgerWith()
    for (const budget of [0, -5, 1.5, Number.NaN, MAX_DAILY_BUDGET + 1]) {
      expect(() => { ledger.grant(SITE, CODE, ['spend'], { duration: 'remembered', budgets: { spend: budget } }) }, String(budget)).toThrow(expect.objectContaining({ code: 'invalid' }))
    }
    expect(ledger.granted(SITE)).toEqual([])
  })

  it('is set on a row that is held, told to the listeners and kept; a row that is not held is left alone', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(SITE, CODE, ['spend'], { duration: 'remembered', budgets: { spend: 1000 } })
    const told: string[] = []
    ledger.onChange((principal) => { told.push(principal) })
    expect(ledger.setDailyBudget(SITE, CODE, 'spend', 7777)).toBe(true)
    expect(ledger.granted(SITE)[0]?.dailyBudget).toBe(7777)
    expect(storage.files.get(SITE)?.[0]?.dailyBudget).toBe(7777)
    expect(told).toEqual([SITE])
    expect(ledger.setDailyBudget(SITE, CODE, 'other', 5)).toBe(false)
    expect(() => ledger.setDailyBudget(SITE, CODE, 'spend', 0)).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(ledger.granted(SITE)[0]?.dailyBudget).toBe(7777)
  })
})

describe('a stored budget', () => {
  it('survives a restart', () => {
    const storage = memoryStorage()
    ledgerWith(storage).grant(SITE, CODE, ['spend'], { duration: 'remembered', budgets: { spend: 31_000 } })
    expect(ledgerWith(storage).granted(SITE)[0]?.dailyBudget).toBe(31_000)
  })

  it('is not there on a row written before the group was metered, which reads as no budget', () => {
    const stored = parsePersistedCodeGrants([{ code: CODE, group: 'spend', grantedAt: 5, askedAtInstall: false }])
    expect(stored).toEqual([{ code: CODE, group: 'spend', grantedAt: 5, askedAtInstall: false }])
    expect(stored?.[0]).not.toHaveProperty('dailyBudget')
  })

  it('is dropped from a row when it is not a usable number, and the row stays', () => {
    const rows = [0, -1, 2.5, '100', null, MAX_DAILY_BUDGET + 1].map((dailyBudget, index) => ({ code: CODE, group: `g${index}`, grantedAt: 5, askedAtInstall: false, dailyBudget }))
    const stored = parsePersistedCodeGrants(rows)
    expect(stored).toHaveLength(rows.length)
    for (const row of stored ?? []) expect(row).not.toHaveProperty('dailyBudget')
    expect(parsePersistedCodeGrants([{ code: CODE, group: 'spend', grantedAt: 5, dailyBudget: 40 }])?.[0]?.dailyBudget).toBe(40)
  })
})

describe('a budget that says no limit', () => {
  it('is kept on the row, written as the words and read back as no limit after a restart', () => {
    const storage = memoryStorage()
    ledgerWith(storage).grant(INTEGRATION, CODE, ['spend'], { duration: 'remembered', budgets: { spend: NO_DAILY_LIMIT } })
    expect(storage.files.get(INTEGRATION)?.[0]?.dailyBudget).toBe(NO_DAILY_LIMIT)
    expect(JSON.parse(JSON.stringify(storage.files.get(INTEGRATION)))[0].dailyBudget).toBe('no limit')
    expect(ledgerWith(storage).granted(INTEGRATION)[0]?.dailyBudget).toBe(NO_DAILY_LIMIT)
  })

  it('is set on a row that is held and replaced by a number, and a number by it', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(INTEGRATION, CODE, ['spend'], { duration: 'remembered', budgets: { spend: 1000 } })
    expect(ledger.setDailyBudget(INTEGRATION, CODE, 'spend', NO_DAILY_LIMIT)).toBe(true)
    expect(ledgerWith(storage).granted(INTEGRATION)[0]?.dailyBudget).toBe(NO_DAILY_LIMIT)
    expect(ledger.setDailyBudget(INTEGRATION, CODE, 'spend', 3000)).toBe(true)
    expect(ledgerWith(storage).granted(INTEGRATION)[0]?.dailyBudget).toBe(3000)
  })

  it('is read from a file next to a number, and neither is turned into the other', () => {
    const stored = parsePersistedCodeGrants([
      { code: CODE, group: 'a', grantedAt: 5, dailyBudget: 'no limit' },
      { code: CODE, group: 'b', grantedAt: 5, dailyBudget: 50_000 }
    ])
    expect(stored?.map((row) => row.dailyBudget)).toEqual([NO_DAILY_LIMIT, 50_000])
  })

  it.each(['unlimited', 'No limit', 'none', '', 'Infinity', null, true, Number.POSITIVE_INFINITY, {}, []])('is not what a stored %j says: the row stays and gets the default', (dailyBudget) => {
    const stored = parsePersistedCodeGrants([{ code: CODE, group: 'spend', grantedAt: 5, dailyBudget }])
    expect(stored).toHaveLength(1)
    expect(stored?.[0]).not.toHaveProperty('dailyBudget')
  })

  it('is refused by a grant and by a change when it is spelt any other way', () => {
    const ledger = ledgerWith()
    for (const wrong of ['unlimited', 'none', '', null, Number.POSITIVE_INFINITY]) {
      expect(() => { ledger.grant(SITE, CODE, ['spend'], { duration: 'remembered', budgets: { spend: wrong as never } }) }, String(wrong)).toThrow(expect.objectContaining({ code: 'invalid' }))
    }
    ledger.grant(SITE, CODE, ['spend'], { duration: 'remembered', budgets: { spend: 10 } })
    expect(() => ledger.setDailyBudget(SITE, CODE, 'spend', 'unlimited' as never)).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(ledger.granted(SITE)[0]?.dailyBudget).toBe(10)
  })
})

describe('reading a budget', () => {
  it('reaches a budget when the use is at it, and never reaches no limit', () => {
    expect(reachedBudget(100, 100)).toBe(true)
    expect(reachedBudget(99, 100)).toBe(false)
    expect(reachedBudget(Number.MAX_SAFE_INTEGER, NO_DAILY_LIMIT)).toBe(false)
    expect(reachedBudget(0, NO_DAILY_LIMIT)).toBe(false)
  })

  it('takes the larger of two budgets, and no limit is larger than any number', () => {
    expect(largerBudget(5, 9)).toBe(9)
    expect(largerBudget(9, 5)).toBe(9)
    expect(largerBudget(MAX_DAILY_BUDGET, NO_DAILY_LIMIT)).toBe(NO_DAILY_LIMIT)
    expect(largerBudget(NO_DAILY_LIMIT, 1)).toBe(NO_DAILY_LIMIT)
    expect(largerBudget(NO_DAILY_LIMIT, NO_DAILY_LIMIT)).toBe(NO_DAILY_LIMIT)
  })
})

describe('forgetting a holder', () => {
  it('tells who was forgotten, by whichever way it went, after the rows are gone', () => {
    const forgotten: string[] = []
    const ledger = new CodeGrantLedger({ now: () => 1, onForget: (principal) => { forgotten.push(principal) } })
    for (const holder of [SITE, INTEGRATION, 'https://other.eth']) ledger.grant(holder, CODE, ['spend'], { duration: 'remembered' })
    ledger.forgetOrigin(SITE)
    ledger.forgetPrincipal(INTEGRATION)
    ledger.forgetAllSites()
    expect(forgotten).toEqual([SITE, INTEGRATION, 'https://other.eth'])
  })

  it('does not tell when the disk would not let the rows go', () => {
    const forgotten: string[] = []
    const storage = { ...memoryStorage(), delete: () => { throw new Error('read only') } }
    const ledger = new CodeGrantLedger({ storage, now: () => 1, onForget: (principal) => { forgotten.push(principal) } })
    ledger.grant(SITE, CODE, ['spend'], { duration: 'remembered' })
    expect(() => { ledger.forgetPrincipal(SITE) }).toThrow()
    expect(forgotten).toEqual([])
  })
})
