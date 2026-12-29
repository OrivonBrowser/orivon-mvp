// One reading of a name for every check that asks whether a person would take it for another: the name of the browser, a built-in source, a package the build ships. Unicode's
// table (`confusables.ts`) reads the characters of other scripts and the capital I; this adds the pairs and characters of plain ASCII that a font draws alike, which that table
// leaves out because each is a valid letter or digit. The reading is of a whole name: a name that only contains another is nobody's lookalike. Pure.
import { skeletonOf } from './confusables.js'

/**
 * What a font draws alike in plain ASCII, once case is folded and only letters and digits are left: each row is the spellings that are read as one, longest first, and what they read as.
 * "Orlvon" is "Orivon" (l, i, 1 and the bar), "N0va" is "Nova" (0 and o), "Bltmap" is "Bitmap", "rnoney" is "money" (rn and m), "vvallet" is "wallet" (vv and w).
 */
const ASCII_LOOKALIKES: ReadonlyArray<readonly [readonly string[], string]> = [
  [['rn'], 'm'],
  [['vv'], 'w'],
  [['i', 'l', '1', '|'], 'l'],
  [['0'], 'o']
]

const FOLD: ReadonlyArray<readonly [RegExp, string]> = ASCII_LOOKALIKES.map(([spellings, reads]) => [new RegExp(spellings.map((each) => each.replace(/[|]/g, '\\|')).join('|'), 'g'), reads])

/** `key` (lower case) with each spelling of the table read as the one it stands for. */
export function asciiLookalikeFold (key: string): string {
  return FOLD.reduce((text, [spelling, reads]) => text.replace(spelling, reads), key)
}

/**
 * The key two names that look alike share: the skeleton of `text` by Unicode's table, in lower case, cut to letters and digits, then read by the ASCII table above. `text` is read as it
 * is given, so a caller that wants both the typed case and the folded one (the table is case-sensitive: a capital I is an l) asks for both.
 */
export function lookalikeKey (text: string): string {
  return asciiLookalikeFold(skeletonOf(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''))
}

/** A modifier letter, or an ordinal indicator: a raised letter that compatibility folding spells as a plain one. */
const RAISED_LETTER = /[\p{Lm}\u00aa\u00ba]/u

/** A symbol, a punctuation mark or a space. */
const SYMBOL_OR_SPACE = /[\p{S}\p{P}\p{Z}]/u

const lettersIn = (text: string): number => text.match(/\p{L}/gu)?.length ?? 0

/**
 * `text` with each mark that compatibility folding would spell out in letters made a space. "Ledger" and a trade mark sign fold to "LedgerTM", and a raised "M" to "M",
 * so folded first they stick to the word before them and make another one. A symbol that folds to one letter (a circled "H") is that letter, and
 * one that folds to a symbol or a space (a full-width bar to "|") stays for the table of lookalikes to read.
 */
export function cutAtMarks (text: string): string {
  return Array.from(text, (char) => {
    const raised = RAISED_LETTER.test(char)
    if (!raised && !SYMBOL_OR_SPACE.test(char)) return char
    const folded = char.normalize('NFKC')
    return folded !== char && lettersIn(folded) >= (raised ? 1 : 2) ? ' ' : char
  }).join('')
}
