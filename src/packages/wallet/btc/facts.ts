// The facts the Bitcoin Crypto says of a request: the browser's reading of the payload's bytes (the decoder of `src/packages/coin-lib/btc/`, the same one the browser rates a request with), written as
// the headline, rows and cautions `CRYPTO_RULES_0_2` answers. Which outputs are the person's own is read from the keys the wallet pinned for the request, which the wallet hands the Crypto
// with the request, and never from the transaction's own claims; with no key given every output is shown as a payment. Every text keeps the bound the standard puts on it: a caution past 64
// characters is cut to a chip with its whole text kept as a `Warning` row, so no word of the reading is lost to a bound. Pure.
import { hex } from '@scure/base'
import type { AnsweredKey, CryptoFacts } from '../../../wallet/crypto.js'
import type { BtcNetwork } from '../../coin-lib/btc/btc-address.js'
import { createBtcDecoder, readBtcMessage } from '../../coin-lib/btc/btc-decoder.js'
import { hasPsbtMagic } from '../../coin-lib/btc/psbt-inspect.js'
import { TORN_SPELLING } from '../../../standards/decoders/hidden-characters.js'
import { collectibleSpends } from './collectibles.js'
import { ownedScripts } from './own.js'

const WARNING = 'Warning: '
const MAX_HEADLINE = 160
const MAX_ROW = 200
const MAX_ROWS = 12
const MAX_CHIP = 64
const MAX_CHIPS = 4
const NETWORKS: readonly string[] = ['mainnet', 'testnet', 'regtest']

const cut = (text: string, max: number): string => text.length <= max ? text : `${text.slice(0, max - 3)}...`

/** The start of `text` up to `max` characters, cut at a space when one is near and never inside a spelled character, and what is left of it. */
function chunk (text: string, max: number): [string, string] {
  if (text.length <= max) return [text, '']
  const space = text.lastIndexOf(' ', max)
  const torn = space > max / 2 ? null : TORN_SPELLING.exec(text.slice(0, max))
  const at = space > max / 2 ? space : torn !== null && torn.index > 0 ? torn.index : max
  return [text.slice(0, at).trimEnd(), text.slice(at).trimStart()]
}

/** A message request: the message whole in one row, which the sheet scrolls, and a caution when it is long. */
function messageFacts (payload: Uint8Array): CryptoFacts | null {
  const found = readBtcMessage(payload)
  if (found === null) return null
  const [headline, overflow] = chunk(found.headline, MAX_HEADLINE)
  const rows = [{ label: 'Details', value: [overflow, found.subject, 'This moves no coins.'].filter((part) => part !== '').join(' ') }]
  return { headline, rows, chips: found.caution === undefined ? [] : [{ kind: 'caution', text: cut(found.caution, MAX_CHIP) }] }
}

/** The facts of `payload` for a request on `network` (mainnet when it names none the build knows), or null when it is no payload of the Bitcoin Crypto. */
export function btcFacts (payload: Uint8Array, network: string | undefined, keys: readonly AnsweredKey[]): CryptoFacts | null {
  if (!hasPsbtMagic(payload)) return messageFacts(payload)
  const owned = ownedScripts(keys)
  const line = createBtcDecoder({ ...(network !== undefined && NETWORKS.includes(network) ? { network: network as BtcNetwork } : {}), owns: (script) => owned.has(hex.encode(script)) })(payload)
  if (line === null) return null
  const chips: { kind: 'caution', text: string }[] = []
  const rows: { label: string, value: string }[] = []
  // First, so that no other line of the reading takes its place.
  const moved = collectibleSpends(payload, network !== undefined && NETWORKS.includes(network) ? network as BtcNetwork : undefined, keys)
  const [spent] = moved
  if (spent !== undefined) {
    chips.push({ kind: 'caution', text: 'A collectible on your Taproot address may move too' })
    const more = moved.length > 1 ? ` and ${String(moved.length - 1)} more` : ''
    rows.push({ label: 'Warning', value: cut(`Spends coin ${spent.outpoint.slice(0, 12)}...${spent.outpoint.slice(64)}${more} from ${spent.address}. A collectible kept on it moves with it.`, MAX_ROW) })
  }
  const said = new Set<string>()
  let rest = line
  while (rest.startsWith(WARNING)) {
    const end = rest.indexOf('. ')
    const sentence = end === -1 ? rest.replace(/\.$/, '') : rest.slice(0, end)
    const text = sentence.slice(WARNING.length)
    // Two of the reader's lines may flag one thing, a fee by its rate and by its share; it is cautioned of once.
    if (!said.has(text)) {
      said.add(text)
      const chip = chips.length < MAX_CHIPS
      if (chip) chips.push({ kind: 'caution', text: cut(text, MAX_CHIP) })
      if (!chip || text.length > MAX_CHIP) rows.push({ label: 'Warning', value: text })
    }
    rest = end === -1 ? '' : rest.slice(end + 2)
  }
  const end = rest.indexOf('. ')
  const [first, later] = end === -1 ? [rest, ''] : [rest.slice(0, end + 1), rest.slice(end + 2)]
  const [headline, overflow] = chunk(first, MAX_HEADLINE)
  for (let left = [overflow, later].filter((part) => part !== '').join(' '); left !== '' && rows.length < MAX_ROWS;) {
    const [piece, remaining] = chunk(left, MAX_ROW)
    rows.push({ label: 'Details', value: piece })
    left = remaining
  }
  return { headline, rows, chips }
}
