// What the Bitcoin code says about the spelling of its keys and the paths its wallet keeps: the `format` an Address list names and the Crypto reads
// to pick the encoding (native segwit `p2wpkh`, taproot `p2tr`, each for mainnet, testnet and regtest), the Taproot list beside a list, and the
// keys of the swap refunds. The lists themselves are declarations of the wallet package.
import type { AddressListInfo, DerivationListInfo } from '../../../wallet/address-list.js'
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

/**
 * The id of the Taproot list that sits beside `listId` among `lists`: the one a collectible's address is read from at the index a site already holds. A Taproot list is its own;
 * the partner of a BIP-84 list is the Taproot list of the same network at the path BIP-86 gives the same account; any other list has none.
 */
export function taprootPartnerOf (lists: readonly AddressListInfo[], listId: string): string | null {
  const own = lists.find((list) => list.id === listId)
  if (own === undefined || own.kind !== 'derivation') return null
  const format = parseFormat(own.format)
  if (format === null) return null
  if (format.kind === 'p2tr') return listId
  const sibling = own.pathTemplate.replace(/^m\/84'/, "m/86'")
  if (sibling === own.pathTemplate) return null
  return lists.find((list) => {
    const found = list.kind === 'derivation' ? parseFormat(list.format) : null
    return list.kind === 'derivation' && found?.kind === 'p2tr' && found.network === format.network && list.pathTemplate === sibling
  })?.id ?? null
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
 * The keys of the swap refunds, one list per network. They are the browser's own: no Address list offers them, so no picker, no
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
