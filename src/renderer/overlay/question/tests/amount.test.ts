import { describe, expect, it } from 'vitest'
import { EMPTY_BOX } from '../../../pages/shared/whole-number.js'
import { boundedAmount, heldBy, typedAmount } from '../rows.js'
import { isQuestionView } from '../view.js'

const AMOUNT = { value: 200_000, min: 1, max: 1_000_000, before: 'Up to', after: 'tokens a day' }

describe('typedAmount', () => {
  it('reads digits, with the separators a person types them with', () => {
    expect(typedAmount('50000')).toBe(50_000)
    expect(typedAmount(' 50,000 ')).toBe(50_000)
    expect(typedAmount("1'000")).toBe(1000)
    expect(typedAmount('007')).toBe(7)
  })

  it('reads a dot that groups thousands, as people do where they write 50.000 for fifty thousand', () => {
    expect(typedAmount('50.000')).toBe(50_000)
    expect(typedAmount('1.000.000')).toBe(1_000_000)
    expect(typedAmount('50 000')).toBe(50_000)
  })

  it.each(['', 'abc', '12k', '1.5', '-5', '1e3', '5e4', '0x10', '9'.repeat(16)])('reads %j as no number', (text) => {
    expect(typedAmount(text)).toBeNull()
  })
})

describe('an empty box', () => {
  const EMPTY_OK = { value: null, min: 1, max: 1_000_000, before: 'Up to', after: 'tokens a day (empty means no limit)', emptyWords: 'No limit' }

  it('is read as nothing typed where the row says what empty means, and as no number everywhere else', () => {
    expect(typedAmount('', true)).toBe(EMPTY_BOX)
    expect(typedAmount('   ', true)).toBe(EMPTY_BOX)
    expect(typedAmount('')).toBeNull()
    expect(typedAmount('', false)).toBeNull()
    expect(boundedAmount(EMPTY_OK, '')).toBe(EMPTY_BOX)
    expect(boundedAmount(EMPTY_OK, '  ')).toBe(EMPTY_BOX)
    expect(boundedAmount(AMOUNT, '')).toBeNull()
  })

  it('reads a number in a row that may be empty as in any other, and text that is none as no number', () => {
    expect(boundedAmount(EMPTY_OK, '50,000')).toBe(50_000)
    expect(boundedAmount(EMPTY_OK, '5000000')).toBe(1_000_000)
    for (const text of ['lots', '1.5', '5e4', '-1']) expect(boundedAmount(EMPTY_OK, text), text).toBeNull()
    expect(typedAmount('lots', true)).toBeNull()
  })
})

describe('boundedAmount', () => {
  it('keeps a number the row allows', () => {
    expect(boundedAmount(AMOUNT, '50,000')).toBe(50_000)
    expect(boundedAmount(AMOUNT, '50.000')).toBe(50_000)
  })

  it('puts a number outside the bounds back to the nearest end', () => {
    expect(boundedAmount(AMOUNT, '0')).toBe(1)
    expect(boundedAmount(AMOUNT, '5000000')).toBe(1_000_000)
  })

  it('is no number for text that is none, so the box is never put back to the value it had without the person seeing it refused', () => {
    expect(boundedAmount(AMOUNT, 'lots')).toBeNull()
    expect(boundedAmount(AMOUNT, '')).toBeNull()
    expect(boundedAmount(AMOUNT, '5e4')).toBeNull()
    expect(boundedAmount(AMOUNT, '1.5')).toBeNull()
  })
})

describe('an answer that waits for the box', () => {
  const WORDS = 'Enter a whole number from 1 to 1,000,000.'

  it('holds every button but the way out while a box that is on holds text no number can be read from, and says why', () => {
    expect(heldBy(0, 1, [undefined, WORDS])).toBe(WORDS)
    expect(heldBy(2, 1, [WORDS])).toBe(WORDS)
  })

  it('never holds the way out, so a question can always be refused', () => {
    expect(heldBy(1, 1, [WORDS])).toBeUndefined()
  })

  it('holds nothing while every box holds a number', () => {
    expect(heldBy(0, 1, [undefined, undefined])).toBeUndefined()
    expect(heldBy(0, 1, [])).toBeUndefined()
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

  it('is drawn empty when the row says what empty means, and not otherwise', () => {
    expect(isQuestionView(view({ ...AMOUNT, value: null, emptyWords: 'No limit' }))).toBe(true)
    expect(isQuestionView(view({ ...AMOUNT, emptyWords: 'No limit' }))).toBe(true)
    expect(isQuestionView(view({ ...AMOUNT, value: null }))).toBe(false)
    expect(isQuestionView(view({ ...AMOUNT, value: null, emptyWords: 5 }))).toBe(false)
    expect(isQuestionView(view({ ...AMOUNT, emptyWords: 5 }))).toBe(false)
  })
})
