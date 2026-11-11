import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../policy/principal.js'
import { CodeGrantLedger } from '../code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, MAX_THROUGH_BUDGETS, NO_DAILY_LIMIT, parsePersistedCodeGrants, unaskedShareOf } from '../code-grant-storage.js'
import type { CodeGrantStorage, PersistedCodeGrant, ThroughBudget } from '../code-grant-storage.js'

const SITE = 'https://bisq.eth'
const OTHER = 'https://other.eth'
const ASKED = 'RELAY_0_1@relay.eth'
const TOKENS = 'TOKENS_0_1@tokens.eth'
const BYTES = 'BYTES_0_1@bytes.eth'

const through = (dailyBudget: number, code = TOKENS, group = 'spend'): ThroughBudget => ({ code, group, dailyBudget })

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

const ROW = { code: ASKED, group: 'relay', grantedAt: 1, askedAtInstall: false }

describe('what a site may use of a metered group through the integrations that answer a group', () => {
  it('reads half of a numeric budget rounded down, at least one, as the figure a site without its own is held to', () => {
    expect(unaskedShareOf(200_000)).toBe(100_000)
    expect(unaskedShareOf(7)).toBe(3)
    expect(unaskedShareOf(1)).toBe(1)
    expect(unaskedShareOf(MAX_DAILY_BUDGET)).toBe(500_000_000)
  })

  it('reads half of the default for a holder with no limit, so a site is capped when the holder is not', () => {
    expect(unaskedShareOf(NO_DAILY_LIMIT)).toBe(DEFAULT_DAILY_BUDGET / 2)
  })

  it('is kept on the row of the group the site was asked about, and on no other', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, ASKED, ['relay', 'plain'], { duration: 'remembered', through: { relay: through(1234) } })
    const rows = Object.fromEntries(ledger.granted(SITE).map((row) => [row.group, row.throughBudgets]))
    expect(rows).toEqual({ relay: [through(1234)], plain: undefined })
  })

  it('stays when the group is granted again without one, and is replaced for the same metered group when it is granted again with one', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'this-time', through: { relay: through(1000) } })
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered' })
    expect(ledger.granted(SITE)[0]).toMatchObject({ duration: 'remembered', throughBudgets: [through(1000)] })
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(2000) } })
    expect(ledger.granted(SITE)[0]?.throughBudgets).toEqual([through(2000)])
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(30, BYTES, 'upload') } })
    expect(ledger.granted(SITE)[0]?.throughBudgets).toEqual([through(2000), through(30, BYTES, 'upload')])
  })

  it('keeps the newest figures when a row would hold more than the cap', () => {
    const ledger = ledgerWith()
    for (let index = 0; index <= MAX_THROUGH_BUDGETS; index += 1) ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(10 + index, TOKENS, `group${String(index)}`) } })
    const kept = ledger.granted(SITE)[0]?.throughBudgets ?? []
    expect(kept.map((entry) => entry.group)).toEqual(['group1', 'group2', 'group3', 'group4'])
  })

  it('is refused when it is no whole number from 1 to the most a budget may be, or names no code or group', () => {
    const ledger = ledgerWith()
    for (const dailyBudget of [0, -5, 1.5, Number.NaN, MAX_DAILY_BUDGET + 1, NO_DAILY_LIMIT as unknown as number]) {
      expect(() => { ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(dailyBudget) } }) }, String(dailyBudget)).toThrow(expect.objectContaining({ code: 'invalid' }))
    }
    expect(() => { ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: { code: 'nope', group: 'spend', dailyBudget: 5 } } }) }).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(() => { ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: { code: TOKENS, group: 'Bad Group', dailyBudget: 5 } } }) }).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(ledger.granted(SITE)).toEqual([])
  })

  it('is the largest figure among the site\'s rows for that metered group, and undefined for a group none names', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(300) } })
    ledger.grant(SITE, 'OTHER_0_1@relay.eth', ['relay'], { duration: 'remembered', through: { relay: through(900) } })
    ledger.grant(SITE, 'THIRD_0_1@relay.eth', ['relay'], { duration: 'remembered', through: { relay: through(50, BYTES, 'upload') } })
    expect(ledger.throughBudgetOf(SITE, TOKENS, 'spend')).toBe(900)
    expect(ledger.throughBudgetOf(SITE, BYTES, 'upload')).toBe(50)
    expect(ledger.throughBudgetOf(SITE, TOKENS, 'upload')).toBeUndefined()
    expect(ledger.throughBudgetOf(OTHER, TOKENS, 'spend')).toBeUndefined()
  })

  it('goes with the row: a revoke, a forget of the site and a restart that finds nothing leave no figure', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(300) } })
    expect(ledger.revoke(SITE, ASKED, 'relay')).toBe(true)
    expect(ledger.throughBudgetOf(SITE, TOKENS, 'spend')).toBeUndefined()
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(300) } })
    ledger.forgetPrincipal(SITE)
    expect(ledger.throughBudgetOf(SITE, TOKENS, 'spend')).toBeUndefined()
    expect(storage.files.has(SITE)).toBe(false)
  })

  it('survives a restart for a remembered row, and ends with the visit for an Only this time row', () => {
    const storage = memoryStorage()
    const first = ledgerWith(storage)
    first.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(300) } })
    first.grant(SITE, 'OTHER_0_1@relay.eth', ['relay'], { duration: 'this-time', through: { relay: through(900) } })
    const restarted = ledgerWith(storage)
    expect(restarted.throughBudgetOf(SITE, TOKENS, 'spend')).toBe(300)
    expect(first.throughBudgetOf(SITE, TOKENS, 'spend')).toBe(900)
    first.dropPrincipal(SITE)
    expect(first.throughBudgetOf(SITE, TOKENS, 'spend')).toBe(300)
  })

  it('is carried by a change of the row\'s other fields', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(300) } })
    ledger.setGivenUnder(SITE, ASKED, 'relay', 'unchecked-https')
    ledger.setDailyBudget(SITE, ASKED, 'relay', 5)
    expect(ledger.granted(SITE)[0]?.throughBudgets).toEqual([through(300)])
  })
})

