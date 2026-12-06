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

  it('loses the characters that draw as a blank, so a label cannot be padded out to push the origin line away', () => {
    for (const blank of ['\u2800', '\u3164', '\u115f', '\u1160', '\uffa0', '\u034f', '\ufe0f']) {
      expect(cleanAccountLabel(`Pay${blank.repeat(30)}me`), `U+${blank.codePointAt(0)?.toString(16) ?? ''}`).toBe('Pay me')
    }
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

  it.each(['M\u0430in account', 'Main \u0430ccount', 'Main ac\u0441ount', '\u041Cain account', 'Th\u0456s computer', 'this c\u043Emputer', 'this computer'.replace('o', '\u03BF'), 'Main acc0unt', 'this c0mputer', 'Ma\u0131n account', '\u1D0D\u1D00\u026A\u0274 account', 'Ma\u00EDn account', 'Ma\u00EFn account', 'Main\u0332 account', 'Ma\u0131\u0308n account'])('never reads as the browser\'s own name through a letter of another script that draws like a Latin one: %s', (label) => {
    expect(isReservedLabel(label)).toBe(true)
    expect(cleanAccountLabel(label)).toBe(FALLBACK_LABEL)
  })

  it('leaves a name of another script that has no look-alike of a reserved name in it', () => {
    expect(cleanAccountLabel('\u041A\u043E\u0448\u0435\u043B\u0451\u043A')).toBe('\u041A\u043E\u0448\u0435\u043B\u0451\u043A')
    expect(cleanAccountLabel('\u039A\u03BF\u03C5\u03B6\u03AF\u03BD\u03B1')).toBe('\u039A\u03BF\u03C5\u03B6\u03AF\u03BD\u03B1')
    expect(cleanAccountLabel('Account 10')).toBe('Account 10')
  })

  it('keeps a reserved label for an Account of a package the build carries, cleaned as any other, and nothing for an empty one', () => {
    expect(cleanAccountLabel('Main account', FALLBACK_LABEL, true)).toBe('Main account')
    expect(cleanAccountLabel('  Main\u202E   account ', FALLBACK_LABEL, true)).toBe('Main account')
    expect(cleanAccountLabel('\u202E\u200B ', FALLBACK_LABEL, true)).toBe(FALLBACK_LABEL)
    expect(cleanAccountLabel(5, FALLBACK_LABEL, true)).toBe(FALLBACK_LABEL)
    expect(cleanAccountLabel('Main account', FALLBACK_LABEL, false)).toBe(FALLBACK_LABEL)
    expect(cleanAccountLabel('M\u0430in account')).toBe(FALLBACK_LABEL)
  })

  it('leaves a name that only resembles one', () => {
    expect(isReservedLabel('Mainnet account')).toBe(false)
    expect(isReservedLabel('Computer room')).toBe(false)
  })
})
