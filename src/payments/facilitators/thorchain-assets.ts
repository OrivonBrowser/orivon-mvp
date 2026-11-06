// The assets THORChain swaps for the browser and how each is spelled to it: the notation in capitals a quote is asked in, the short form a
// memo may use, and the eight decimals THORChain counts every amount in. A token is a row of the pinned table and nothing else, so a
// look-alike contract a node names can never become the asset of a leg.

import { THORCHAIN_DECIMALS } from '../../wallet/eth/decoders/thorchain-router.js'
import { MAINNET_CHAIN_ID, PINNED_TOKENS, pinnedTokenBySymbol } from '../../wallet/eth/tokens.js'
import type { PinnedToken } from '../../wallet/eth/tokens.js'
import { BITCOIN_ASSET, BITCOIN_DECIMALS, ETHEREUM_DECIMALS, readDirectAsset } from '../assets.js'
import type { AssetRef, SupportedAsset } from '../types.js'

/** The tokens of mainnet that THORChain has a pool for and the browser swaps through. */
export const THORCHAIN_TOKEN_SYMBOLS: readonly string[] = ['USDC']

/** The characters of a contract address a memo may be written with; the short form is checked against the pinned table before it is used. */
const SHORT_FORM_CHARS = 4

export type ThorChain = 'BTC' | 'ETH'

/** The chains a swap is deposited on or paid out on: the vaults of any other chain are not ones this build pays. */
export const THOR_CHAINS: readonly ThorChain[] = ['BTC', 'ETH']

export interface ThorAsset {
  readonly ref: AssetRef
  readonly chain: ThorChain
  readonly kind: 'bitcoin' | 'ether' | 'token'
  /** The notation a quote is asked in: `BTC.BTC`, `ETH.ETH`, `ETH.USDC-0X` and the whole contract, in capitals. */
  readonly notation: string
  /** The notation a memo is written in: the short form of a token when the pinned table shows it names that contract alone. */
  readonly memoNotation: string
  /** Decimals of the asset on its own chain. */
  readonly decimals: number
  readonly token?: PinnedToken
}

/** The short notation of a pinned token (`ETH.USDC-EB48`), or undefined when another pinned token of the chain shares its symbol and ending. */
export function shortNotationOf (token: PinnedToken): string | undefined {
  const ending = token.contract.slice(-SHORT_FORM_CHARS).toUpperCase()
  const shared = PINNED_TOKENS.some((other) => other !== token && other.chainId === token.chainId && other.symbol === token.symbol && other.contract.toUpperCase().endsWith(ending))
  return shared ? undefined : `ETH.${token.symbol}-${ending}`
}

const BITCOIN: ThorAsset = { ref: BITCOIN_ASSET, chain: 'BTC', kind: 'bitcoin', notation: 'BTC.BTC', memoNotation: 'BTC.BTC', decimals: BITCOIN_DECIMALS }
const ETHER: ThorAsset = { ref: { code: 'ETH_0_1', asset: 'ETH' }, chain: 'ETH', kind: 'ether', notation: 'ETH.ETH', memoNotation: 'ETH.ETH', decimals: ETHEREUM_DECIMALS }

function tokenAsset (token: PinnedToken): ThorAsset {
  const notation = `ETH.${token.symbol}-${token.contract.toUpperCase()}`
  return { ref: { code: 'ETH_0_1', asset: token.symbol }, chain: 'ETH', kind: 'token', notation, memoNotation: shortNotationOf(token) ?? notation, decimals: token.decimals, token }
}

/** What THORChain swaps an asset of the planner as, or undefined for every asset the browser does not swap through it: a test network's, another token, a lower-case symbol. */
export function thorAssetOf (asset: AssetRef): ThorAsset | undefined {
  const read = readDirectAsset(asset)
  if (read === undefined) return undefined
  if (read.kind === 'bitcoin') return BITCOIN
  if (read.network !== 'mainnet') return undefined
  if (read.kind === 'ether') return ETHER
  const pinned = pinnedTokenBySymbol(MAINNET_CHAIN_ID, read.token.symbol)
  return pinned !== undefined && THORCHAIN_TOKEN_SYMBOLS.includes(pinned.symbol) ? tokenAsset(pinned) : undefined
}

/** The two assets of a pair THORChain serves for the browser: Bitcoin against Ether or a pooled token, either way round. */
export function thorPairOf (from: AssetRef, to: AssetRef): { readonly from: ThorAsset, readonly to: ThorAsset } | undefined {
  const source = thorAssetOf(from)
  const target = thorAssetOf(to)
  if (source === undefined || target === undefined || (source.chain === 'BTC') === (target.chain === 'BTC')) return undefined
  return { from: source, to: target }
}

const ten = (power: number): bigint => 10n ** BigInt(power)

/** Units of the asset as THORChain counts them, rounded down. */
export const toThorUnits = (asset: ThorAsset, units: bigint): bigint =>
  asset.decimals >= THORCHAIN_DECIMALS ? units / ten(asset.decimals - THORCHAIN_DECIMALS) : units * ten(THORCHAIN_DECIMALS - asset.decimals)

/** THORChain's units as units of the asset, rounded down. */
export const fromThorUnits = (asset: ThorAsset, thor: bigint): bigint =>
  asset.decimals >= THORCHAIN_DECIMALS ? thor * ten(asset.decimals - THORCHAIN_DECIMALS) : thor / ten(THORCHAIN_DECIMALS - asset.decimals)

/** The units of the asset that become `thor` units, rounded up: what to ask for to be sure of at least `thor`. */
export const toThorUnitsCeil = (asset: ThorAsset, units: bigint): bigint => {
  const down = toThorUnits(asset, units)
  return fromThorUnits(asset, down) < units ? down + 1n : down
}

/** The smallest step of THORChain units that is a whole number of the asset's units; an amount that is not a multiple of it loses its remainder. */
export const thorQuantum = (asset: ThorAsset): bigint => asset.decimals < THORCHAIN_DECIMALS ? ten(THORCHAIN_DECIMALS - asset.decimals) : 1n

/** `thor` raised to the next multiple of the asset's quantum. */
export function quantized (asset: ThorAsset, thor: bigint): bigint {
  const step = thorQuantum(asset)
  return (thor + step - 1n) / step * step
}

/** The assets a route may start from through THORChain: Bitcoin, Ether and the pooled tokens of mainnet. */
export function thorchainSupportedAssets (): readonly SupportedAsset[] {
  const tokens = THORCHAIN_TOKEN_SYMBOLS.flatMap((symbol) => {
    const token = pinnedTokenBySymbol(MAINNET_CHAIN_ID, symbol)
    return token === undefined ? [] : [{ asset: { code: 'ETH_0_1', asset: token.symbol }, decimals: token.decimals }]
  })
  return [{ asset: BITCOIN.ref, decimals: BITCOIN.decimals }, { asset: ETHER.ref, decimals: ETHER.decimals }, ...tokens]
}
