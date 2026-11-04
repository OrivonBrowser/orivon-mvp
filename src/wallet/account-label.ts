// What the person reads for an Account's account: the name the Account chose for it, made safe to put beside the browser's own words.
// A label is self-asserted, so it is shown stripped of control, format and bidirectional characters, bounded, without the brackets a
// line of the browser's adds its own, and never as a name the browser keeps for itself ("this computer", the built-in's `Main account`).

export const MAX_LABEL_CHARS = 40
export const FALLBACK_LABEL = 'Account'
/** The label of the built-in Account's first account: no other Account is shown under it. */
export const BUILT_IN_LABEL = 'Main account'

// Control (Cc), format (Cf: zero-width and bidirectional marks), line and paragraph separators (Zl, Zp), the characters that draw as
// nothing whatever their category (U+034F, variation selectors, Hangul fillers), and the brackets.
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}()[\]{}]/gu

/** The text with no character that could hide what follows it or pass for the browser's own mark, one space between words, or '' for nothing. */
function stripped (text: string): string {
  return text.normalize('NFKC').replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim()
}

// Letters of other scripts and small capitals, and the digit zero, that draw like the Latin letters of the two reserved names. A reserved
// name is compared as it looks, not as it is spelt, so a Cyrillic a in `Main account` does not make it another name. The table covers the
// letters those names are written with and is not a general skeleton: whatever else a label does, the places that show it also show
// whose Account it is (`accountName`). Written as escapes, so that a look-alike in this file is never mistaken for the letter it copies.
const LOOKALIKES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries({
  a: '\u0430\u0251\u03B1\u1D00',
  c: '\u0441\u03F2\u1D04',
  e: '\u0435\u1D07',
  h: '\u04BB\u029C',
  i: '\u0456\u0131\u03B9\u026A',
  m: '\u043C\u1D0D',
  n: '\u043F\u03B7\u0274',
  o: '0\u043E\u03BF\u1D0F',
  p: '\u0440\u03C1\u1D18',
  r: '\u0433\u0280',
  s: '\u0455\uA731',
  t: '\u0442\u03C4\u1D1B',
  u: '\u03C5\u1D1C'
}).flatMap(([latin, others]) => [...others].map((other) => [other, latin] as const)))

/** The text with spaces and case taken out and look-alike letters read as the Latin ones, as a reserved name is compared. */
const folded = (text: string): string => [...stripped(text).toLowerCase().normalize('NFD').replace(/[\s\p{P}\p{S}\p{M}]/gu, '')].map((letter) => LOOKALIKES[letter] ?? letter).join('')

const RESERVED = [folded('this computer'), folded(BUILT_IN_LABEL)]

/** Whether the label says, or reads as, a name the browser keeps for its own Account. */
export function isReservedLabel (label: string): boolean {
  const key = folded(label)
  return RESERVED.some((name) => key.includes(name))
}

/** A label to show for an Account's account: `label` cleaned and cut, or `fallback` when nothing is left or the label is reserved. */
export function cleanAccountLabel (label: unknown, fallback: string = FALLBACK_LABEL): string {
  if (typeof label !== 'string') return fallback
  const text = [...stripped(label.slice(0, MAX_LABEL_CHARS * 4))].slice(0, MAX_LABEL_CHARS).join('').trim()
  return text === '' || isReservedLabel(text) ? fallback : text
}
