// The facts the Ethereum Crypto says of a request: the browser's reading of the payload's bytes (the readers of `src/wallet/eth/`, the same ones the browser rates a request with),
// written as the headline, rows and cautions `CRYPTO_RULES_0_2` answers. Every text keeps the bound the standard puts on it: a label past 40 characters is cut, and a caution past 64
// characters is cut to a chip with its whole text kept as a `Warning` row (a fifth caution is that row alone), so no word of the reading is lost to a bound. Pure.
import type { CryptoFacts } from '../../../wallet/crypto.js'
import { createEthDecoder } from '../../../wallet/eth/eth-decoder.js'

const SEPARATOR = ' | '
const WARNING = 'Warning: '
const MAX_HEADLINE = 160
const MAX_LABEL = 40
const MAX_CHIP = 64
const MAX_CHIPS = 4
const MAX_ROWS = 80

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
      if (!chip || text.length > MAX_CHIP) rows.push({ label: 'Warning', value: text })
      continue
    }
    const at = part.indexOf(': ')
    rows.push(at > 0 ? { label: cut(part.slice(0, at), MAX_LABEL), value: part.slice(at + 2) } : { label: 'Detail', value: part })
  }
  return { headline: cut(first, MAX_HEADLINE), rows: rows.slice(0, MAX_ROWS), chips }
}
