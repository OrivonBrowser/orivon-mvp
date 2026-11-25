// The derivation paths the Bitcoin code uses: BIP-84 for native segwit and BIP-86 for taproot, on the main chain (coin
// type 0) and on the test chains (coin type 1), each below a hardened account, with chain 0 for receiving and 1 for change.
import { MAX_OWN_INDEXES_PER_REQUEST } from '../account.js'
import { pathSegments } from './psbt-inspect.js'
import type { BtcNetwork } from './btc-address.js'

const HARDENED = 0x80000000

/** The words an Account's descriptors use for the two algorithms Bitcoin keys sign with. */
export const ECDSA_SCHEME = 'secp256k1-ecdsa'
export const SCHNORR_SCHEME = 'secp256k1-schnorr'

export type BtcPurpose = 84 | 86

/**
 * The accounts of Bitcoin's older key paths, BIP-44 for P2PKH and BIP-49 for P2SH-wrapped P2WPKH, on the main chain and the test chains. No
 * `BTC_0_1` function asks for a key there, but an Account signs a BIP-137 message under them, so a coin a site defines may not sign a digest
 * at one: the sighash of a legacy input would be a digest too.
 */
export const BTC_RESERVED_KEYS: readonly string[] = ['m/44\'/0\'/{*}', 'm/44\'/1\'/{*}', 'm/49\'/0\'/{*}', 'm/49\'/1\'/{*}']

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

/** The algorithm a key of this purpose signs with: ECDSA for BIP-84, Schnorr for BIP-86. */
export const schemeOfPurpose = (purpose: BtcPurpose): string => (purpose === 84 ? ECDSA_SCHEME : SCHNORR_SCHEME)

/** Whether a value is a whole index below the hardened range, which is every index a path can name. */
const isIndex = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < HARDENED

/** The distinct indexes of a request's `ownIndexes`, or null when the value is not a list of at most `MAX_OWN_INDEXES_PER_REQUEST` of them. Absent is an empty list. */
export function readOwnIndexes (value: unknown): readonly number[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_OWN_INDEXES_PER_REQUEST) return null
  // By place: `every` and `some` pass over a hole in the list, which the spread that follows would turn into an undefined index.
  for (let at = 0; at < value.length; at += 1) if (!isIndex((value as unknown[])[at])) return null
  return [...new Set<number>(value as number[])]
}
