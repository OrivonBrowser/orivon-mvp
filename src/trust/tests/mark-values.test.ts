import { describe, expect, it } from 'vitest'
import { DARK_SURFACE, LIGHT_SURFACE, MAX_ICON_PATH, colourOf, iconPathOf, isMarkId, isReadable, markLabel, plainText, plateContrast, reservedWordsIn } from '../mark-values.js'

describe('isMarkId', () => {
  it('is a lower-case word of at most 24 characters that starts with a letter', () => {
    for (const id of ['a', 'audited', 'web3-ok', 'x'.repeat(24), 'a1-b2']) expect(isMarkId(id)).toBe(true)
  })

  it.each(['', 'Audited', '1a', '-a', 'a_b', 'a b', 'x'.repeat(25), 'café', 'a\n', 3, null, undefined, ['a']])('is not %j', (value) => {
    expect(isMarkId(value)).toBe(false)
  })
})

describe('plainText', () => {
  it('returns the text in Unicode form C, counting characters and not code units', () => {
    expect(plainText('Café', 1, 4)).toBe('Café')
    expect(plainText('😀'.repeat(3), 1, 3)).toBe('😀'.repeat(3))
    expect(plainText('😀'.repeat(4), 1, 3)).toBeUndefined()
  })

  it('bounds the length at both ends', () => {
    expect(plainText('', 1, 5)).toBeUndefined()
    expect(plainText('', 0, 5)).toBe('')
    expect(plainText('abcde', 1, 5)).toBe('abcde')
    expect(plainText('abcdef', 1, 5)).toBeUndefined()
  })

  it.each([
    ['a newline', 'a\nb'],
    ['a tab', 'a\tb'],
    ['a NUL', 'a\u0000b'],
    ['a right-to-left override', 'a‮b'],
    ['a left-to-right isolate', 'a⁦b'],
    ['an Arabic letter mark', 'a؜b'],
    ['a left-to-right mark', 'a‎b'],
    ['a zero-width space', 'a​b'],
    ['a zero-width joiner', 'a‍b'],
    ['a word joiner', 'a⁠b'],
    ['a byte-order mark', 'a﻿b'],
    ['a soft hyphen', 'a­b'],
    ['a tag character', 'a\u{e0041}b'],
    ['a no-break space', 'a b'],
    ['an em space', 'a b'],
    ['a line separator', 'a b'],
    ['a Hangul filler', 'aㅤb'],
    ['a combining grapheme joiner', 'a͏b'],
    ['an unpaired surrogate', 'a\ud800b'],
    ['a private-use character', 'ab'],
    ['an unassigned character', 'a͸b']
  ])('refuses %s', (_why, text) => {
    expect(plainText(text, 1, 20)).toBeUndefined()
  })

  it('refuses a value that is not text', () => {
    for (const value of [1, null, undefined, {}, ['a']]) expect(plainText(value, 0, 20)).toBeUndefined()
  })

  it('keeps punctuation, letters of any script, and a plain space', () => {
    expect(plainText('Audit: 监管, ok.', 1, 40)).toBe('Audit: 监管, ok.')
  })
})

describe('markLabel', () => {
  it('reads a short label as it is', () => {
    expect(markLabel('Audited')).toBe('Audited')
    expect(markLabel('Two words')).toBe('Two words')
    expect(markLabel('监管')).toBe('监管')
  })

  it.each([
    ['empty', ''],
    ['past 12 characters', 'Thirteen char'],
    ['blank', '   '],
    ['led by a space', ' Audited'],
    ['ended by a space', 'Audited '],
    ['holding a bidirectional control', 'Au‮d'],
    ['mixing Latin and Cyrillic', 'Wеb'],
    ['mixing Latin and Greek', 'Audιt'],
    ['mixing Cyrillic and Greek', 'Прιвет'],
    ['stacking combining marks', 'A' + '\u030D'.repeat(11)]
  ])('refuses a label %s', (_why, label) => {
    expect(markLabel(label)).toBeUndefined()
  })

  it('takes a label wholly in Cyrillic or Greek', () => {
    expect(markLabel('Привет')).toBe('Привет')
    expect(markLabel('Ελέγχθη')).toBe('Ελέγχθη')
  })
})

