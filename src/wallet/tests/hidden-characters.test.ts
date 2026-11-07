import { describe, expect, it } from 'vitest'
import { HIDDEN_CHARACTERS } from '../hidden-characters.js'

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
