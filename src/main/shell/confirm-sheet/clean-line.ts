import { LINE_BREAKS, MARK_RUN, TORN_SPELLING, spellHidden } from '../../../standards/decoders/hidden-characters.js'

/**
 * One line of text a payload or a decoder wrote: line breaks become a space, every character that draws as nothing or as a blank
 * (control, format and bidirectional marks, the variation selectors, the Hangul fillers, the Braille blank) is spelled as `\u{...}` and never
 * dropped, so padding made of them shows as what it is wherever a reader forgot to spell it, runs of white space and of combining marks shrink,
 * and the length is capped. A value that holds a line reading 'Low risk' stays one line inside the payload style.
 */
export function cleanLine (text: unknown, max: number): string {
  if (typeof text !== 'string') return ''
  const flat = spellHidden(text.replace(LINE_BREAKS, ' ')).replace(MARK_RUN, '$1').replace(/\s+/gu, ' ').trim()
  const chars = [...flat]
  return chars.length <= max ? flat : `${chars.slice(0, max - 3).join('').replace(TORN_SPELLING, '')}...`
}
