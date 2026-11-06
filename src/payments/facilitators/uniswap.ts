// The Uniswap facilitator: a coin or a pinned token swapped for a pinned token through the pools of Uniswap V3, on the person's own chain,
// and nothing held for anyone at any moment. `quote` prices the routes through QuoterV2 with one batched read of the person's Ethereum node
// and says nothing about who pays or is paid; `prepare` runs here, checks the destination and sends nothing to anyone.

import { decodeQuoteBatch, encodeQuoteBatch } from '../../wallet/eth/uniswap-calls.js'
import { ADDRESS_THIS, MSG_SENDER, UNISWAP_DEPLOYMENTS } from '../../wallet/eth/uniswap-contracts.js'
import { MULTICALL3 } from '../../wallet/eth/eth-token-calls.js'
import { isPinnedContract } from '../../wallet/eth/tokens.js'
import { parseAddress, toChecksumAddress } from '../../wallet/sign-payloads/eth-address.js'
import { ethereumAsset, NATIVE_SYMBOL } from '../assets.js'
import type { Facilitator, PrepareDetails, PreparedLeg } from '../facilitator.js'
import { ethFeeOf, ethFeesInBounds, gasLimitOf } from '../fees.js'
import type { EthFees } from '../fees.js'
import type { Leg, LegRequest, NetworkCost, QuotedLeg } from '../types.js'
import { isUnits } from '../units.js'
import { amountInMaxOf, candidateRoutes, quoteCall, readSwapPair, swapCall } from './uniswap-swap.js'
import type { SwapPair, SwapRoute } from './uniswap-swap.js'

export const UNISWAP_ID = 'builtin:uniswap'
export const UNISWAP_ORIGIN = 'orivon://uniswap'
/** The name the registry row and the sheet show. */
export const UNISWAP_NAME = 'Uniswap (on-chain)'

/** How long a quoted price is shown as current. */
export const QUOTE_LIFETIME_MS = 60_000
/** A token payment signs two allowances and waits for each to be mined and proven before the swap, so its quote lasts longer; the planner's cap bounds it. */
export const TOKEN_QUOTE_LIFETIME_MS = 240_000

/** What a quote allows for the fee: the swap, and for a token the two approvals before it. *Provisional*: a season of real swaps would settle them. */
export const SWAP_GAS_ESTIMATE = 300_000n
export const APPROVAL_GAS_ESTIMATE = 60_000n
/** The most gas the router call and each approval may be given, whatever the node estimates. */
export const SWAP_GAS_LIMIT = 700_000n
export const APPROVAL_GAS_LIMIT = 150_000n

const COIN_DURATION = { expected: 60, worst: 1800 }
const TOKEN_DURATION = { expected: 120, worst: 3600 }

const IF_IT_FAILS = "Nothing leaves your wallet until you confirm each signature. A swap that cannot be filled within the limit reverts and costs only the network fee; the allowance Permit2 gives the router ends with the quote; what remains of the token's allowance to Permit2 stays until it is spent or revoked."

export type UniswapRefusalReason = 'leg' | 'destination' | 'lost-funds'

/** A leg that is not prepared. The message is for the person's log. */
export class UniswapRefusal extends Error {
  override readonly name = 'UniswapRefusal'
  constructor (readonly reason: UniswapRefusalReason, message: string) { super(message) }
}

/** The payee as an address, or why the funds sent there could not be taken back: an address that is not one, the zero address, the router's stand-in addresses, a router and a token contract. */
export function readPayee (destination: string): { readonly address: string } | { readonly reason: UniswapRefusalReason, readonly message: string } {
  const bytes = parseAddress(destination)
  if (bytes === null) return { reason: 'destination', message: 'not an Ethereum address' }
  if (bytes.every((byte) => byte === 0)) return { reason: 'lost-funds', message: 'the zero address cannot give funds back' }
  if (destination.toLowerCase() === MSG_SENDER || destination.toLowerCase() === ADDRESS_THIS) return { reason: 'lost-funds', message: 'that address is one the router reads as a stand-in, not an account' }
  if (UNISWAP_DEPLOYMENTS.some((deployment) => [deployment.router, ...deployment.olderRouters].some((router) => router.toLowerCase() === destination.toLowerCase()))) return { reason: 'lost-funds', message: 'the router cannot give funds back' }
  if (isPinnedContract(destination)) return { reason: 'lost-funds', message: 'a token contract cannot give funds back' }
  return { address: toChecksumAddress(bytes) }
}

export interface UniswapDeps {
  readonly now: () => number
  /** Whether a mainnet receipt can be proven: without the built-in light client the funds would leave and the leg could never be called done. */
  readonly receiptsProvable: () => boolean
  /** The chain id the wallet's Ethereum reads answer on, or null when none does. */
  readonly ethereumChain: (signal?: AbortSignal) => Promise<number | null>
  readonly ethereumFees: (signal?: AbortSignal) => Promise<EthFees | null>
  /** `eth_call` on the person's node, or null when it could not be made. */
  readonly call: (to: string, data: Uint8Array, signal?: AbortSignal) => Promise<Uint8Array | null>
  /** The gas the person's node says a call from the paying address needs, or null when it cannot say. Absent, a swap's network fee stays what the quote states. */
  readonly estimateGas?: (call: { readonly to: string, readonly data: Uint8Array, readonly value: bigint }, signal?: AbortSignal) => Promise<number | null>
}

export interface PricedRoute {
  readonly route: SwapRoute
  readonly amountIn: bigint
}

/**
 * The cheapest route for `amountOut` of the output token, priced by QuoterV2 in one batched read; null when no pool prices it or the node cannot answer.
 * A route that fails (no pool of that fee) is skipped, never an error. Equal prices keep the route with fewer pools, then the lower fee.
 */