describe('reading the figures back from the file', () => {
  it('keeps a row whose figures are usable and drops each entry that is not, keeping the row', () => {
    const rows = parsePersistedCodeGrants([{
      ...ROW,
      throughBudgets: [
        through(10),
        { code: TOKENS, group: 'spend', dailyBudget: 99 },
        { code: TOKENS, group: 'read', dailyBudget: 0 },
        { code: TOKENS, group: 'read', dailyBudget: NO_DAILY_LIMIT },
        { code: 'nope', group: 'read', dailyBudget: 5 },
        { code: TOKENS, group: 'Bad Group', dailyBudget: 5 },
        null,
        'x',
        through(20, BYTES, 'upload')
      ]
    }])
    expect(rows).toEqual([{ ...ROW, throughBudgets: [through(10), through(20, BYTES, 'upload')] }])
  })

  it('keeps at most the cap, the first entries', () => {
    const many = Array.from({ length: MAX_THROUGH_BUDGETS + 3 }, (_, index) => through(1 + index, TOKENS, `group${String(index)}`))
    const rows = parsePersistedCodeGrants([{ ...ROW, throughBudgets: many }])
    expect(rows?.[0]?.throughBudgets).toEqual(many.slice(0, MAX_THROUGH_BUDGETS))
  })

  it('reads a row written before figures existed, and a field that is no list, as a row with none', () => {
    expect(parsePersistedCodeGrants([ROW])).toEqual([ROW])
    for (const wrong of [5, 'x', {}, [], null]) {
      const row = parsePersistedCodeGrants([{ ...ROW, throughBudgets: wrong }])?.[0]
      expect(row, JSON.stringify(wrong)).toEqual(ROW)
    }
  })
})

