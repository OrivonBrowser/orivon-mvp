// The functions of FACILITATOR_0_2 for a swap through Uniswap. A quote prices the routes with one batched read of the person's Ethereum node and says nothing about who pays or is
// paid. `prepare` checks the destination, prices again, and writes the transactions the person signs; nothing is sent to anyone. The browser follows the swap by the person's own
// transaction, which pays the destination itself, so `status` has nothing to add, and there is no later step.

import { bytesToHex } from '@noble/hashes/utils.js'
import type { CodeHandle, IntegrationCallContext, IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import { ETHEREUM_CODE } from './declaration.js'
import { MAINNET } from './contracts.js'
import { amountInMaxOf, contractsOf, gasOf, MAX_UNITS, priceRoutes, readPayee, readSwapPair, transactionsOf } from './swap.js'
import type { Call, SwapPair, WireAsset } from './swap.js'

/** How long a quoted price is shown as current. */
export const QUOTE_LIFETIME_MS = 60_000
/** A token payment signs two allowances and waits for each to be mined and proven before the swap, so its quote lasts longer. */
export const TOKEN_QUOTE_LIFETIME_MS = 240_000

const COIN_DURATION = { expected: 60, worst: 1800 }
const TOKEN_DURATION = { expected: 120, worst: 3600 }
const IF_IT_FAILS = "Nothing leaves your wallet until you confirm each signature. A swap that cannot be filled within the limit reverts and costs only the network fee; the allowance Permit2 gives the router ends with the quote; what remains of the token's allowance to Permit2 stays until it is spent or revoked."

interface WireFee { readonly asset: WireAsset, readonly amount: string }

/** The leg as the browser hands it back: the quote this page gave. */
interface WireLeg {
  readonly from: WireAsset
  readonly to: WireAsset
  readonly mechanism: string
  readonly input: string
  readonly output: string
  readonly fee: WireFee
  readonly expiresAt: number
  readonly target?: string
}

const DECIMAL = /^\d{1,60}$/

function unitsOf (text: unknown): bigint | undefined {
  if (typeof text !== 'string' || !DECIMAL.test(text)) return undefined
  const units = BigInt(text)
  return units > 0n && units <= MAX_UNITS ? units : undefined
}

const unavailable = (message: string): Error => Object.assign(new Error(message), { code: 'unavailable' })

/**
 * The read of the person's Ethereum node, asked with `proof: 'only'`: an answer no node proved is no answer, since the price sets what the swap may spend. Null when no node
 * answers, or its chain is not the one the swap runs on.
 */
async function proven (context: IntegrationCallContext): Promise<Call | null> {
  const handle: CodeHandle | null = await context.use(ETHEREUM_CODE, { proof: 'only' }).catch(() => null)
  if (handle === null) return null
  const ask = async (fn: string, args: readonly unknown[]): Promise<unknown> => {
    const run = handle[fn] as ((...given: unknown[]) => Promise<unknown>) | undefined
    const answer = await run?.(...args) as { value?: unknown, proven?: unknown } | undefined
    if (answer?.proven !== true) throw unavailable('the Ethereum read was not proven')
    return answer.value
  }
  if (await ask('chainId', []).catch(() => null) !== MAINNET.chainId) return null
  return async (to, data) => {
    const answer = await ask('call', [{ to, data }, 'latest', { ccipRead: false }]).catch(() => null) as { data?: unknown } | null
    return answer?.data instanceof Uint8Array ? answer.data : null
  }
}

/** The pair a leg is when it is a leg this page quoted: a swap it serves, to the pinned router, for amounts that are units. */
function legOf (leg: WireLeg): { readonly pair: SwapPair, readonly input: bigint, readonly output: bigint } | undefined {
  const pair = leg.mechanism === 'swap' ? readSwapPair(leg.from, leg.to) : undefined
  const input = unitsOf(leg.input)
  const output = unitsOf(leg.output)
  return pair === undefined || input === undefined || output === undefined || leg.target?.toLowerCase() !== MAINNET.router.toLowerCase() ? undefined : { pair, input, output }
}

export function createSwapRow (surface: Pick<OrivonIntegrationHost, 'refusal'>, now: () => number = Date.now): IntegrationImplementation {
  return {
    async quote (context, ...args) {
      const request = args[0] as { readonly from: WireAsset, readonly to: WireAsset, readonly amount?: string }
      const pair = readSwapPair(request.from, request.to)
      const amount = unitsOf(request.amount)
      if (pair === undefined || amount === undefined) return { legs: [] }
      const call = await proven(context)
      const priced = call === null ? null : await priceRoutes(call, pair, amount)
      if (priced === null) return { legs: [] }
      const input = amountInMaxOf(priced.amountIn)
      if (input > MAX_UNITS) return { legs: [] }
      const token = pair.input !== undefined
      return {
        legs: [{
          from: { ...request.from },
          to: { ...request.to },
          mechanism: 'swap',
          input: input.toString(),
          output: amount.toString(),
          // The pool's fee is inside the price; the browser adds the network's fee from the gas of each signature.
          fee: { asset: { standard: 'ETH_0_1', asset: 'ETH' }, amount: '0' },
          rate: 'up to 0.5% above the quote',
          expiresAt: now() + (token ? TOKEN_QUOTE_LIFETIME_MS : QUOTE_LIFETIME_MS),
          duration: { ...(token ? TOKEN_DURATION : COIN_DURATION) },
          custody: 'none',
          whoCanStop: ['nobody'],
          ifItFails: IF_IT_FAILS,
          target: MAINNET.router,
          contracts: [...contractsOf(pair)],
          steps: gasOf(pair).length,
          gas: [...gasOf(pair)]
        }]
      }
    },

    async check (_context, ...args) {
      const [leg, destination] = args as [WireLeg, string]
      if (leg.mechanism !== 'swap' || readSwapPair(leg.from, leg.to) === undefined) return { refused: 'not a leg of this facilitator' }
      const payee = readPayee(destination)
      return 'refused' in payee ? { refused: payee.refused } : {}
    },

    async prepare (context, ...args) {
      const [leg, details] = args as [WireLeg, { readonly destination: string }]
      const read = legOf(leg)
      if (read === undefined) throw surface.refusal('not a leg of this facilitator')
      const payee = readPayee(details.destination)
      if ('refused' in payee) throw surface.refusal(payee.refused)
      if (!(leg.expiresAt > now())) throw surface.refusal('the quote has ended; ask for the payment again')
      const call = await proven(context)
      const priced = call === null ? null : await priceRoutes(call, read.pair, read.output)
      if (priced === null) throw unavailable('no pool prices the swap now')
      if (priced.amountIn > read.input) throw surface.refusal('the price has moved past the limit that was confirmed')
      // What the swap may spend is the confirmed limit or, when the price is lower now, that price and its margin: no wrap and no allowance is above the fresh quote.
      const cap = amountInMaxOf(priced.amountIn) < read.input ? amountInMaxOf(priced.amountIn) : read.input
      const transactions = transactionsOf({ pair: read.pair, route: priced.route, amountOut: read.output, amountInMax: cap, recipient: payee.address, deadline: BigInt(Math.floor(leg.expiresAt / 1000)) })
      return {
        input: leg.input,
        output: leg.output,
        fee: { asset: { ...leg.fee.asset }, amount: leg.fee.amount },
        target: MAINNET.router,
        steps: transactions.map(({ to, value, data }) => ({ kind: 'sign', standard: 'ETH_0_1', request: { chainId: MAINNET.chainId, to, value: value.toString(), data: `0x${bytesToHex(data)}` } }))
      }
    },

    // The person's own transaction pays the destination, and the browser reads it: there is nothing to say about it, and nothing to sign later.
    async status () {
      return { state: 'waiting' }
    },

    async next () {
      throw surface.refusal('this swap has no later step')
    }
  }
}
