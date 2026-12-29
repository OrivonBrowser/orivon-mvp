import { describe, expect, it } from 'vitest'
import { DEFAULT_DAILY_BUDGET, NO_DAILY_LIMIT, budgetOfGrant, defaultBudgetOf, defaultBudgetOfKind, isChosenBudget, unaskedShareOf, withoutUnchosenBudgets } from '../code-grant-storage.js'
import type { PersistedCodeGrant } from '../code-grant-storage.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'

const SITE = 'https://bisq.eth'
const INTEGRATION = integrationPrincipal(SITE, 'agent') ?? ''
const EXTENSION = extensionPrincipal('a'.repeat(32)) ?? ''
const ROW: PersistedCodeGrant = { code: 'TOKENS_0_1@tokens.eth', group: 'spend', grantedAt: 1, askedAtInstall: false }

describe('the default daily budget of a holder', () => {
  it('is no limit for an integration and the default number for a site and an extension', () => {
    expect(defaultBudgetOfKind('integration')).toBe(NO_DAILY_LIMIT)
    expect(defaultBudgetOfKind('site')).toBe(DEFAULT_DAILY_BUDGET)
    expect(defaultBudgetOfKind('extension')).toBe(DEFAULT_DAILY_BUDGET)
    expect(defaultBudgetOf(INTEGRATION)).toBe(NO_DAILY_LIMIT)
    expect(defaultBudgetOf(SITE)).toBe(DEFAULT_DAILY_BUDGET)
    expect(defaultBudgetOf(EXTENSION)).toBe(DEFAULT_DAILY_BUDGET)
  })

  it('is the default number for a string that names no holder, so it is never given more than a site', () => {
    for (const odd of ['', 'load of bisq.eth', 'internal:wallet', 'integration:']) expect(defaultBudgetOf(odd), odd).toBe(DEFAULT_DAILY_BUDGET)
  })

  it('is what a row with no figure gives its group, and a row that holds a figure gives that figure', () => {
    expect(budgetOfGrant({ principal: INTEGRATION })).toBe(NO_DAILY_LIMIT)
    expect(budgetOfGrant({ principal: SITE })).toBe(DEFAULT_DAILY_BUDGET)
    expect(budgetOfGrant({ principal: INTEGRATION, dailyBudget: 10 })).toBe(10)
    expect(budgetOfGrant({ principal: SITE, dailyBudget: NO_DAILY_LIMIT })).toBe(NO_DAILY_LIMIT)
  })

  it('holds a site that reaches an integration with no limit to half of the default number, never to no limit', () => {
    expect(unaskedShareOf(budgetOfGrant({ principal: INTEGRATION }))).toBe(DEFAULT_DAILY_BUDGET / 2)
  })
})

describe('a figure the person chose', () => {
  it('is any figure an integration\'s row holds, the default number included', () => {
    expect(isChosenBudget({ principal: INTEGRATION })).toBe(false)
    expect(isChosenBudget({ principal: INTEGRATION, dailyBudget: DEFAULT_DAILY_BUDGET })).toBe(true)
    expect(isChosenBudget({ principal: INTEGRATION, dailyBudget: NO_DAILY_LIMIT })).toBe(true)
    expect(isChosenBudget({ principal: INTEGRATION, dailyBudget: 5 })).toBe(true)
  })

  it('is any other figure than the default number in the row of a site and an extension', () => {
    for (const principal of [SITE, EXTENSION]) {
      expect(isChosenBudget({ principal }), principal).toBe(false)
      expect(isChosenBudget({ principal, dailyBudget: DEFAULT_DAILY_BUDGET }), principal).toBe(false)
      expect(isChosenBudget({ principal, dailyBudget: NO_DAILY_LIMIT }), principal).toBe(true)
      expect(isChosenBudget({ principal, dailyBudget: 5 }), principal).toBe(true)
    }
  })
})

describe('the rows of a file that carries no mark', () => {
  it('lose the figure of an integration only when it is exactly the old default', () => {
    const rows: PersistedCodeGrant[] = [{ ...ROW, dailyBudget: 200_000 }, { ...ROW, group: 'a', dailyBudget: 200_001 }, { ...ROW, group: 'b', dailyBudget: NO_DAILY_LIMIT }, { ...ROW, group: 'c' }]
    expect(withoutUnchosenBudgets(INTEGRATION, rows).map((row) => row.dailyBudget)).toEqual([undefined, 200_001, NO_DAILY_LIMIT, undefined])
  })

  it('are returned as they are for a site and an extension', () => {
    const rows = [{ ...ROW, dailyBudget: 200_000 }]
    expect(withoutUnchosenBudgets(SITE, rows)).toBe(rows)
    expect(withoutUnchosenBudgets(EXTENSION, rows)).toBe(rows)
  })
})
