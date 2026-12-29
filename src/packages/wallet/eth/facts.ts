// The facts the Ethereum Crypto says of a request: the browser's reading of the payload's bytes (the readers of `src/packages/coin-lib/eth/`, the same ones the browser rates a request with),
// written as the headline, rows and cautions `CRYPTO_RULES_0_2` answers. Every text keeps the bound the standard puts on it: a label past 40 characters is cut, and a caution past 64
// characters is cut to a chip with its whole text kept as a `Warning` row (a fifth caution is that row alone), so no word of the reading is lost to a bound. Pure.
import type { CryptoFacts } from '../../../wallet/crypto.js'
import { readEthPayload } from '../../coin-lib/eth/eth-decoder.js'

const MAX_HEADLINE = 160
const MAX_LABEL = 40
const MAX_CHIP = 64
const MAX_CHIPS = 4
const MAX_ROWS = 80
/** The longest value of a row the standard carries: any message a wallet accepts is drawn whole within it. */
export const MAX_VALUE = 327_685

const cut = (text: string, max: number): string => text.length <= max ? text : `${text.slice(0, max - 3)}...`

/** `rows`, the last one a count of what was left out when there are more than the standard carries. */
function bounded (rows: CryptoFacts['rows']): CryptoFacts['rows'] {
  if (rows.length <= MAX_ROWS) return rows
  return [...rows.slice(0, MAX_ROWS - 1), { label: 'Not shown', value: `${(rows.length - MAX_ROWS + 1).toString()} more lines of this request` }]
}

/** The facts of `payload`, or null when it is no payload of the Ethereum Crypto. Built from the reading itself, so no row is dropped to fit a line. */
export function ethFacts (payload: Uint8Array): CryptoFacts | null {
  const reading = readEthPayload(payload)
  if (reading === null) return null
  const { rows: warned, chips } = withCautions({ headline: '', rows: [], chips: [] }, reading.warnings)
  // A headline past the sheet's bound is said whole as a row too, so what was cut off it is still read.
  const full = reading.headline.length > MAX_HEADLINE ? [{ label: 'In full', value: reading.headline }] : []
  const rows = [...warned, ...full, ...reading.rows.map((row) => ({ label: cut(row.label, MAX_LABEL), value: cut(row.value, MAX_VALUE) }))]
  return { headline: cut(reading.headline, MAX_HEADLINE), rows: bounded(rows), chips }
}

/** `facts` under the dangers only the asking site makes worth saying: the dangers first, and what no longer fits the four chips kept whole as `Warning` rows. */
export function withDangers (facts: CryptoFacts, dangers: readonly string[]): CryptoFacts {
  if (dangers.length === 0) return facts
  const chips = [...dangers.map((text) => ({ kind: 'danger' as const, text: cut(text, MAX_CHIP) })), ...facts.chips]
  const over = chips.slice(MAX_CHIPS).map((chip) => ({ label: 'Warning', value: chip.text }))
  return { headline: facts.headline, rows: bounded([...facts.rows, ...over]), chips: chips.slice(0, MAX_CHIPS) }
}

/** `facts` with `cautions` after the ones it has, each cut to a chip as the reading's own are: a text past the chip's bound, or past the four chips, is kept whole as a `Warning` row. */
export function withCautions (facts: CryptoFacts, cautions: readonly string[]): CryptoFacts {
  const chips = [...facts.chips]
  const rows = [...facts.rows]
  for (const text of cautions) {
    const chip = chips.length < MAX_CHIPS
    if (chip) chips.push({ kind: 'caution', text: cut(text, MAX_CHIP) })
    if (!chip || text.length > MAX_CHIP) rows.push({ label: 'Warning', value: text })
  }
  return { headline: facts.headline, rows: bounded(rows), chips }
}
