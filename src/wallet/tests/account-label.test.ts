import { describe, expect, it } from 'vitest'
import { cleanAccountLabel, FALLBACK_LABEL, isReservedLabel, MAX_LABEL_CHARS } from '../account-label.js'

describe('the label of an account an Account holds', () => {
  it('is kept as it is when it is plain', () => {
    expect(cleanAccountLabel('Savings')).toBe('Savings')
    expect(cleanAccountLabel('  Trading   desk ')).toBe('Trading desk')
  })

  it('loses control, line-break and bidirectional characters, which could push the origin line out of view', () => {
    expect(cleanAccountLabel('Pay‮ed⁦ ​me\u0007\n now')).toBe('Pay ed me now')
    expect(cleanAccountLabel('a b c')).toBe('a b c')
  })

  it('loses the brackets the browser draws its own place in', () => {
    expect(cleanAccountLabel('Main (acct.example)')).toBe('Main acct.example')
    expect(cleanAccountLabel('[x]{y}')).toBe('x y')
  })

  it('is bounded in length by characters, not by code units', () => {
    expect([...cleanAccountLabel('x'.repeat(500))]).toHaveLength(MAX_LABEL_CHARS)
    expect([...cleanAccountLabel('\u{1F511}'.repeat(500))]).toHaveLength(MAX_LABEL_CHARS)
  })

  it('is the fallback when nothing readable is left, or it was not text', () => {
    expect(cleanAccountLabel('‮​ ')).toBe(FALLBACK_LABEL)
    expect(cleanAccountLabel('')).toBe(FALLBACK_LABEL)
    expect(cleanAccountLabel(5)).toBe(FALLBACK_LABEL)
    expect(cleanAccountLabel(undefined, 'Other')).toBe('Other')
  })

  it.each(['Main account', 'main  ACCOUNT', 'This computer', 'My (this computer)', 'Main-account!', 'Th​is comp‍uter', 'Ｍａｉｎ account', 'Main account 2', 'Main\u034F account', 'Main\uFE0F account', 'Ma\u3164in account', 'this\u115Fcomputer'])('never reads as the browser\'s own name: %s', (label) => {
    expect(isReservedLabel(label)).toBe(true)
    expect(cleanAccountLabel(label)).toBe(FALLBACK_LABEL)
  })

  it('leaves a name that only resembles one', () => {
    expect(isReservedLabel('Mainnet account')).toBe(false)
    expect(isReservedLabel('Computer room')).toBe(false)
  })
})
