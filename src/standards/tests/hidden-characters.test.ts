import { describe, expect, it } from 'vitest'
import { clipDrawn, drawnLine, HIDDEN_CHARACTERS, SPELLING, TORN_SPELLING, VARIATION_SELECTORS, hasHidden, spellHidden, spellQuoted } from '../decoders/hidden-characters.js'

const hidden = new RegExp(`[${HIDDEN_CHARACTERS}]`, 'u')
const named = (points: readonly number[]): Array<readonly [string, string]> => points.map((point) => [String.fromCodePoint(point), `U+${point.toString(16)}`] as const)

describe('the characters that draw as nothing or as a blank', () => {
  it('names control, format, separator, default-ignorable and Braille blank characters', () => {
    // NUL, BEL, a C1 control, soft hyphen, grapheme joiner, Arabic letter mark, Hangul fillers, Mongolian vowel separator, zero-width and
    // bidirectional marks, line and paragraph separators, word joiner, isolates, Braille blank, Hangul filler, variation selectors, BOM,
    // halfwidth Hangul filler, a tag and a variation selector of the supplement, private-use code points of the basic plane and the last planes,
    // and unassigned ones (U+0378, U+FFFF).
    for (const [character, name] of named([0x0, 0x7, 0x9f, 0xad, 0x34f, 0x61c, 0x115f, 0x1160, 0x180e, 0x200b, 0x200d, 0x200e, 0x202e, 0x2028, 0x2029, 0x2060, 0x2066, 0x2800, 0x3164, 0xfe00, 0xfe0f, 0xfeff, 0xffa0, 0xe0001, 0xe0100, 0xe000, 0xf8ff, 0xffff, 0x378, 0xf0000, 0x10ffff])) {
      expect(hidden.test(character), name).toBe(true)
    }
  })

  it('leaves what is read: letters, digits, punctuation and the white space that a run of collapses to one', () => {
    // a, Z, 0, a full stop, a double quote, a backslash, a space, a no-break space, an em space, an ideographic space, e acute, a CJK letter, a key emoji.
    for (const [character, name] of named([0x61, 0x5a, 0x30, 0x2e, 0x22, 0x5c, 0x20, 0xa0, 0x2003, 0x3000, 0xe9, 0x4e2d, 0x1f511])) {
      expect(hidden.test(character), name).toBe(false)
    }
  })
})

describe('the variation selectors', () => {
  const selector = new RegExp(`[${VARIATION_SELECTORS}]`, 'u')
  const points = [...Array.from({ length: 16 }, (_, i) => 0xfe00 + i), ...Array.from({ length: 240 }, (_, i) => 0xe0100 + i)]

  it('name U+FE00-U+FE0F and U+E0100-U+E01EF and no neighbour', () => {
    for (const [character, name] of named(points)) expect(selector.test(character), name).toBe(true)
    for (const [character, name] of named([0xfdff, 0xfe10, 0xe00ff, 0xe01f0, 0xe0001, 0x200d, 0x2800, 0x3164])) expect(selector.test(character), name).toBe(false)
  })

  it('stay hidden characters: the definition still spells and finds them', () => {
    for (const [character, name] of named(points)) {
      expect(hasHidden(character), name).toBe(true)
      expect(spellHidden(character), name).toMatch(SPELLING)
    }
  })
})

describe('spelling the characters that draw as nothing or as a blank', () => {
  const blank = String.fromCodePoint(0x2800)

  it('writes each as its code point in braces, in lower case, and leaves what is read alone', () => {
    expect(spellHidden(`a${blank}b\u3164c\u202Ed`)).toBe('a\\u{2800}b\\u{3164}c\\u{202e}d')
    expect(spellHidden(`${String.fromCodePoint(0x10ffff)}`)).toBe('\\u{10ffff}')
    expect(spellHidden('plain text, a \u00e9 and \u4e2d')).toBe('plain text, a \u00e9 and \u4e2d')
  })

  it('writes plain ASCII, so spelling a spelled text changes nothing', () => {
    const once = spellHidden(`x${blank}y${String.fromCodePoint(0xfe0f)}z`)
    expect(once).toMatch(/^[\x20-\x7e]*$/)
    expect(spellHidden(once)).toBe(once)
    expect(hasHidden(once)).toBe(false)
  })

  it('says whether a text holds one', () => {
    expect(hasHidden(`pay${blank}`)).toBe(true)
    expect(hasHidden('pay now')).toBe(false)
    expect(hasHidden('')).toBe(false)
  })

  it('escapes a quote and a backslash inside double quotes, and spells the rest', () => {
    expect(spellQuoted('"')).toBe('\\"')
    expect(spellQuoted('\\')).toBe('\\\\')
    expect(spellQuoted(blank)).toBe('\\u{2800}')
    expect(spellQuoted('a')).toBe('a')
  })

  it('cuts by what is drawn, never inside an escape, and says when it cut', () => {
    expect(clipDrawn('abc', 10)).toEqual({ text: 'abc', cut: false })
    expect(clipDrawn('abcdef', 4)).toEqual({ text: 'abcd', cut: true })
    expect(clipDrawn(`a${blank}${blank}`, 9)).toEqual({ text: 'a\\u{2800}', cut: true })
    expect(clipDrawn(`a${blank}`, 9)).toEqual({ text: 'a\\u{2800}', cut: false })
    expect(clipDrawn(blank.repeat(20_000), 100).text).toBe('\\u{2800}'.repeat(12))
    expect(clipDrawn('a"b', 5, spellQuoted)).toEqual({ text: 'a\\"b', cut: false })
  })
})

describe('the patterns that recognise a spelling', () => {
  it('match what spellHidden writes and a cut of it', () => {
    const spelled = spellHidden('\u2800')
    expect(spelled.replace(SPELLING, '')).toBe('')
    for (let cut = 1; cut < spelled.length; cut += 1) expect(TORN_SPELLING.test(spelled.slice(0, cut)), spelled.slice(0, cut)).toBe(true)
    expect(TORN_SPELLING.test(spelled)).toBe(false)
  })
})

describe('one line a person reads before a decision', () => {
  it('spells U+2800, U+3164 and a bidirectional mark, draws a break or a tab as a space and shrinks runs of white space', () => {
    expect(drawnLine('pay\u2800now', 40)).toBe('pay\\u{2800}now')
    expect(drawnLine('pay\u3164now', 40)).toBe('pay\\u{3164}now')
    expect(drawnLine('pay\u202e 5\u200f', 40)).toBe('pay\\u{202e} 5\\u{200f}')
    expect(drawnLine(' a\n\t b\u2028\u2029c  d ', 40)).toBe('a b c d')
  })

  it('cuts by what is drawn, on a whole spelling, and ends in the ending that counts toward the length', () => {
    expect(drawnLine('abcdefghij', 8)).toBe('abcde...')
    expect(drawnLine('abcdefghij', 8, '\u2026')).toBe('abcdefg\u2026')
    expect(drawnLine('a\u2800\u2800\u2800', 20)).toBe('a\\u{2800}\\u{2800}...')
    expect(drawnLine('a\u2800\u2800\u2800', 20).length).toBeLessThanOrEqual(20)
    expect(drawnLine('\u2800'.repeat(5000), 30)).toBe('\\u{2800}\\u{2800}\\u{2800}...')
    expect(drawnLine('abcdefghij', 10)).toBe('abcdefghij')
  })

  it('writes plain ASCII for what it spells, so drawing a drawn line changes nothing', () => {
    const once = drawnLine('a\u2800\u202eb\u3164', 40)
    expect(drawnLine(once, 40)).toBe(once)
  })
})