describe('reservedWordsIn', () => {
  it.each([
    ['Web2', ['web2']],
    ['Web2.5', ['web25']],
    ['WEB3', ['web3']],
    ['Web?', ['web?']],
    ['Unprotected', ['unprotected']],
    ['Warning', ['warning']],
    ['Safe!', ['!']],
    ['Web 3', ['web3']],
    ['web-3', ['web3']],
    ['W.E.B 2.5', ['web25']],
    ['Wéb3', ['web3']],
    ['Ｗｅｂ３', ['web3']],
    ['Not unprotected', ['unprotected']],
    ['Web3 warning', ['web3', 'warning']],
    ['Web2 Web3', ['web2', 'web3']],
    ['\u051C\u0415\u0412' + '3', ['web3']],
    ['\u051C\u0395\u0392' + '3', ['web3']],
    ['\u13D4\u13AC\u13F4' + '3', ['web3']],
    ['Web\u01B7', ['web3']],
    ['Web\u2010' + '3', ['web3']],
    ['Web\u2011' + '3', ['web3']],
    ['Web\u2013' + '3', ['web3']],
    ['Web\u2212' + '3', ['web3']],
    ['Web/3', ['web3']],
    ['\u2757', ['!']],
    ['\u01C3', ['!']]
  ])('reads %j as %j', (label, words) => {
    expect(reservedWordsIn(label)).toEqual(words)
  })

  it.each(['Audited', 'Webby', 'Spider web', 'Trusted', 'Web', 'Wave 2'])('finds nothing in %j', (label) => {
    expect(reservedWordsIn(label)).toEqual([])
  })
})

describe('colourOf', () => {
  it('reads #rrggbb in either case and writes it in lower case', () => {
    expect(colourOf('#22c55e')).toBe('#22c55e')
    expect(colourOf('#22C55E')).toBe('#22c55e')
    expect(colourOf('#000000')).toBe('#000000')
  })

  it.each(['#fff', '#ffff', '#22c55e80', '22c55e', '#22c55g', 'red', 'rgb(1,2,3)', 'var(--x)', '#22c55e;', '#22c55e\n', ' #22c55e', 'url(#a)', '', 7, null, undefined])('refuses %j', (value) => {
    expect(colourOf(value)).toBeUndefined()
  })
})

