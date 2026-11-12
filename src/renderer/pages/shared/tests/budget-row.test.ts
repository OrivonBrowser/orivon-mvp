import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { budgetBoundsWords, typedBudget } from '../budget-row.js'
import { EMPTY_BOX } from '../whole-number.js'

const BOUNDS = { min: 1, max: 1_000_000_000 }

describe('typedBudget', () => {
  it('reads a whole number inside the bounds, with the separators a person types it with', () => {
    expect(typedBudget(BOUNDS, '50000')).toBe(50_000)
    expect(typedBudget(BOUNDS, ' 50,000 ')).toBe(50_000)
    expect(typedBudget(BOUNDS, '1')).toBe(1)
    expect(typedBudget(BOUNDS, '1,000,000,000')).toBe(1_000_000_000)
  })

  it('reads the text the question reads, a dot that groups thousands included', () => {
    expect(typedBudget(BOUNDS, '50.000')).toBe(50_000)
    expect(typedBudget(BOUNDS, '1.000.000')).toBe(1_000_000)
    expect(typedBudget(BOUNDS, '50 000')).toBe(50_000)
    expect(typedBudget(BOUNDS, "50'000")).toBe(50_000)
  })

  it.each(['', '0', '1,000,000,001', '1.000.000.001', '12.5', '-3', '1e6', '5e4', '12k', 'lots', '9'.repeat(16)])('is no budget for %j, so it is never sent', (text) => {
    expect(typedBudget(BOUNDS, text)).toBeNull()
  })

  it('reads an empty box as no limit only on a row that says what empty means', () => {
    expect(typedBudget({ ...BOUNDS, emptyWords: 'No limit' }, '')).toBe(EMPTY_BOX)
    expect(typedBudget({ ...BOUNDS, emptyWords: 'No limit' }, '  ')).toBe(EMPTY_BOX)
    expect(typedBudget({ ...BOUNDS, emptyWords: 'No limit' }, '50,000')).toBe(50_000)
    expect(typedBudget(BOUNDS, '')).toBeNull()
    expect(typedBudget(BOUNDS, '   ')).toBeNull()
  })

  it.each(['0', '1,000,000,001', '12.5', '-3', '1e6', 'lots'])('is no budget for %j on a row that may be empty either', (text) => {
    expect(typedBudget({ ...BOUNDS, emptyWords: 'No limit' }, text)).toBeNull()
  })

  it('says the bounds in words', () => {
    expect(budgetBoundsWords(BOUNDS)).toBe('Enter a whole number from 1 to 1,000,000,000.')
  })
})

describe('the budget row stylesheet', () => {
  const css = readFileSync(new URL('../budget-row.css', import.meta.url), 'utf8')
  const tokens = readFileSync(new URL('../tokens.css', import.meta.url), 'utf8')

  it('reads only tokens tokens.css declares and carries no colour literal', () => {
    const declared = new Set([...tokens.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1]))
    expect([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]).filter((name) => !declared.has(name))).toEqual([])
    expect(css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([])
  })
})
