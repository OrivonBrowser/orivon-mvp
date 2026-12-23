// What the decoder knows by heart so it can name a network or a token without asking one: a short table of
// networks, and the pinned tokens of `tokens.ts`. Anything else is shown by its id or its
// address, and an unknown token's amount is shown in its smallest unit with a warning.

import { formatCeiling, formatUnits } from './eth-facts.js'
import { pinnedToken } from './tokens.js'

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
  [17000, { name: 'Holesky (test network)', symbol: 'ETH' }],
  [560048, { name: 'Hoodi (test network)', symbol: 'ETH' }]
])

/** The network named by its chain id, as a person reads it. */
export function chainName (chainId: number | bigint): string {
  const known = typeof chainId === 'number' ? CHAINS.get(chainId) : CHAINS.get(Number(chainId))
  return known === undefined ? `network ${chainId.toString()}` : `${known.name} (${chainId.toString()})`
}

/** The network named by its chain id with no number after it, as a sentence names it; `network <id>` for one this table does not know. */
export function chainTitle (chainId: number | bigint): string {
  return CHAINS.get(Number(chainId))?.name ?? `network ${chainId.toString()}`
}

/** The symbol of the network's coin, or undefined for a network this table does not name. */
export const chainSymbol = (chainId: number | bigint): string | undefined => CHAINS.get(Number(chainId))?.symbol ?? undefined

/** The significant digits a network fee is written in: enough to compare two fees, few enough to read at a glance. */
const FEE_DIGITS = 3

const inCoin = (chainId: number | bigint, figure: string): string => {
  const symbol = CHAINS.get(Number(chainId))?.symbol
  return symbol === undefined ? `${figure} of the network's own coin` : `${figure} ${symbol}`
}

/** `wei` as an amount of the network's coin: with its symbol, or in the words for a network this table does not know. Every digit is written. */
export const nativeAmount = (chainId: number | bigint, wei: bigint): string => inCoin(chainId, formatUnits(wei, 18))

/** `wei` as the most a request can charge in network fees, in the same words as `nativeAmount` and in `FEE_DIGITS` significant digits, rounded up (`formatCeiling`). */
export const nativeFee = (chainId: number | bigint, wei: bigint): string => inCoin(chainId, formatCeiling(wei, 18, FEE_DIGITS))

/** The OP Stack rollups a series is signed on: Optimism, Base, Zora and Shape, each with its test network. */
const OP_STACK_CHAINS: ReadonlySet<number> = new Set([10, 8453, 11155420, 84532, 7777777, 999999999, 360, 11011])

/** Whether each transaction on the network pays a fee of its own for the data it posts to Ethereum, outside its gas limit, so gas times fee cap is not all it can cost. */
export const chargesDataFee = (chainId: number | bigint): boolean => OP_STACK_CHAINS.has(Number(chainId))

export interface TokenInfo {
  readonly symbol: string
  readonly decimals: number
}

/** The token at `address` on `chainId`, when the pinned table (`tokens.ts`) lists it; every other contract is unknown. */
export function knownToken (chainId: number | bigint, address: string): TokenInfo | undefined {
  const token = pinnedToken(chainId, address)
  return token === undefined ? undefined : { symbol: token.symbol, decimals: token.decimals }
}

/** The Permit2 contract, at the same address on every network it is deployed to. */
export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
