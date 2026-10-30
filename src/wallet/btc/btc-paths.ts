// The derivation paths the Bitcoin code uses: BIP-84 for native segwit and BIP-86 for taproot, on the main chain (coin
// type 0) and on the test chains (coin type 1), each below a hardened account, with chain 0 for receiving and 1 for change.
import { pathSegments } from './psbt-inspect.js'
import type { BtcNetwork } from './btc-address.js'

const HARDENED = 0x80000000

export type BtcPurpose = 84 | 86

export interface BtcPath {
  readonly purpose: BtcPurpose
  readonly coin: 0 | 1
  readonly account: number
  readonly chain: 0 | 1
  readonly index: number
}

/** The key origin of a purpose: the output shape its keys pay to. */
export const KIND_OF_PURPOSE: Readonly<Record<BtcPurpose, 'p2wpkh' | 'p2tr'>> = { 84: 'p2wpkh', 86: 'p2tr' }

export const PURPOSE_OF_KIND: Readonly<Record<'p2wpkh' | 'p2tr', BtcPurpose>> = { p2wpkh: 84, p2tr: 86 }

/** `m/84'/0'/0'/0/5` as its parts, or null for any path that is not exactly one of the shapes above. */
export function parseBtcPath (path: string): BtcPath | null {
  const segments = pathSegments(path)
  if (segments === null || segments.length !== 5) return null
  const [purpose, coin, account, chain, index] = segments as [number, number, number, number, number]
  if (purpose !== HARDENED + 84 && purpose !== HARDENED + 86) return null
  if (coin !== HARDENED && coin !== HARDENED + 1) return null
  if (account < HARDENED || chain > 1 || index >= HARDENED) return null
  return { purpose: purpose === HARDENED + 84 ? 84 : 86, coin: coin === HARDENED ? 0 : 1, account: account - HARDENED, chain: chain === 0 ? 0 : 1, index }
}

export function btcPath (parts: BtcPath): string {
  return `m/${String(parts.purpose)}'/${String(parts.coin)}'/${String(parts.account)}'/${String(parts.chain)}/${String(parts.index)}`
}

/** The coin type of a network: the main chain is 0, and testnet and regtest share 1. */
export const coinOf = (network: BtcNetwork): 0 | 1 => (network === 'mainnet' ? 0 : 1)

/** Whether two paths share purpose, coin type and account, so they belong to one account of one kind. */
export function sameAccount (a: BtcPath, b: BtcPath): boolean {
  return a.purpose === b.purpose && a.coin === b.coin && a.account === b.account
}
