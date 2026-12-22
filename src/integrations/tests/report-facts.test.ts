import { describe, expect, it } from 'vitest'
import { MAX_REPORT_DETAIL_BYTES, statementOf } from '../report-facts.js'

describe('the rules for what an integration says in a bug report', () => {
  it('takes counts, switches and plain words under lower-case keys', () => {
    expect(statementOf({ 'calls.ok-1': 3, on: false, state: 'Ready_1.0' }, undefined)).toEqual({ facts: { 'calls.ok-1': 3, on: false, state: 'Ready_1.0' } })
    expect(statementOf({}, 'two\nlines\tof words')).toEqual({ facts: {}, detail: 'two\nlines\tof words' })
  })

  it.each([
    ['an array', [1]],
    ['null', null],
    ['a class instance', new Date()],
    ['an upper-case key', { Calls: 1 }],
    ['a key over 48 characters', { ['a'.repeat(49)]: 1 }],
    ['a sentence', { said: 'two words' }],
    ['a word over 48 characters', { said: 'a'.repeat(49) }],
    ['a nested object', { inner: { a: 1 } }],
    ['a number that is none', { n: Number.NaN }],
    ['129 facts', Object.fromEntries(Array.from({ length: 129 }, (_, i) => [`k${String(i)}`, i]))]
  ])('refuses the whole statement for %s', (_what, facts) => {
    expect(statementOf(facts, undefined)).toBeUndefined()
  })

  it('refuses the whole statement for a detail over 4096 bytes, one with a control character or one that is no text', () => {
    expect(statementOf({ a: 1 }, 'é'.repeat(MAX_REPORT_DETAIL_BYTES / 2))).toBeDefined()
    expect(statementOf({ a: 1 }, `é${'é'.repeat(MAX_REPORT_DETAIL_BYTES / 2)}`)).toBeUndefined()
    expect(statementOf({ a: 1 }, 'bell\u0007')).toBeUndefined()
    expect(statementOf({ a: 1 }, 5)).toBeUndefined()
  })
})
