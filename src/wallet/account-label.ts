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

/** The text with spaces and case taken out, as a reserved name is compared. */
const folded = (text: string): string => stripped(text).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')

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