export async function priceRoutes (call: UniswapDeps['call'], pair: SwapPair, amountOut: bigint, signal?: AbortSignal): Promise<PricedRoute | null> {
  const routes = candidateRoutes(pair)
  const batch = encodeQuoteBatch(pair.deployment.quoter, routes.map((route) => quoteCall(route, amountOut)))
  if (batch === null) return null
  const answer = await call(MULTICALL3, batch, signal).catch(() => null)
  const amounts = answer === null ? null : decodeQuoteBatch(answer, routes.length)
  if (amounts === null) return null
  let best: PricedRoute | null = null
  for (const [index, route] of routes.entries()) {
    const amountIn = amounts[index]
    if (amountIn === null || amountIn === undefined || !isUnits(amountIn)) continue
    if (best === null || amountIn < best.amountIn) best = { route, amountIn }
  }
  return best
}

export function createUniswapFacilitator (deps: UniswapDeps): Facilitator {
  return {
    id: UNISWAP_ID,
    origin: UNISWAP_ORIGIN,
    mechanisms: ['swap'],
    serves: (from, to) => readSwapPair(from, to) !== undefined,

    async quote (request: LegRequest, signal): Promise<readonly QuotedLeg[]> {
      const pair = readSwapPair(request.from, request.to)
      if (pair === undefined || !isUnits(request.amount) || !deps.receiptsProvable()) return []
      try {
        if (await deps.ethereumChain(signal) !== pair.deployment.chainId) return []
        const fees = await deps.ethereumFees(signal)
        if (!ethFeesInBounds(fees)) return []
        const priced = await priceRoutes(deps.call, pair, request.amount, signal)
        if (priced === null) return []
        const input = amountInMaxOf(priced.amountIn)
        if (!isUnits(input)) return []
        const token = pair.input.kind === 'token'
        const gas = SWAP_GAS_ESTIMATE + (token ? 2n * APPROVAL_GAS_ESTIMATE : 0n)
        const cost = gas * fees.maxFeePerGas
        return [{
          from: request.from,
          to: request.to,
          mechanism: 'swap',
          input,
          output: request.amount,
          fee: { asset: ethereumAsset('mainnet', NATIVE_SYMBOL), amount: cost },
          // The most the quote allows for the transactions, on the Ether balance beside what a coin swap takes in; `networkFor` reads the swap's own gas once the payee is known.
          network: { kind: 'gas', asset: ethereumAsset('mainnet', NATIVE_SYMBOL), amount: cost },
          rate: 'up to 0.5% above the quote',
          expiresAt: deps.now() + (token ? TOKEN_QUOTE_LIFETIME_MS : QUOTE_LIFETIME_MS),
          duration: token ? TOKEN_DURATION : COIN_DURATION,
          custody: 'none',
          whoCanStop: ['nobody'],
          ifItFails: IF_IT_FAILS,
          target: pair.deployment.router
        }]
      } catch {
        return []
      }
    },

    async networkFor (leg: Leg, payee: string, signal): Promise<NetworkCost | null | undefined> {
      const pair = readSwapPair(leg.from, leg.to)
      const to = readPayee(payee)
      // A token's router call can be simulated only once its allowances are mined, so the quote's allowance for it stands.
      if (deps.estimateGas === undefined || pair === undefined || pair.input.kind !== 'coin' || leg.mechanism !== 'swap' || 'reason' in to) return undefined
      try {
        const fees = await deps.ethereumFees(signal)
        if (!ethFeesInBounds(fees)) return null
        // The call the executor signs, priced as it prices it at its turn: the router call the cap the person confirmed (or a lower price) allows, estimated by the node, and a quarter more.
        const priced = await priceRoutes(deps.call, pair, leg.output, signal)
        if (priced === null || priced.amountIn > leg.input) return null
        const cap = amountInMaxOf(priced.amountIn) < leg.input ? amountInMaxOf(priced.amountIn) : leg.input
        const swap = swapCall({ pair, route: priced.route, amountOut: leg.output, amountInMax: cap, recipient: to.address, deadline: BigInt(Math.floor(leg.expiresAt / 1000)) })
        const read = await deps.estimateGas({ to: swap.to, data: swap.data, value: swap.value }, signal)
        if (read === null) return null
        const estimate = BigInt(read)
        if (estimate < 21_000n || estimate > SWAP_GAS_LIMIT) return null
        return { kind: 'gas', asset: ethereumAsset('mainnet', NATIVE_SYMBOL), amount: ethFeeOf(gasLimitOf(estimate, SWAP_GAS_LIMIT), fees) }
      } catch {
        return null
      }
    },

    async checkDestination (leg: Leg, destination: string): Promise<string | undefined> {
      if (readSwapPair(leg.from, leg.to) === undefined || leg.mechanism !== 'swap') return 'not a leg of this facilitator'
      const payee = readPayee(destination)
      return 'reason' in payee ? payee.message : undefined
    },

    async prepare (leg: Leg, details: PrepareDetails): Promise<PreparedLeg> {
      const pair = readSwapPair(leg.from, leg.to)
      if (pair === undefined || leg.mechanism !== 'swap') throw new UniswapRefusal('leg', 'not a leg of this facilitator')
      if (leg.target === undefined || leg.target.toLowerCase() !== pair.deployment.router.toLowerCase()) throw new UniswapRefusal('leg', 'the leg does not name the router the browser pins')
      const payee = readPayee(details.destination)
      if ('reason' in payee) throw new UniswapRefusal(payee.reason, payee.message)
      return { input: leg.input, output: leg.output, fee: leg.fee, target: pair.deployment.router }
    }
  }
}
