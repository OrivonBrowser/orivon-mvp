import { describe, expect, it } from 'vitest'
import { DARK_SURFACE, LIGHT_SURFACE, MAX_ICON_PATH, PLATE_TINTS, colourOf, iconPathOf, isMarkId, isReadable, markLabel, plainText, plateContrast } from '../mark-values.js'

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

  it('measures the plate at the tint it is given, and at the one at rest when it is given none', () => {
    expect(plateContrast('#000000', '#4a4a4a', LIGHT_SURFACE)).toBeCloseTo(5.23, 2)
    expect(plateContrast('#000000', '#4a4a4a', LIGHT_SURFACE, PLATE_TINTS[0])).toBeCloseTo(5.23, 2)
    expect(plateContrast('#000000', '#4a4a4a', LIGHT_SURFACE, PLATE_TINTS[1])).toBeCloseTo(4.19, 2)
  })

  it('does not depend on which of ink and plate is lighter', () => {
    expect(plateContrast('#22c55e', '#ffffff', '#2b2c31')).toBeGreaterThan(1)
    expect(plateContrast('#eab308', '#000000', '#ffffff')).toBeGreaterThan(10)
    expect(plateContrast('#eab308', '#ffffff', '#ffffff')).toBeLessThan(1.5)
  })
})

describe('isReadable', () => {
  it('needs 4.5:1 on the darkest light surface for the light ink and on the lightest dark surface for the dark ink', () => {
    expect(LIGHT_SURFACE).toBe('#e4e4eb')
    expect(DARK_SURFACE).toBe('#35294b')
    expect(isReadable('#22c55e', { light: '#14532d', dark: '#bbf7d0' })).toBe(true)
  })

  it('fails when either ink is too faint, though the other reads', () => {
    expect(isReadable('#22c55e', { light: '#86efac', dark: '#bbf7d0' })).toBe(false)
    expect(isReadable('#22c55e', { light: '#14532d', dark: '#15803d' })).toBe(false)
  })

  it('needs the ink to read under the pointer too, where the plate is drawn at a 22% tint', () => {
    // 5.23:1 at rest and 4.19:1 under the pointer, on the darkest light surface.
    expect(plateContrast('#000000', '#4a4a4a', LIGHT_SURFACE, PLATE_TINTS[0])).toBeGreaterThanOrEqual(4.5)
    expect(isReadable('#000000', { light: '#4a4a4a', dark: '#ffffff' })).toBe(false)
    // 5.54:1 at rest and 4.14:1 under the pointer, on the lightest dark surface.
    expect(plateContrast('#ffffff', '#cccccc', DARK_SURFACE, PLATE_TINTS[0])).toBeGreaterThanOrEqual(4.5)
    expect(isReadable('#ffffff', { light: '#000000', dark: '#cccccc' })).toBe(false)
    expect(isReadable('#000000', { light: '#2a2a2a', dark: '#ffffff' })).toBe(true)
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

  it('takes a path whose written-back form is exactly the most characters and refuses one more', () => {
    const atLimit = `M 0 0${' L 1 1'.repeat(168)} L 11.123 1`
    expect(atLimit).toHaveLength(MAX_ICON_PATH)
    expect(iconPathOf(atLimit)).toBe(atLimit)
    expect(iconPathOf(atLimit.replace('L 11.123', 'L -11.123'))).toBeUndefined()
    expect(iconPathOf(`${atLimit} Z`)).toBeUndefined()
  })

  it('bounds the form it writes back, not the form it was sent in', () => {
    // 1004 characters sent; written back with a space between every value it is 1505.
    const compact = `M0 0${'l1 1'.repeat(250)}`
    expect(compact.length).toBeLessThanOrEqual(MAX_ICON_PATH)
    expect(iconPathOf(compact)).toBeUndefined()
    // Over 1024 sent, 1019 written back: blanks and zeros that are not written back do not count.
    const padded = `M0 0${' '.repeat(200)}${'L1.000 1.000'.repeat(1)}${' L1 1'.repeat(168)}`
    expect(padded.length).toBeGreaterThan(MAX_ICON_PATH)
    expect(iconPathOf(padded)).toBe(`M 0 0 L 1 1${' L 1 1'.repeat(168)}`)
  })

  it('reads what it wrote back as the same path, for any path it takes, at any length', () => {
    let seed = 20261106
    const next = (bound: number): number => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * bound)
    }
    const commands = ['L', 'l', 'H', 'h', 'V', 'v', 'C', 'c', 'S', 's', 'Q', 'q', 'T', 't', 'Z']
    const arity: Record<string, number> = { L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, Z: 0 }
    let taken = 0
    let refused = 0
    for (let round = 0; round < 400; round++) {
      let d = `M${String(next(100))} ${String(next(100))}`
      const length = 1 + next(260)
      for (let k = 0; k < length; k++) {
        const command = commands[next(commands.length)] ?? 'Z'
        const numbers = Array.from({ length: arity[command.toUpperCase()] ?? 0 }, () => (next(3) === 0 ? `-${String(next(100))}` : String(next(100))))
        d += `${command}${numbers.join(next(2) === 0 ? ' ' : ',')}${next(4) === 0 ? ' ' : ''}`
      }
      const once = iconPathOf(d)
      if (once === undefined) { refused++; continue }
      taken++
      expect(once.length).toBeLessThanOrEqual(MAX_ICON_PATH)
      expect(iconPathOf(once)).toBe(once)
    }
    expect(taken).toBeGreaterThan(40)
    expect(refused).toBeGreaterThan(40)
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
    expect(iconPathOf(`M0 0${' '.repeat(2 * MAX_ICON_PATH)}L1 1`)).toBeUndefined()
  })
})
