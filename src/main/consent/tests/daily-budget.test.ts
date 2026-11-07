import { describe, expect, it } from 'vitest'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, MIN_DAILY_BUDGET } from '../../../broker/grants/code-grant-storage.js'
import { DEFAULT_BUDGET_BY_HOLDER, budgetAmount, budgetOf, budgetWords, refusedWords, useWords } from '../daily-budget.js'

describe('the budget a question starts from', () => {
  it('is the browser\'s default for every kind of holder, the AI agent\'s kept at it until the owner says otherwise', () => {
    expect(DEFAULT_BUDGET_BY_HOLDER).toEqual({ site: DEFAULT_DAILY_BUDGET, integration: DEFAULT_DAILY_BUDGET, extension: DEFAULT_DAILY_BUDGET, 'ai-agent': 200_000 })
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
})

describe('the words of a budget', () => {
  it('say the amount, the unit and the day', () => {
    expect(budgetWords('tokens', 200_000)).toBe('up to 200,000 tokens a day')
    expect(budgetWords('tokens', 1)).toBe('up to 1 tokens a day')
  })

  it('say how much of the day is spent, and the calls refused', () => {
    expect(useWords('tokens', 12_000, 200_000)).toBe('12,000 of 200,000 tokens used today')
    expect(useWords('tokens', 0, null)).toBe('0 tokens used today')
    expect(refusedWords(0)).toBeUndefined()
    expect(refusedWords(1)).toBe('1 call refused today for the limit')
    expect(refusedWords(1200)).toBe('1,200 calls refused today for the limit')
  })
})
