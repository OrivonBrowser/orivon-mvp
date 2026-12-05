// One reading of a name for every check that asks whether a person would take it for another: the name of the browser, a built-in source, a package the build ships. Unicode's
// table (`confusables.ts`) reads the characters of other scripts and the capital I; this adds the pairs and characters of plain ASCII that a font draws alike, which that table
// leaves out because each is a valid letter or digit. The reading is of a whole name: a name that only contains another is nobody's lookalike. Pure.
import { skeletonOf } from './confusables.js'

/**
 * What a font draws alike in plain ASCII, once case is folded and only letters and digits are left: each row is the spellings that are read as one, longest first, and what they read as.
 * "Orlvon" is "Orivon" (l, i, 1 and the bar), "N0str" is "Nostr" (0 and o), "Bltcoin" is "Bitcoin", "rnoney" is "money" (rn and m), "vvallet" is "wallet" (vv and w).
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
