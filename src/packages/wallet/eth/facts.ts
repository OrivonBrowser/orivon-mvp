// The facts the Ethereum Crypto says of a request: the browser's reading of the payload's bytes (the readers of `src/packages/coin-lib/eth/`, the same ones the browser rates a request with),
// written as the headline, rows and cautions `CRYPTO_RULES_0_2` answers. Every text keeps the bound the standard puts on it: a label past 40 characters is cut, and a caution past 64
// characters is cut to a chip with its whole text kept as a `Warning` row (a fifth caution is that row alone), so no word of the reading is lost to a bound. Pure.
import type { CryptoFacts } from '../../../wallet/crypto.js'
import { createEthDecoder } from '../../coin-lib/eth/eth-decoder.js'

const SEPARATOR = ' | '
const WARNING = 'Warning: '
const MAX_HEADLINE = 160
const MAX_LABEL = 40
const MAX_CHIP = 64
const MAX_CHIPS = 4
const MAX_ROWS = 80
/** The longest value of a row the standard carries: any message a wallet accepts is drawn whole within it. */
export const MAX_VALUE = 327_685

const decoder = createEthDecoder({})
const unescaped = (part: string): string => part.replaceAll('\\|', '|')
const cut = (text: string, max: number): string => text.length <= max ? text : `${text.slice(0, max - 3)}...`

/** The facts of `payload`, or null when it is no payload of the Ethereum Crypto. */
export function ethFacts (payload: Uint8Array): CryptoFacts | null {
  const line = decoder(payload)
  if (line === null) return null
  const [first = '', ...rest] = line.split(SEPARATOR).map(unescaped)
  const rows: { label: string, value: string }[] = []
  const chips: { kind: 'caution', text: string }[] = []
  for (const part of rest) {
    if (part.startsWith(WARNING)) {
      const text = part.slice(WARNING.length)
      const chip = chips.length < MAX_CHIPS
      if (chip) chips.push({ kind: 'caution', text: cut(text, MAX_CHIP) })
      if (!chip || text.length > MAX_CHIP) rows.push({ label: 'Warning', value: cut(text, MAX_VALUE) })
      continue
    }
    const at = part.indexOf(': ')
    rows.push(at > 0 ? { label: cut(part.slice(0, at), MAX_LABEL), value: cut(part.slice(at + 2), MAX_VALUE) } : { label: 'Detail', value: cut(part, MAX_VALUE) })
  }
  // What the title cannot hold is said in full above the rows: a router's steps are written nowhere else.
  if (first.length > MAX_HEADLINE) rows.unshift({ label: 'In full', value: cut(first, MAX_VALUE) })
  return { headline: cut(first, MAX_HEADLINE), rows: rows.slice(0, MAX_ROWS), chips }
}

/** `facts` under the dangers only the asking site makes worth saying: the dangers first, and what no longer fits the four chips kept whole as `Warning` rows. */
export function withDangers (facts: CryptoFacts, dangers: readonly string[]): CryptoFacts {
  if (dangers.length === 0) return facts
  const chips = [...dangers.map((text) => ({ kind: 'danger' as const, text: cut(text, MAX_CHIP) })), ...facts.chips]
  const over = chips.slice(MAX_CHIPS).map((chip) => ({ label: 'Warning', value: chip.text }))
  return { headline: facts.headline, rows: [...facts.rows, ...over].slice(0, MAX_ROWS), chips: chips.slice(0, MAX_CHIPS) }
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
  return { headline: facts.headline, rows: rows.slice(0, MAX_ROWS), chips }
}
