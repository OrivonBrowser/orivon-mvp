// The characters that draw as nothing or as a blank, so that text made of them can hide the words around it or push them out of sight.
// Every place that shows text a site or an Account chose builds the class it needs from this one definition, and spells the characters
// the same way: a decoder's line, the confirmation sheet's cleaning and every one-line name a decision is read from spell them, and an
// Account's label strips them.

/**
 * The body of a regular-expression class (for the `u` flag): control (Cc), format (Cf: zero-width and bidirectional marks), line and paragraph
 * separators (Zl, Zp), private-use and unassigned code points (Co, Cn: a font may draw them as nothing), the characters that draw as nothing
 * whatever their category (Default_Ignorable_Code_Point: U+034F, the variation selectors, and the Hangul fillers U+115F, U+1160, U+3164 and
 * U+FFA0, which a text shaper still draws with a width), and the Braille blank U+2800, a symbol that draws as an empty cell. White space is not
 * here: the Unicode White_Space characters are the ones `\s` names.
 */
export const HIDDEN_CHARACTERS = String.raw`\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\u2800`

/** The body of a class (for the `u` flag) of the variation selectors, U+FE00-U+FE0F and U+E0100-U+E01EF: a reader that lets an emoji's presentation through removes these before `hasHidden`. */
export const VARIATION_SELECTORS = String.raw`\uFE00-\uFE0F\u{E0100}-\u{E01EF}`

/** The breaks of a line and the tab: a reader draws each as a space, and spells every other hidden character. */
export const LINE_BREAKS = /[\n\r\t\u0085\u2028\u2029]/gu

const EACH = new RegExp(`[${HIDDEN_CHARACTERS}]`, 'gu')
const ANY = new RegExp(`[${HIDDEN_CHARACTERS}]`, 'u')

/** A run of combining marks past the third, which draw far outside the letter they sit on: `$1` keeps the first three. */
export const MARK_RUN = /(\p{M}{3})\p{M}+/gu

/** The end of a text cut inside a spelling (`\u{28`, or just `\`), which would read as a different character. */
export const TORN_SPELLING = /\\(?:u(?:\{[0-9a-f]*)?)?$/

/** Each spelling `spellHidden` writes. */
export const SPELLING = /\\u\{[0-9a-f]+\}/g

/** `text` with every hidden character written as `\u{...}`, so it shows as what it is. The escape is plain ASCII: spelling a spelled text changes nothing. */
export function spellHidden (text: string): string {
  return text.replace(EACH, (char) => `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`)
}

/** Whether `text` holds a character that draws as nothing or as a blank. */
export function hasHidden (text: string): boolean {
  return ANY.test(text)
}

/** One character as it is drawn inside double quotes: a quote and a backslash with a backslash before them, a hidden character spelled. */
export function spellQuoted (char: string): string {
  return char === '\\' || char === '"' ? `\\${char}` : spellHidden(char)
}

/**
 * The start of `text` as it is drawn, stopping before the drawing would pass `max` characters: a hidden character takes the several characters of
 * its `\u{...}` spelling, so the cut counts what is shown, not what was sent, and never falls inside an escape. `write` gives what is drawn for one
 * character (the spelling of a hidden one unless it says otherwise).
 */
export function clipDrawn (text: string, max: number, write: (char: string) => string = spellHidden): { text: string, cut: boolean } {
  let out = ''
  for (const char of text) {
    const piece = write(char)
    if (out.length + piece.length > max) return { text: out, cut: true }
    out += piece
  }
  return { text: out, cut: false }
}

/**
 * One line of text a site, an Account or a provider chose, as a person reads it before a decision: a line break or a tab becomes a space, every
 * hidden character is spelled and never dropped, runs of white space shrink to one space, and a line over `max` characters (counted as drawn) is cut
 * on a whole character and never inside a spelling, then ends in `ending`, which counts toward `max`.
 */
export function drawnLine (text: string, max: number, ending = '...'): string {
  const flat = spellHidden(text.replace(LINE_BREAKS, ' ')).replace(/\s+/gu, ' ').trim()
  const chars = [...flat]
  return chars.length <= max ? flat : `${chars.slice(0, Math.max(0, max - ending.length)).join('').replace(TORN_SPELLING, '').trimEnd()}${ending}`
}
