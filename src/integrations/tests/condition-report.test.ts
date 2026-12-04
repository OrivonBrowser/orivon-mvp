import { describe, expect, it } from 'vitest'
import { MAX_CONDITION_IDS, MAX_CONDITION_WORDS, conditionWordsOf, declined, isConditionId, isConditionWords, isDeclined } from '../condition-report.js'

describe('the id of a matter an integration reports', () => {
  it('is a lower-case letter, then lower-case letters, digits and hyphens, at most 32 characters', () => {
    for (const good of ['a', 'vaults', 'vault-2', 'a'.repeat(32), 'x-1-y']) expect(isConditionId(good), good).toBe(true)
    for (const bad of ['', 'Vaults', '1vault', '-vault', 'va ults', 'va_ults', 'a'.repeat(33), 'vault\n', 'va\u00fcltz']) expect(isConditionId(bad), JSON.stringify(bad)).toBe(false)
    for (const notText of [undefined, null, 7, {}, ['a']]) expect(isConditionId(notText)).toBe(false)
    expect(MAX_CONDITION_IDS).toBe(4)
  })
})

describe('the words of a report', () => {
  it('are one line of plain text of at most eighty characters, cut with an ellipsis, as every text a provider gives a person', () => {
    expect(conditionWordsOf('  the  operators\n disagree ')).toBe('the operators disagree')
    expect(conditionWordsOf('x'.repeat(MAX_CONDITION_WORDS))).toBe('x'.repeat(MAX_CONDITION_WORDS))
    expect(conditionWordsOf('x'.repeat(MAX_CONDITION_WORDS + 1))).toBe(`${'x'.repeat(MAX_CONDITION_WORDS - 1)}\u2026`)
    expect(conditionWordsOf('a\u202eb\u0000c')).toBe('abc')
    expect(conditionWordsOf('<b>bold</b>')).toBe('<b>bold</b>')
  })

  it('are nothing when they are no text or are empty once cleaned', () => {
    for (const none of [undefined, null, 7, {}, '', '   ', '\u202e\n\u0000']) expect(conditionWordsOf(none), JSON.stringify(none)).toBeUndefined()
  })

  it('are accepted from a host only as the cleaning leaves them', () => {
    expect(isConditionWords('the operators disagree')).toBe(true)
    for (const not of [' padded', 'two  spaces', 'a\nb', 'x'.repeat(81), '', 7, undefined]) expect(isConditionWords(not), JSON.stringify(not)).toBe(false)
  })
})

describe('the error a function declines a call with', () => {
  it('is marked, and an error that only looks like it is not', () => {
    const made = declined(Object.assign(new Error('no'), { code: 'invalid' }))
    expect(isDeclined(made)).toBe(true)
    expect(made.message).toBe('no')
    for (const other of [Object.assign(new Error('no'), { code: 'invalid' }), { code: 'invalid', declined: true }, null, undefined, 'invalid']) expect(isDeclined(other)).toBe(false)
  })
})
