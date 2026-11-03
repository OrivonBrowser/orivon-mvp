// What a swap through Uniswap is made of, and the one place that writes it: the pair a leg is (a coin or a pinned token in, a pinned token out),
// the routes through the pools that could carry it, and the Universal Router call and the two approvals that run it. Pure; the quote that
// chooses a route is `uniswap.ts`, and the executor sends whatever these write.

import { ADDRESS_THIS, FEE_TIERS, MSG_SENDER, uniswapDeployment } from '../../wallet/eth/uniswap-contracts.js'
import type { UniswapDeployment } from '../../wallet/eth/uniswap-contracts.js'
import { encodeAllowance, encodeApprove, encodeExecute, encodePermit2Approve, encodeQuotePath, encodeQuoteSingle, exactOutputPath, inputs, ROUTER_COMMAND } from '../../wallet/eth/uniswap-calls.js'
import { PERMIT2 } from '../../wallet/eth/eth-known.js'
import { pinnedTokenBySymbol } from '../../wallet/eth/tokens.js'
import type { PinnedToken } from '../../wallet/eth/tokens.js'
import { readDirectAsset } from '../assets.js'
import type { AssetRef } from '../types.js'
import { sameAsset } from '../types.js'

/** The most a swap may cost over its quote, in basis points: 0.5%. The router reverts a swap that would cost more. */
export const SLIPPAGE_BIPS = 50n

/** A token the Universal Router cannot be paid in: Tether's `approve` refuses to change a nonzero allowance, and the wrapped coin is no pair of the coin. */
const NOT_AN_INPUT: ReadonlySet<string> = new Set(['USDT', 'WETH'])
const NOT_AN_OUTPUT: ReadonlySet<string> = new Set(['WETH'])
/** Pool fees tried for each hop of a route through the wrapped coin. */
const HOP_FEES: readonly number[] = [500, 3000]

export interface SwapPair {
  readonly deployment: UniswapDeployment
  /** The coin when the person pays Ether, else the token. */
  readonly input: { readonly kind: 'coin' } | { readonly kind: 'token', readonly token: PinnedToken }
  readonly output: PinnedToken
  readonly weth: string
}

/** The pair a Uniswap leg is, or undefined for anything it does not swap: two assets of one chain, the first a coin or a token it can be paid in. */
export function readSwapPair (from: AssetRef, to: AssetRef): SwapPair | undefined {
  if (sameAsset(from, to)) return undefined
  const input = readDirectAsset(from)
  const output = readDirectAsset(to)
  if (input === undefined || output === undefined || input.kind === 'bitcoin' || output.kind !== 'token') return undefined
  if (input.test || output.test || input.chainId !== output.chainId) return undefined
  const deployment = uniswapDeployment(input.chainId)
  const weth = pinnedTokenBySymbol(input.chainId, 'WETH')
  if (deployment === undefined || weth === undefined || NOT_AN_OUTPUT.has(output.token.symbol)) return undefined
  if (input.kind === 'token' && NOT_AN_INPUT.has(input.token.symbol)) return undefined
  return { deployment, input: input.kind === 'ether' ? { kind: 'coin' } : { kind: 'token', token: input.token }, output: output.token, weth: weth.contract }
}

/** The tokens of a route in the order the swap goes (the coin is its wrapped form) and the fee of the pool between each two. */
export interface SwapRoute {
  readonly tokens: readonly string[]
  readonly fees: readonly number[]
}

const tokenIn = (pair: SwapPair): string => pair.input.kind === 'coin' ? pair.weth : pair.input.token.contract

/** Every route a quote prices: the pools of the pair itself, and for two tokens the pairs of two pools through the wrapped coin. */
export function candidateRoutes (pair: SwapPair): readonly SwapRoute[] {
  const start = tokenIn(pair)
  const routes: SwapRoute[] = FEE_TIERS.map((fee) => ({ tokens: [start, pair.output.contract], fees: [fee] }))
  if (start.toLowerCase() !== pair.weth.toLowerCase()) {
    for (const first of HOP_FEES) for (const second of HOP_FEES) routes.push({ tokens: [start, pair.weth, pair.output.contract], fees: [first, second] })
  }
  return routes
}

