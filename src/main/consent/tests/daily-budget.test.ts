import { describe, expect, it } from 'vitest'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, MIN_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../../broker/grants/code-grant-storage.js'
import { DEFAULT_BUDGET_BY_HOLDER, askedBudget, budgetAmount, budgetOf, budgetWords, fitName, refusedWords, throughNote, throughWords, useWords } from '../daily-budget.js'

describe('the budget a question starts from', () => {
  it('is the default of the holder\'s kind: the browser\'s number for a site and an extension, and no limit for an integration', () => {
    expect(DEFAULT_BUDGET_BY_HOLDER).toEqual({ site: DEFAULT_DAILY_BUDGET, integration: NO_DAILY_LIMIT, extension: DEFAULT_DAILY_BUDGET })
  })

  it('starts an integration\'s box empty, with words that say an empty box is no limit', () => {
    expect(budgetAmount('tokens', 'integration')).toEqual({ value: null, min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: 'tokens a day (empty means no limit)', emptyWords: 'No limit' })
  })

  it('starts a site\'s and an extension\'s box at the default, which an empty box is not an answer to', () => {
    expect(budgetAmount('tokens', 'site')).toEqual({ value: 200_000, min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: 'tokens a day' })
    expect(budgetAmount('tokens', 'extension')).toEqual({ value: 200_000, min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: 'tokens a day' })
  })

  it('is the row\'s number, between the floor and the ceiling every budget has, in the meter\'s unit', () => {
    expect(budgetAmount('tokens', 'site')).toEqual({ value: 200_000, min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: 'tokens a day' })
    expect(MIN_DAILY_BUDGET).toBeGreaterThan(0)
    expect(MAX_DAILY_BUDGET).toBe(1_000_000_000)
  })
})

describe('askedBudget', () => {
  it('records nothing for an integration\'s empty box, so it keeps reading as the default and the person is not taken to have chosen it', () => {
    expect(askedBudget('integration', { r0: null }, 'r0', true)).toBeUndefined()
  })

  it('records a number the person typed, for any holder', () => {
    expect(askedBudget('integration', { r0: 50_000 }, 'r0', true)).toBe(50_000)
    expect(askedBudget('site', { r0: 50_000 }, 'r0')).toBe(50_000)
    expect(askedBudget('extension', { r0: 1 }, 'r0')).toBe(1)
  })

  it('records nothing for a row that was asked no number, and refuses what is no budget as `budgetOf` does', () => {
    expect(askedBudget('integration', undefined, 'r0', true)).toBeUndefined()
    expect(askedBudget('site', {}, 'r0')).toBeUndefined()
    expect(() => askedBudget('site', { r0: null }, 'r0')).toThrow(expect.objectContaining({ code: 'closed' }))
    expect(() => askedBudget('integration', { r0: 0 }, 'r0', true)).toThrow(expect.objectContaining({ code: 'closed' }))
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

describe('a name cut to fit', () => {
  it('stays whole when it fits, and ends with an ellipsis when it does not, counted in letters and never cutting one in two', () => {
    expect(fitName('Summary desk', 20)).toBe('Summary desk')
    expect(fitName('x'.repeat(20), 20)).toBe('x'.repeat(20))
    expect(fitName('x'.repeat(21), 20)).toBe(`${'x'.repeat(19)}…`)
    expect(fitName('\u{1F600}'.repeat(30), 5)).toBe(`${'\u{1F600}'.repeat(4)}…`)
    expect(fitName('abcd efghijkl', 6), 'the cut does not leave a space before the ellipsis').toBe('abcd\u2026')
    expect(fitName('anything', 0)).toBe('…')
  })

  it('is the cut the words after a figure\'s box make', () => {
    const lead = 'tokens a day through '
    const long = 'A very long name of an integration that its site chose and that does not fit'
    expect(throughWords('tokens', long)).toBe(`${lead}${fitName(long, 40 - [...lead].length)}`)
  })
})

describe('what a site\'s line through an integration says when nobody set its figure', () => {
  it('says it is half of the integration\'s limit, and that the person set none', () => {
    expect(throughNote(200_000)).toBe('You have not set a limit for this site: it is held to half of the integration\'s daily limit.')
    expect(throughNote(1)).toBe(throughNote(200_000))
  })

  it('says the integration has none when it has none, and that the site is held to half of the default all the same', () => {
    expect(throughNote(NO_DAILY_LIMIT)).toBe('You have not set a limit for this site, and the integration has none: it is held to half of the default daily limit.')
  })
})
