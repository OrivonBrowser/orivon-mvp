import { describe, expect, it } from 'vitest'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, MIN_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../../broker/grants/code-grant-storage.js'
import { DEFAULT_BUDGET_BY_HOLDER, budgetAmount, budgetOf, budgetWords, refusedWords, unaskedBudget, useWords } from '../daily-budget.js'

describe('the budget a question starts from', () => {
  it('is the browser\'s default for every kind of holder but the one that comes with the browser, which has no limit unless the person sets one', () => {
    expect(DEFAULT_BUDGET_BY_HOLDER).toEqual({ site: DEFAULT_DAILY_BUDGET, integration: DEFAULT_DAILY_BUDGET, extension: DEFAULT_DAILY_BUDGET, 'ai-agent': 200_000, 'builtin-agent': NO_DAILY_LIMIT })
  })

  it('leaves an agent a site offers at the default, as any integration is', () => {
    expect(budgetAmount('tokens', 'ai-agent')).toEqual({ value: 200_000, min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: 'tokens a day' })
  })

  it('starts the built-in agent\'s box empty, with words that say an empty box is no limit', () => {
    expect(budgetAmount('tokens', 'builtin-agent')).toEqual({ value: null, min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: 'tokens a day (empty means no limit)', emptyWords: 'No limit' })
  })

  it('names no number for a holder at the default, and no limit for the one the browser leaves uncapped, when its question carried none', () => {
    expect(unaskedBudget('site')).toBeUndefined()
    expect(unaskedBudget('integration')).toBeUndefined()
    expect(unaskedBudget('extension')).toBeUndefined()
    expect(unaskedBudget('ai-agent')).toBeUndefined()
    expect(unaskedBudget('builtin-agent')).toBe(NO_DAILY_LIMIT)
  })

  it('is the row\'s number, between the floor and the ceiling every budget has, in the meter\'s unit', () => {
    expect(budgetAmount('tokens', 'site')).toEqual({ value: 200_000, min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: 'tokens a day' })
    expect(MIN_DAILY_BUDGET).toBeGreaterThan(0)
    expect(MAX_DAILY_BUDGET).toBe(1_000_000_000)
  })
})

describe('budgetOf', () => {
  it('reads the number the panel settled for a row', () => {
    expect(budgetOf({ r0: 50_000, r1: 7 }, 'r0')).toBe(50_000)
    expect(budgetOf({ r0: MIN_DAILY_BUDGET }, 'r0')).toBe(MIN_DAILY_BUDGET)
    expect(budgetOf({ r0: MAX_DAILY_BUDGET }, 'r0')).toBe(MAX_DAILY_BUDGET)
  })

  it('is undefined for a row the question gave no number, so the browser\'s default applies', () => {
    expect(budgetOf(undefined, 'r0')).toBeUndefined()
    expect(budgetOf({ r1: 5 }, 'r0')).toBeUndefined()
    expect(budgetOf(JSON.parse('{"__proto__": 5}') as Record<string, number>, 'r0')).toBeUndefined()
  })

  it.each([0, -1, 1.5, MAX_DAILY_BUDGET + 1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 2, '5' as unknown as number, null as unknown as number])('refuses %j, so the whole answer is refused', (value) => {
    expect(() => budgetOf({ r0: value }, 'r0')).toThrow(expect.objectContaining({ code: 'closed' }))
  })

  it('reads an empty box as no limit only for a row that was asked with an empty box', () => {
    expect(budgetOf({ r0: null }, 'r0', true)).toBe(NO_DAILY_LIMIT)
    expect(budgetOf({ r0: 50_000 }, 'r0', true)).toBe(50_000)
    expect(() => budgetOf({ r0: null }, 'r0')).toThrow(expect.objectContaining({ code: 'closed' }))
    expect(() => budgetOf({ r0: null }, 'r0', false)).toThrow(expect.objectContaining({ code: 'closed' }))
  })

  it.each([0, -1, 1.5, MAX_DAILY_BUDGET + 1, Number.NaN, '5', 'no limit', undefined])('still refuses %j in a row that may be empty', (value) => {
    expect(() => budgetOf({ r0: value as number }, 'r0', true)).toThrow(expect.objectContaining({ code: 'closed' }))
  })
})

describe('the words of a budget', () => {
  it('say the amount, the unit and the day', () => {
    expect(budgetWords('tokens', 200_000)).toBe('up to 200,000 tokens a day')
    expect(budgetWords('tokens', 1)).toBe('up to 1 tokens a day')
  })

  it('say how much of the day is spent, and the calls refused', () => {
    expect(useWords('tokens', 12_000, 200_000)).toBe('12,000 of 200,000 tokens used today')
    expect(useWords('tokens', 0, null)).toBe('0 tokens used today')
    expect(useWords('tokens', 12_000, NO_DAILY_LIMIT)).toBe('12,000 tokens used today (no limit)')
    expect(refusedWords(0)).toBeUndefined()
    expect(refusedWords(1)).toBe('1 call refused today for the limit')
    expect(refusedWords(1200)).toBe('1,200 calls refused today for the limit')
  })
})