describe('setThroughBudget, the figure of one row changed after the question', () => {
  it('puts the figure on a held row that carried none, and replaces the one it carried for the same metered group', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, ASKED, ['relay', 'plain'], { duration: 'remembered', through: { relay: through(1000) } })
    expect(ledger.setThroughBudget(SITE, ASKED, 'plain', through(40))).toBe(true)
    expect(ledger.setThroughBudget(SITE, ASKED, 'relay', through(70))).toBe(true)
    const rows = Object.fromEntries(ledger.granted(SITE).map((row) => [row.group, row.throughBudgets]))
    expect(rows).toEqual({ plain: [through(40)], relay: [through(70)] })
  })

  it('keeps the row\'s other figures, its budget and how it was given', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', askedAtInstall: true, givenUnder: 'checked', budgets: { relay: 123 }, through: { relay: through(1000, BYTES, 'upload') } })
    expect(ledger.setThroughBudget(SITE, ASKED, 'relay', through(70))).toBe(true)
    expect(ledger.granted(SITE)[0]).toMatchObject({ duration: 'remembered', askedAtInstall: true, givenUnder: 'checked', dailyBudget: 123, throughBudgets: [through(1000, BYTES, 'upload'), through(70)] })
  })

  it('keeps the newest figures when the row would hold more than the cap', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered' })
    for (let index = 0; index <= MAX_THROUGH_BUDGETS; index += 1) ledger.setThroughBudget(SITE, ASKED, 'relay', through(10 + index, TOKENS, `group${String(index)}`))
    expect((ledger.granted(SITE)[0]?.throughBudgets ?? []).map((entry) => entry.group)).toEqual(['group1', 'group2', 'group3', 'group4'])
  })

  it('is false for a row that is not held, and changes nothing for another principal', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered' })
    expect(ledger.setThroughBudget(SITE, ASKED, 'other', through(40))).toBe(false)
    expect(ledger.setThroughBudget(OTHER, ASKED, 'relay', through(40))).toBe(false)
    expect(ledger.granted(SITE)[0]?.throughBudgets).toBeUndefined()
    expect(ledger.granted(OTHER)).toEqual([])
  })

  it('is false for a principal that is not a site, though it holds the row, and leaves the row as it was', () => {
    const ledger = ledgerWith()
    const desk = integrationPrincipal(SITE, 'desk') ?? ''
    ledger.grant(desk, ASKED, ['relay'], { duration: 'remembered' })
    expect(ledger.setThroughBudget(desk, ASKED, 'relay', through(40))).toBe(false)
    expect(ledger.granted(desk)[0]?.throughBudgets).toBeUndefined()
  })

  it('refuses a figure that is no whole daily budget of a code and group, and no limit above all', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered', through: { relay: through(300) } })
    for (const dailyBudget of [0, -5, 1.5, Number.NaN, MAX_DAILY_BUDGET + 1, NO_DAILY_LIMIT as unknown as number]) {
      expect(() => ledger.setThroughBudget(SITE, ASKED, 'relay', through(dailyBudget)), String(dailyBudget)).toThrow(expect.objectContaining({ code: 'invalid' }))
    }
    expect(() => ledger.setThroughBudget(SITE, ASKED, 'relay', { code: 'nope', group: 'spend', dailyBudget: 5 })).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(ledger.granted(SITE)[0]?.throughBudgets).toEqual([through(300)])
  })

  it('is on disk before the call returns for a remembered row, and wakes the listeners once', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered' })
    const told: string[] = []
    ledger.onChange((principal) => { told.push(principal) })
    ledger.setThroughBudget(SITE, ASKED, 'relay', through(55))
    expect(told).toEqual([SITE])
    expect(storage.files.get(SITE)?.[0]?.throughBudgets).toEqual([through(55)])
    expect(ledgerWith(storage).throughBudgetOf(SITE, TOKENS, 'spend')).toBe(55)
  })
})

describe('sitePrincipals', () => {
  it('lists the sites that hold a row, stored or not, and no integration, extension or site without one', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(SITE, ASKED, ['relay'], { duration: 'remembered' })
    ledger.grant(OTHER, ASKED, ['relay'], { duration: 'this-time' })
    ledger.grant('integration:https://bisq.eth#assistant', ASKED, ['relay'], { duration: 'remembered' })
    ledger.revoke(OTHER, ASKED, 'relay')
    ledger.grant('https://third.eth', ASKED, ['relay'], { duration: 'this-time' })
    expect([...ledger.sitePrincipals()].sort()).toEqual([SITE, 'https://third.eth'])
    expect([...ledgerWith(storage).sitePrincipals()], 'a fresh ledger finds the stored one').toEqual([SITE])
  })
})
