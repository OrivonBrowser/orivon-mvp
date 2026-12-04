// The Address lists the Bitcoin code ships: native segwit (BIP-84) as the default and taproot (BIP-86), each for
// mainnet, testnet and regtest. A list is a path template and the `format` the Crypto reads to pick the encoding.
import type { DerivationListInfo } from '../address-list.js'
import type { BtcNetwork } from './btc-address.js'
import { PURPOSE_OF_KIND, coinOf } from './btc-paths.js'

export const BTC_CODE = 'BTC_0_1'

export type BtcKind = 'p2wpkh' | 'p2tr'

export interface BtcFormat {
  readonly kind: BtcKind
  readonly network: BtcNetwork
}

/** `p2wpkh` for mainnet, `p2tr-regtest` for a taproot list on regtest. */
export function formatText (format: BtcFormat): string {
  return format.network === 'mainnet' ? format.kind : `${format.kind}-${format.network}`
}

export function parseFormat (text: string | undefined): BtcFormat | null {
  if (text === undefined) return null
  const [kind, network, ...extra] = text.split('-')
  if ((kind !== 'p2wpkh' && kind !== 'p2tr') || extra.length > 0) return null
  if (network === undefined) return { kind, network: 'mainnet' }
  return network === 'testnet' || network === 'regtest' ? { kind, network } : null
}

interface ListShape extends BtcFormat {
  readonly key: string
  readonly label: string
}

const SHAPES: readonly ListShape[] = [
  { key: 'btc-bip84', label: 'Bitcoin Native SegWit (bc1q)', kind: 'p2wpkh', network: 'mainnet' },
  { key: 'btc-bip86', label: 'Bitcoin Taproot (bc1p)', kind: 'p2tr', network: 'mainnet' },
  { key: 'btc-bip84-testnet', label: 'Bitcoin Testnet Native SegWit (tb1q)', kind: 'p2wpkh', network: 'testnet' },
  { key: 'btc-bip86-testnet', label: 'Bitcoin Testnet Taproot (tb1p)', kind: 'p2tr', network: 'testnet' },
  { key: 'btc-bip84-regtest', label: 'Bitcoin Regtest Native SegWit (bcrt1q)', kind: 'p2wpkh', network: 'regtest' },
  { key: 'btc-bip86-regtest', label: 'Bitcoin Regtest Taproot (bcrt1p)', kind: 'p2tr', network: 'regtest' }
]

/**
 * The lists, each deriving the receiving chain of its first account. Change addresses are the same account's chain 1,
 * which the Crypto reaches itself when it builds a transaction.
 */
export const BTC_ADDRESS_LISTS: readonly DerivationListInfo[] = SHAPES.map((shape) => ({
  id: `builtin:${shape.key}`,
  code: BTC_CODE,
  label: shape.label,
  kind: 'derivation',
  pathTemplate: `m/${String(PURPOSE_OF_KIND[shape.kind])}'/${String(coinOf(shape.network))}'/0'/0/{i}`,
  format: formatText(shape)
}))

/** The list a new wallet uses for the code: native segwit on mainnet. */
export const BTC_DEFAULT_LIST_ID = 'builtin:btc-bip84'

/**
 * The Taproot list that sits beside a built-in list on the same network: the one a collectible's address is read from at the index
 * a site already holds. A Taproot list is its own; a list the browser did not ship has no such partner.
 */
export function taprootPartnerOf (listId: string): string | null {
  const found = SHAPES.find((shape) => `builtin:${shape.key}` === listId)
  if (found === undefined) return null
  if (found.kind === 'p2tr') return listId
  return `builtin:${found.key.replace('bip84', 'bip86')}`
}

/**
 * The chain below the first BIP-84 account whose keys a swap is refunded with. Chain 0 is the receiving addresses and chain 1 the
 * change, so no list a person sees, no default, no balance read and no change address is on chain 2.
 */
export const SWAP_REFUND_CHAIN = 2

/** The path of the refund key of the swap that takes `index`, on the coin type of `network`. */
export function swapRefundPath (network: BtcNetwork, index: number): string {
  if (!Number.isSafeInteger(index) || index < 0 || index >= 0x80000000) throw new RangeError('not a refund key index')
  return `m/${String(PURPOSE_OF_KIND.p2wpkh)}'/${String(coinOf(network))}'/0'/${String(SWAP_REFUND_CHAIN)}/${String(index)}`
}

/**
 * The keys of the swap refunds, one list per network. They are the browser's own: kept out of `BTC_ADDRESS_LISTS`, so no picker, no
 * default and no `getAddressLists` reaches them. Each swap takes the next index and keeps it with the swap, because a key used for
 * two swaps lets the service tie them together.
 */
export const BTC_SWAP_REFUND_LISTS: readonly DerivationListInfo[] = (['mainnet', 'testnet', 'regtest'] as const).map((network) => ({
  id: network === 'mainnet' ? 'builtin:btc-swap-refund' : `builtin:btc-swap-refund-${network}`,
  code: BTC_CODE,
  label: 'Bitcoin swap refunds',
  kind: 'derivation',
  pathTemplate: swapRefundPath(network, 0).replace(/\/0$/, '/{i}'),
  format: formatText({ kind: 'p2wpkh', network })
}))
