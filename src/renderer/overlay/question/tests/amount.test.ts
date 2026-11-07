import { describe, expect, it } from 'vitest'
import { boundedAmount, typedAmount } from '../rows.js'
import { isQuestionView } from '../view.js'

const AMOUNT = { value: 200_000, min: 1, max: 1_000_000, before: 'Up to', after: 'tokens a day' }

describe('typedAmount', () => {
  it('reads digits, with the separators a person types them with', () => {
    expect(typedAmount('50000')).toBe(50_000)
    expect(typedAmount(' 50,000 ')).toBe(50_000)
    expect(typedAmount("1'000")).toBe(1000)
    expect(typedAmount('007')).toBe(7)
  })

  it.each(['', 'abc', '12k', '1.5', '-5', '1e3', '0x10', '9'.repeat(16)])('reads %j as no number', (text) => {
    expect(typedAmount(text)).toBeNull()
  })
})

describe('boundedAmount', () => {
  it('keeps a number the row allows', () => {
    expect(boundedAmount(AMOUNT, '50,000')).toBe(50_000)
  })

  it('puts a number outside the bounds back to the nearest end, and text that is no number to the value it had', () => {
    expect(boundedAmount(AMOUNT, '0')).toBe(1)
    expect(boundedAmount(AMOUNT, '5000000')).toBe(1_000_000)
    expect(boundedAmount(AMOUNT, 'lots')).toBe(200_000)
    expect(boundedAmount(AMOUNT, '')).toBe(200_000)
  })
})

describe('a question view with a number on a row', () => {
  const view = (amount: unknown): unknown => ({
    id: 'q', kind: 'consent', message: 'm', buttons: ['A'], cancelId: 0, guarded: [], doublePress: [], doublePressWhenRisky: [], doubleNote: '', doublePressMs: 1500, focus: 'dialog', guardMs: 500, warning: false, facts: [],
    choices: [{ id: 'r0', icon: 'code-network', message: 'x', amount }]
  })

  it('is drawn when the number is whole and between its bounds', () => {
    expect(isQuestionView(view(AMOUNT))).toBe(true)
    expect(isQuestionView(view(undefined))).toBe(true)
  })

  it.each([{ ...AMOUNT, value: 0 }, { ...AMOUNT, value: 2_000_000 }, { ...AMOUNT, value: 1.5 }, { ...AMOUNT, before: 5 }, 'lots'])('closes the panel for %j', (amount) => {
    expect(isQuestionView(view(amount))).toBe(false)
  })
})
