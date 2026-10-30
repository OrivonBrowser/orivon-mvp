// What the decoder knows by heart so it can name a network or a token without asking one: a short table of
// networks and of the tokens on Ethereum mainnet that most requests are about. Anything else is shown by its id or its
// address, and an unknown token's amount is shown in its smallest unit with a warning.

import { formatUnits } from './eth-facts.js'

export interface ChainInfo {
  readonly name: string
  /** The coin of the network, or null where this table does not name it. */
  readonly symbol: string | null
}

const CHAINS: ReadonlyMap<number, ChainInfo> = new Map([
  [1, { name: 'Ethereum', symbol: 'ETH' }],
  [10, { name: 'OP Mainnet', symbol: 'ETH' }],
  [56, { name: 'BNB Smart Chain', symbol: 'BNB' }],
  [137, { name: 'Polygon', symbol: 'POL' }],
  [8453, { name: 'Base', symbol: 'ETH' }],
  [42161, { name: 'Arbitrum One', symbol: 'ETH' }],
  [43114, { name: 'Avalanche C-Chain', symbol: 'AVAX' }],
  [11155111, { name: 'Sepolia (test network)', symbol: 'ETH' }],
  [560048, { name: 'Hoodi (test network)', symbol: 'ETH' }]
])

/** The network named by its chain id, as a person reads it. */
export function chainName (chainId: number | bigint): string {
  const known = typeof chainId === 'number' ? CHAINS.get(chainId) : CHAINS.get(Number(chainId))
  return known === undefined ? `network ${chainId.toString()}` : `${known.name} (${chainId.toString()})`
}

/** `wei` as an amount of the network's coin: with its symbol, or in the words for a network this table does not know. */
export function nativeAmount (chainId: number | bigint, wei: bigint): string {
  const symbol = CHAINS.get(Number(chainId))?.symbol
  return symbol === undefined ? `${formatUnits(wei, 18)} of the network's own coin` : `${formatUnits(wei, 18)} ${symbol}`
}

export interface TokenInfo {
  readonly symbol: string
  readonly decimals: number
}

const MAINNET_TOKENS: ReadonlyMap<string, TokenInfo> = new Map([
  ['0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', { symbol: 'USDC', decimals: 6 }],
  ['0xdac17f958d2ee523a2206206994597c13d831ec7', { symbol: 'USDT', decimals: 6 }],
  ['0x6b175474e89094c44da98b954eedeac495271d0f', { symbol: 'DAI', decimals: 18 }],
  ['0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', { symbol: 'WETH', decimals: 18 }]
])

/** The token at `address` on `chainId`, when it is one of the few this table knows (Ethereum mainnet only). */
export function knownToken (chainId: number | bigint, address: string): TokenInfo | undefined {
  return Number(chainId) === 1 ? MAINNET_TOKENS.get(address.toLowerCase()) : undefined
}

/** The Permit2 contract, at the same address on every network it is deployed to. */
export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
