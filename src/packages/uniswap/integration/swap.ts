// What a swap through Uniswap is made of: the pair a leg is (a coin or a pinned token in, a pinned token out), the routes through the pools that could carry it, the price of the
// cheapest, the payee it may pay and the transactions that run it. Pure but for the one call that reads the pools.

import { PERMIT2 } from '../../../wallet/eth/eth-known.js'
import { MULTICALL3 } from '../../../wallet/eth/eth-token-calls.js'
import { isPinnedContract, pinnedTokenBySymbol } from '../../../wallet/eth/tokens.js'
import type { PinnedToken } from '../../../wallet/eth/tokens.js'
import { parseAddress, toChecksumAddress } from '../../../wallet/sign-payloads/eth-address.js'
import { decodeQuoteBatch, encodeApprove, encodeExecute, encodePermit2Approve, encodeQuoteBatch, encodeQuotePath, encodeQuoteSingle, exactOutputPath, inputs, ROUTER_COMMAND } from './calls.js'
import { ADDRESS_THIS, FEE_TIERS, MAINNET, MSG_SENDER } from './contracts.js'

/** The most a swap may cost over its quote, in basis points: 0.5%. The router reverts a swap that would cost more. */
export const SLIPPAGE_BIPS = 50n
/** The most units an amount may be. */
export const MAX_UNITS = 2n ** 128n - 1n
/** The most gas the browser may give the router call, and each approval before it. */
export const SWAP_GAS = 700_000
export const APPROVAL_GAS = 150_000

/** A token the Universal Router cannot be paid in: Tether's `approve` refuses to change a nonzero allowance, and the wrapped coin is no pair of the coin. */
const NOT_AN_INPUT: ReadonlySet<string> = new Set(['USDT', 'WETH'])
const NOT_AN_OUTPUT: ReadonlySet<string> = new Set(['WETH'])
/** Pool fees tried for each hop of a route through the wrapped coin. */
const HOP_FEES: readonly number[] = [500, 3000]

/** An asset as the wire spells it. */
export interface WireAsset { readonly standard: string, readonly asset: string }

export interface SwapPair {
  /** The token the person pays in, or undefined when they pay Ether. */
  readonly input: PinnedToken | undefined
  readonly output: PinnedToken
  readonly weth: string
}

/** The pair a swap is, or undefined for anything it does not swap: two assets of Ethereum, the first Ether or a token it can be paid in, the second a token. */
export function readSwapPair (from: WireAsset, to: WireAsset): SwapPair | undefined {
  if (from.standard !== 'ETH_0_1' || to.standard !== 'ETH_0_1' || from.asset === to.asset) return undefined
  const output = pinnedTokenBySymbol(MAINNET.chainId, to.asset)
  const weth = pinnedTokenBySymbol(MAINNET.chainId, 'WETH')
  if (output === undefined || weth === undefined || NOT_AN_OUTPUT.has(output.symbol)) return undefined
  if (from.asset === 'ETH') return { input: undefined, output, weth: weth.contract }
  const input = pinnedTokenBySymbol(MAINNET.chainId, from.asset)
  return input === undefined || NOT_AN_INPUT.has(input.symbol) ? undefined : { input, output, weth: weth.contract }
}

/** The tokens of a route in the order the swap goes (the coin is its wrapped form) and the fee of the pool between each two. */
export interface SwapRoute {
  readonly tokens: readonly string[]
  readonly fees: readonly number[]
}

/** Every route a quote prices: the pools of the pair itself, and for two tokens the pairs of two pools through the wrapped coin. */
export function candidateRoutes (pair: SwapPair): readonly SwapRoute[] {
  const start = pair.input?.contract ?? pair.weth
  const routes: SwapRoute[] = FEE_TIERS.map((fee) => ({ tokens: [start, pair.output.contract], fees: [fee] }))
  if (pair.input !== undefined) {
    for (const first of HOP_FEES) for (const second of HOP_FEES) routes.push({ tokens: [start, pair.weth, pair.output.contract], fees: [first, second] })
  }
  return routes
}

/** The call to QuoterV2 that prices `route` for `amountOut` of the output token. */
export const quoteCall = (route: SwapRoute, amountOut: bigint): Uint8Array =>
  route.tokens.length === 2
    ? encodeQuoteSingle(route.tokens[0] ?? '', route.tokens[1] ?? '', amountOut, route.fees[0] ?? 0)
    : encodeQuotePath(exactOutputPath(route.tokens, route.fees), amountOut)

/** `eth_call` on the person's node, proven; null when it could not be made. */
export type Call = (to: string, data: Uint8Array) => Promise<Uint8Array | null>

export interface PricedRoute {
  readonly route: SwapRoute
  readonly amountIn: bigint
}

/**
 * The cheapest route for `amountOut` of the output token, priced by QuoterV2 in one batched read; null when no pool prices it or the node cannot answer.
 * A route that fails (no pool of that fee) is skipped, never an error. Equal prices keep the route with fewer pools, then the lower fee.
 */
