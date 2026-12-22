// The assets a direct transfer can move, and how an asset of the planner names its network. A mainnet asset is its symbol
// (`ETH`, `USDC`); an asset of a test network is the symbol, `@`, and the network (`USDC@sepolia`), so the same code and symbol
// on two networks are two assets and never one key. A token is found in the pinned table by symbol and chain: no contract
// address a page supplied ever becomes an asset.

import type { PinnedToken } from '../wallet/eth/tokens.js'
import { MAINNET_CHAIN_ID, pinnedTokenBySymbol, pinnedTokensOf, SEPOLIA_CHAIN_ID } from '../wallet/eth/tokens.js'
import type { AssetRef, SupportedAsset } from './types.js'

export const ETHEREUM_CODE = 'ETH_0_1'
export const BITCOIN_CODE = 'BTC_0_1'
export const BITCOIN_ASSET: AssetRef = { code: BITCOIN_CODE, asset: 'BTC' }
export const NATIVE_SYMBOL = 'ETH'
/** A Lightning payment: what an invoice is paid in. */
export const LIGHTNING: AssetRef = { code: 'LN_0_1', asset: 'BTC' }

export const ETHEREUM_DECIMALS = 18
export const BITCOIN_DECIMALS = 8

export type EthereumNetwork = 'mainnet' | 'sepolia'

export const ETHEREUM_NETWORKS: Readonly<Record<EthereumNetwork, { readonly chainId: number, readonly test: boolean }>> = {
  mainnet: { chainId: MAINNET_CHAIN_ID, test: false },
  sepolia: { chainId: SEPOLIA_CHAIN_ID, test: true }
}

const NETWORK_ORDER: readonly EthereumNetwork[] = ['mainnet', 'sepolia']

/** What a direct transfer moves: the chain's own coin, a pinned token, or Bitcoin. */
export type DirectAsset =
  | { readonly kind: 'ether', readonly network: EthereumNetwork, readonly chainId: number, readonly test: boolean }
  | { readonly kind: 'token', readonly network: EthereumNetwork, readonly chainId: number, readonly test: boolean, readonly token: PinnedToken }
  | { readonly kind: 'bitcoin' }

const ETHEREUM_ASSET = /^([A-Za-z0-9]{1,12})(?:@([a-z]{1,12}))?$/

/** The asset of `symbol` on `network` as the planner spells it. */
export function ethereumAsset (network: EthereumNetwork, symbol: string): AssetRef {
  return { code: ETHEREUM_CODE, asset: network === 'mainnet' ? symbol : `${symbol}@${network}` }
}

/** What an asset is to a direct transfer, or undefined for anything that is not exactly a coin or a pinned token it moves. */
export function readDirectAsset (asset: AssetRef): DirectAsset | undefined {
  if (asset.code === BITCOIN_CODE) return asset.asset === BITCOIN_ASSET.asset ? { kind: 'bitcoin' } : undefined
  if (asset.code !== ETHEREUM_CODE) return undefined
  const parts = ETHEREUM_ASSET.exec(asset.asset)
  const symbol = parts?.[1]
  const named = parts?.[2]
  if (symbol === undefined) return undefined
  const network: EthereumNetwork | undefined = named === undefined ? 'mainnet' : NETWORK_ORDER.find((candidate) => candidate === named && candidate !== 'mainnet')
  if (network === undefined) return undefined
  const { chainId, test } = ETHEREUM_NETWORKS[network]
  if (symbol === NATIVE_SYMBOL) return { kind: 'ether', network, chainId, test }
  const token = pinnedTokenBySymbol(chainId, symbol)
  return token === undefined ? undefined : { kind: 'token', network, chainId, test, token }
}

/** The assets a direct transfer can start a route from: the coins and pinned tokens of mainnet, and of Sepolia while test networks are on. */
export function directSupportedAssets (testNetworks: boolean): readonly SupportedAsset[] {
  const out: SupportedAsset[] = []
  for (const network of NETWORK_ORDER) {
    const { chainId, test } = ETHEREUM_NETWORKS[network]
    if (test && !testNetworks) continue
    out.push({ asset: ethereumAsset(network, NATIVE_SYMBOL), decimals: ETHEREUM_DECIMALS })
    for (const token of pinnedTokensOf(chainId)) out.push({ asset: ethereumAsset(network, token.symbol), decimals: token.decimals })
  }
  out.push({ asset: BITCOIN_ASSET, decimals: BITCOIN_DECIMALS })
  return out
}
