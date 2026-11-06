import { describe, expect, it } from 'vitest'
import { CodeGrantLedger } from '../code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, parsePersistedCodeGrants } from '../code-grant-storage.js'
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