/** The call to QuoterV2 that prices `route` for `amountOut` of the output token. */
export const quoteCall = (route: SwapRoute, amountOut: bigint): Uint8Array =>
  route.tokens.length === 2
    ? encodeQuoteSingle(route.tokens[0] ?? '', route.tokens[1] ?? '', amountOut, route.fees[0] ?? 0)
    : encodeQuotePath(exactOutputPath(route.tokens, route.fees), amountOut)

/** The most a swap may spend when the quote said `amountIn`: the quote and 0.5%, rounded up. */
export const amountInMaxOf = (amountIn: bigint): bigint => (amountIn * (10_000n + SLIPPAGE_BIPS) + 9_999n) / 10_000n

export interface SwapRequest {
  readonly pair: SwapPair
  readonly route: SwapRoute
  readonly amountOut: bigint
  readonly amountInMax: bigint
  /** Who receives the token: an address, or `MSG_SENDER` when the payee is the paying address. */
  readonly recipient: string
  /** Seconds since 1970: the router refuses the call after it. */
  readonly deadline: bigint
}

export interface SwapCall {
  readonly to: string
  /** Wei sent with the call: the whole cap for a coin, nothing for a token. */
  readonly value: bigint
  readonly data: Uint8Array
}

/**
 * The router call. Paying a coin: wrap exactly the cap into the router, swap from that, and unwrap what is left to the caller, so nothing
 * the swap does not use stays in the router for anyone to sweep. Paying a token: the swap pulls from the person through Permit2.
 */
export function swapCall (request: SwapRequest): SwapCall {
  const { pair, route, amountOut, amountInMax, recipient, deadline } = request
  const path = exactOutputPath(route.tokens, route.fees)
  const router = pair.deployment.router
  if (pair.input.kind === 'token') {
    return { to: router, value: 0n, data: encodeExecute([ROUTER_COMMAND.V3_SWAP_EXACT_OUT], [inputs.swapExactOut(recipient, amountOut, amountInMax, path, true)], deadline) }
  }
  return {
    to: router,
    value: amountInMax,
    data: encodeExecute(
      [ROUTER_COMMAND.WRAP_ETH, ROUTER_COMMAND.V3_SWAP_EXACT_OUT, ROUTER_COMMAND.UNWRAP_WETH],
      [inputs.wrapEth(ADDRESS_THIS, amountInMax), inputs.swapExactOut(recipient, amountOut, amountInMax, path, false), inputs.unwrapWeth(MSG_SENDER, 0n)],
      deadline
    )
  }
}

export interface Approval {
  readonly to: string
  readonly data: Uint8Array
}

/**
 * What a token needs before the router can take it: the token lets Permit2 take exactly the cap, then Permit2 lets the router take exactly the cap
 * until `expiration` (seconds). Neither is ever the largest number, so neither reads as an unlimited approval.
 */
export function approvalsFor (pair: SwapPair, amountInMax: bigint, expiration: bigint): { readonly token: Approval, readonly permit2: Approval } | undefined {
  if (pair.input.kind !== 'token') return undefined
  const contract = pair.input.token.contract
  return {
    token: { to: contract, data: encodeApprove(PERMIT2, amountInMax) },
    permit2: { to: PERMIT2, data: encodePermit2Approve(contract, pair.deployment.router, amountInMax, expiration) }
  }
}

export const tokenAllowanceCall = (pair: SwapPair, owner: string): { readonly to: string, readonly data: Uint8Array } | undefined =>
  pair.input.kind === 'token' ? { to: pair.input.token.contract, data: encodeAllowance(owner, PERMIT2) } : undefined