export async function priceRoutes (call: Call, pair: SwapPair, amountOut: bigint): Promise<PricedRoute | null> {
  const routes = candidateRoutes(pair)
  const batch = encodeQuoteBatch(MAINNET.quoter, routes.map((route) => quoteCall(route, amountOut)))
  if (batch === null) return null
  const answer = await call(MULTICALL3, batch).catch(() => null)
  const amounts = answer === null ? null : decodeQuoteBatch(answer, routes.length)
  if (amounts === null) return null
  let best: PricedRoute | null = null
  for (const [index, route] of routes.entries()) {
    const amountIn = amounts[index]
    if (amountIn === null || amountIn === undefined || amountIn <= 0n || amountIn > MAX_UNITS) continue
    if (best === null || amountIn < best.amountIn) best = { route, amountIn }
  }
  return best
}

/** The most a swap may spend when the quote said `amountIn`: the quote and 0.5%, rounded up. */
export const amountInMaxOf = (amountIn: bigint): bigint => (amountIn * (10_000n + SLIPPAGE_BIPS) + 9_999n) / 10_000n

/** The payee as an address, or why the funds sent there could not be taken back: an address that is not one, the zero address, the router's stand-in addresses, a router and a token contract. */
export function readPayee (destination: string): { readonly address: string } | { readonly refused: string } {
  const bytes = parseAddress(destination)
  if (bytes === null) return { refused: 'not an Ethereum address' }
  if (bytes.every((byte) => byte === 0)) return { refused: 'the zero address cannot give funds back' }
  const lower = destination.toLowerCase()
  if (lower === MSG_SENDER || lower === ADDRESS_THIS) return { refused: 'that address is one the router reads as a stand-in, not an account' }
  if ([MAINNET.router, ...MAINNET.olderRouters].some((router) => router.toLowerCase() === lower)) return { refused: 'the router cannot give funds back' }
  if (isPinnedContract(destination)) return { refused: 'a token contract cannot give funds back' }
  return { address: toChecksumAddress(bytes) }
}

/** The contracts the signatures of a swap go to: the router, and for a token the token itself and Permit2. */
export const contractsOf = (pair: SwapPair): readonly string[] => pair.input === undefined ? [MAINNET.router] : [MAINNET.router, pair.input.contract, PERMIT2]

/** The most gas each signature may be given, in signing order. */
export const gasOf = (pair: SwapPair): readonly number[] => pair.input === undefined ? [SWAP_GAS] : [APPROVAL_GAS, APPROVAL_GAS, SWAP_GAS]

export interface SwapRequest {
  readonly pair: SwapPair
  readonly route: SwapRoute
  readonly amountOut: bigint
  readonly amountInMax: bigint
  /** Who receives the token. */
  readonly recipient: string
  /** Seconds since 1970: the router refuses the call, and Permit2's allowance to it ends, after it. */
  readonly deadline: bigint
}

export interface Transaction {
  readonly to: string
  /** Wei sent with the call: the whole cap for a coin in the router call, nothing otherwise. */
  readonly value: bigint
  readonly data: Uint8Array
}

/**
 * The router call. Paying a coin: wrap exactly the cap into the router, swap from that, and unwrap what is left to the caller, so nothing
 * the swap does not use stays in the router for anyone to sweep. Paying a token: the swap pulls from the person through Permit2.
 */
export function swapCall (request: SwapRequest): Transaction {
  const { pair, route, amountOut, amountInMax, recipient, deadline } = request
  const path = exactOutputPath(route.tokens, route.fees)
  if (pair.input !== undefined) {
    return { to: MAINNET.router, value: 0n, data: encodeExecute([ROUTER_COMMAND.V3_SWAP_EXACT_OUT], [inputs.swapExactOut(recipient, amountOut, amountInMax, path, true)], deadline) }
  }
  return {
    to: MAINNET.router,
    value: amountInMax,
    data: encodeExecute(
      [ROUTER_COMMAND.WRAP_ETH, ROUTER_COMMAND.V3_SWAP_EXACT_OUT, ROUTER_COMMAND.UNWRAP_WETH],
      [inputs.wrapEth(ADDRESS_THIS, amountInMax), inputs.swapExactOut(recipient, amountOut, amountInMax, path, false), inputs.unwrapWeth(MSG_SENDER, 0n)],
      deadline
    )
  }
}

/**
 * Every transaction of a swap in signing order. A token first lets Permit2 take exactly the cap, then Permit2 lets the router take exactly the cap until the deadline; neither is
 * ever the largest number, so neither reads as an unlimited approval. The page is never told the paying address, so it asks both each time.
 */
export function transactionsOf (request: SwapRequest): readonly Transaction[] {
  const swap = swapCall(request)
  const token = request.pair.input
  if (token === undefined) return [swap]
  return [
    { to: token.contract, value: 0n, data: encodeApprove(PERMIT2, request.amountInMax) },
    { to: PERMIT2, value: 0n, data: encodePermit2Approve(token.contract, MAINNET.router, request.amountInMax, request.deadline) },
    swap
  ]
}
