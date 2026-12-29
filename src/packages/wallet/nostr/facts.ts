// The facts the Nostr Crypto says of a request: the browser's reading of the event's bytes (the decoder of `src/packages/coin-lib/nostr/`, the same one the browser rates a request with), written as the headline
// and rows `CRYPTO_RULES_0_2` answers. The decoder writes sentences: the first is the headline, and every later word goes into rows of `Details`, cut where the standard's bounds fall (a headline of 160
// characters, a row of 200, twelve rows) and never inside a spelled character, so no word of the reading is lost to a bound. With `cautions`, what a login lets its holder do, a delegation, a date that is not now and a text drawn only in part are
// cautions, said there and not again among the details: one past 64 characters is cut to a chip with its whole text kept as a `Warning` row. Pure.
import { TORN_SPELLING } from '../../../standards/decoders/hidden-characters.js'
import type { CryptoFacts } from '../../../wallet/crypto.js'
import { nostrLine, nostrReadingWarnings, SHEET_TEXT_CHARS } from '../../coin-lib/nostr/nostr-decoder.js'

const MAX_HEADLINE = 160
const MAX_ROW = 200
const MAX_ROWS = 12
const MAX_CHIP = 64
const MAX_CHIPS = 4

/** The start of `text` up to `max` characters, cut at a space when one is near and never inside a spelled character, and what is left of it. */
function chunk (text: string, max: number): [string, string] {
  if (text.length <= max) return [text, '']
  const space = text.lastIndexOf(' ', max)
  const torn = space > max / 2 ? null : TORN_SPELLING.exec(text.slice(0, max))
  const at = space > max / 2 ? space : torn !== null && torn.index > 0 ? torn.index : max
  return [text.slice(0, at).trimEnd(), text.slice(at).trimStart()]
}

/** The facts of `payload`, or null when it is no event and no private-message call. */
export function nostrFacts (payload: Uint8Array, cautions = false): CryptoFacts | null {
  const now = Date.now()
  const line = nostrLine(payload, SHEET_TEXT_CHARS, now)
  if (line === null) return null
  const end = line.indexOf('. ')
  const [first, later] = end === -1 ? [line, ''] : [line.slice(0, end + 1), line.slice(end + 2)]
  const [headline, overflow] = chunk(first, MAX_HEADLINE)
  const rows: { label: string, value: string }[] = []
  const chips: { kind: 'caution', text: string }[] = []
  const warnings = cautions ? nostrReadingWarnings(payload, now).slice(0, MAX_CHIPS) : []
  // A sentence said as a caution is not said again among the details: its first place in the line is the browser's own reading, ahead of anything the page wrote.
  let said = later
  for (const text of warnings) said = said.replace(`${text}.`, '').replace(/ {2,}/, ' ').trim()
  for (const text of warnings) {
    chips.push({ kind: 'caution', text: text.length <= MAX_CHIP ? text : `${text.slice(0, MAX_CHIP - 3)}...` })
    if (text.length > MAX_CHIP) rows.push({ label: 'Warning', value: text })
  }
  for (let left = [overflow, said].filter((part) => part !== '').join(' '); left !== '' && rows.length < MAX_ROWS;) {
    const [piece, remaining] = chunk(left, MAX_ROW)
    rows.push({ label: 'Details', value: piece })
    left = remaining
  }
  return { headline, rows, chips }
}