describe('plateContrast', () => {
  it('is 21 for black ink on a white plate with no tone, and 1 for ink the colour of the plate', () => {
    expect(plateContrast('#ffffff', '#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(plateContrast('#ffffff', '#ffffff', '#ffffff')).toBeCloseTo(1, 5)
  })

  it('tints the surface by 13% of the tone before it measures', () => {
    // The plate is 0.87 white and 0.13 black: 222 in every channel, luminance 0.7305.
    expect(plateContrast('#000000', '#000000', '#ffffff')).toBeCloseTo((0.7305 + 0.05) / 0.05, 1)
  })

  it('does not depend on which of ink and plate is lighter', () => {
    expect(plateContrast('#22c55e', '#ffffff', '#2b2c31')).toBeGreaterThan(1)
    expect(plateContrast('#eab308', '#000000', '#ffffff')).toBeGreaterThan(10)
    expect(plateContrast('#eab308', '#ffffff', '#ffffff')).toBeLessThan(1.5)
  })
})

describe('isReadable', () => {
  it('needs 4.5:1 on white for the light ink and on the dark surface for the dark ink', () => {
    expect(LIGHT_SURFACE).toBe('#ffffff')
    expect(DARK_SURFACE).toBe('#2b2c31')
    expect(isReadable('#22c55e', { light: '#14532d', dark: '#bbf7d0' })).toBe(true)
  })

  it('fails when either ink is too faint, though the other reads', () => {
    expect(isReadable('#22c55e', { light: '#86efac', dark: '#bbf7d0' })).toBe(false)
    expect(isReadable('#22c55e', { light: '#14532d', dark: '#15803d' })).toBe(false)
  })

  it('does not take light ink on the light plate for its dark one', () => {
    expect(isReadable('#eab308', { light: '#fde047', dark: '#fde047' })).toBe(false)
  })
})

describe('iconPathOf', () => {
  it('writes a path back as commands and numbers, one group to a command', () => {
    expect(iconPathOf('M12 2 L22 22 L2 22 Z')).toBe('M 12 2 L 22 22 L 2 22 Z')
    expect(iconPathOf('m2,2h4v4H2z')).toBe('m 2 2 h 4 v 4 H 2 z')
    expect(iconPathOf('M 1.5 -2.25 L .5 -.5')).toBe('M 1.5 -2.25 L 0.5 -0.5')
  })

  it('reads the pairs after a moveto as linetos, and a repeated group as the command again', () => {
    expect(iconPathOf('M1 2 3 4 5 6')).toBe('M 1 2 L 3 4 L 5 6')
    expect(iconPathOf('m1 2 3 4')).toBe('m 1 2 l 3 4')
    expect(iconPathOf('M0 0 L1 1 2 2 3 3')).toBe('M 0 0 L 1 1 L 2 2 L 3 3')
    expect(iconPathOf('M0 0 C1 2 3 4 5 6 7 8 9 10 11 12')).toBe('M 0 0 C 1 2 3 4 5 6 C 7 8 9 10 11 12')
  })

  it('reads a number that runs into the next after a minus sign or a second dot', () => {
    expect(iconPathOf('M1-2L3.5.5')).toBe('M 1 -2 L 3.5 0.5')
  })

  it('reads every command of the grammar', () => {
    const d = 'M2 2 L4 4 H6 V8 C1 2 3 4 5 6 S1 2 3 4 Q1 2 3 4 T5 6 A2 2 0 0 1 4 4 Z'
    expect(iconPathOf(d)).toBe('M 2 2 L 4 4 H 6 V 8 C 1 2 3 4 5 6 S 1 2 3 4 Q 1 2 3 4 T 5 6 A 2 2 0 0 1 4 4 Z')
    expect(iconPathOf('m2 2 l4 4 h6 v8 c1 2 3 4 5 6 s1 2 3 4 q1 2 3 4 t5 6 a2 2 0 0 1 4 4 z')).toBe('m 2 2 l 4 4 h 6 v 8 c 1 2 3 4 5 6 s 1 2 3 4 q 1 2 3 4 t 5 6 a 2 2 0 0 1 4 4 z')
  })

  it('reads an arc whose flags run into the numbers after them', () => {
    expect(iconPathOf('M0 0a1 1 0 011 1')).toBe('M 0 0 a 1 1 0 0 1 1 1')
    expect(iconPathOf('M0 0A1 1 0 1 0 2 2')).toBe('M 0 0 A 1 1 0 1 0 2 2')
  })

  it('takes a path of exactly the most characters and refuses one more', () => {
    const body = 'L1 1'.repeat(1)
    const atLimit = `M0 0${' '.repeat(MAX_ICON_PATH - 4 - body.length)}${body}`
    expect(atLimit).toHaveLength(MAX_ICON_PATH)
    expect(iconPathOf(atLimit)).toBe('M 0 0 L 1 1')
    expect(iconPathOf(`${atLimit} `)).toBeUndefined()
  })

  it.each([
    ['empty', ''],
    ['only blanks', '   '],
    ['not text', 3],
    ['no moveto first', 'L1 1'],
    ['a command that is not SVG\'s', 'M0 0 X1 1'],
    ['an unknown letter', 'M0 0 e1'],
    ['an exponent', 'M1e1 2'],
    ['a plus sign', 'M+1 2'],
    ['too few numbers', 'M0 0 L1'],
    ['too few numbers in a group after the first', 'M0 0 L1 1 2'],
    ['numbers after a close', 'M0 0 L1 1 Z 2 2'],
    ['a number past the bound', 'M101 0'],
    ['a number past the bound, negative', 'M-101 0'],
    ['a huge number', 'M99999999999999999999999 0'],
    ['a rotation past the bound', 'M0 0 A1 1 361 0 0 1 1'],
    ['an arc flag that is not 0 or 1', 'M0 0 A1 1 0 2 0 1 1'],
    ['a stray character', 'M0 0 L1 1 #'],
    ['a url', 'M0 0 url(http://x)'],
    ['markup', 'M0 0 </path><script>'],
    ['a style', 'M0 0 L1 1;fill:red'],
    ['a letter beyond ASCII', 'M0 0 L1 1 é'],
    ['a name for a number', 'M0 0 Linfinity'],
    ['a dot with no digits', 'M. 0'],
    ['a lone minus', 'M- 0']
  ])('refuses a path with %s', (_why, d) => {
    expect(iconPathOf(d)).toBeUndefined()
  })

  it('takes a rotation up to 360 and a coordinate up to 100 and no more', () => {
    expect(iconPathOf('M100 -100 A1 1 360 0 0 1 1')).toBe('M 100 -100 A 1 1 360 0 0 1 1')
  })

  it('refuses a path past the character bound however it is made', () => {
    expect(iconPathOf(`M0 0 ${'L1 1 '.repeat(300)}`)).toBeUndefined()
  })
})
