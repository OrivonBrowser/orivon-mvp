import { describe, expect, it } from 'vitest'
import { groupedNumber, typedWholeNumber, wholeNumberWords } from '../whole-number.js'

describe('typedWholeNumber', () => {
  it.each([
    ['50000', 50_000],
    ['50,000', 50_000],
    ['50.000', 50_000],
    ['50 000', 50_000],
    ["50'000", 50_000],
    ['50\u2019000', 50_000],
    ['50\u00a0000', 50_000],
    [' 50,000 ', 50_000],
    ['1.000.000', 1_000_000],
    ['1,000,000,000', 1_000_000_000],
    ['1 000 000', 1_000_000],
    ['999.999', 999_999],
    ['007', 7],
    ['0', 0]
  ])('reads %j as %d, whichever way the person groups the thousands', (text, number) => {
    expect(typedWholeNumber(text)).toBe(number)
  })

  it.each([
    ['empty', ''],
    ['spaces only', '   '],
    ['an exponent', '5e4'],
    ['a decimal with a dot', '1.5'],
    ['a decimal with a comma', '1,5'],
    ['a decimal of three places', '0.001'],
    ['a number that is not grouped in threes', '12.34'],
    ['a group of four', '1000.000'],
    ['two kinds of separator', '1,000.000'],
    ['two kinds of separator the other way', '1.000,000'],
    ['a space and a comma', '1 000,000'],
    ['a separator that groups nothing', '5 0'],
    ['a leading separator', ',500'],
    ['a trailing separator', '500.'],
    ['a sign', '-5'],
    ['a letter', '12k'],
    ['a hex number', '0x10'],
    ['words', 'lots'],
    ['sixteen digits', '9'.repeat(16)],
    ['more groups than fifteen digits', '1.000.000.000.000.000.000']
  ])('reads %s (%j) as no number', (_name, text) => {
    expect(typedWholeNumber(text)).toBeNull()
  })

  it('reads fifteen digits and no more', () => {
    expect(typedWholeNumber('9'.repeat(15))).toBe(999_999_999_999_999)
    expect(typedWholeNumber('999.999.999.999.999')).toBe(999_999_999_999_999)
  })
})

describe('the words around a number', () => {
  it('groups thousands with commas, as the boxes show them', () => {
    expect(groupedNumber(1_000_000_000)).toBe('1,000,000,000')
    expect(groupedNumber(50)).toBe('50')
  })

  it('says the bounds in words', () => {
    expect(wholeNumberWords(1, 1_000_000)).toBe('Enter a whole number from 1 to 1,000,000.')
  })
})
