// The functions of the facilitator code over THORChain's swap: Bitcoin for Ether or USDC, or either of them for Bitcoin, through a
// deposit the person signs. `quote` asks the node for the price of a pair and an amount and sends it nothing else, so it serves every
// ranking and every render of the sheet without telling THORChain who pays or is paid. `check` and `prepare` run after Pay: `prepare`
// reads the vaults and a fresh quote again (a vault named long ago may be retired), writes the memo itself, compares it with the
// node's, and answers the deposit. What the leg keeps is enough to follow it to its payout (`keep.ts`, `payout.ts`).
import { bytesToHex } from '@noble/hashes/utils.js'
import type { IntegrationCallContext, IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import { MAX_QUOTED_FEE_RATE } from '../../../payments/fees.js'
import type { AssetRef } from '../../../payments/types.js'
import { isUnits } from '../../../payments/units.js'
import type { BtcNetwork } from '../../coin-lib/btc/btc-address.js'
import { MAINNET_CHAIN_ID } from '../../coin-lib/eth/tokens.js'
import { encodeApprove, encodeDepositWithExpiry } from './calls.js'
import { readKeep, writeKeep } from './keep.js'
import { createSwapReads } from './node-reads.js'
import type { SwapReads } from './node-reads.js'
import { followSwap } from './payout.js'
import { pinnedRouter } from './router.js'
import type { SwapQuote, SwapQuoteRequest } from './thornode.js'
import { fromThorUnits, quantized, thorPairOf, toThorUnits, toThorUnitsCeil } from './thorchain-assets.js'
import type { ThorAsset } from './thorchain-assets.js'
import { contractRefusal, destinationRefusal, ethereumRouter, quoteRefusal, vaultsFor } from './thorchain-checks.js'
import { expectedFor, limitOf, MAX_OP_RETURN_BYTES, swapMemo } from './thorchain-memo.js'

/** How long a quoted price is shown as current. The node ends its quotes by a clock of its own, which may run ahead of this computer's, so the time it names only shortens this. */
export const QUOTE_LIFETIME_MS = 5 * 60_000
/** The node calls a quote makes at most: one to learn the rate, two to land on an input that pays out enough. */
export const MAX_QUOTE_CALLS = 3
/** What the first call prices, in THORChain units: a few hundred dollars, only to learn the going rate. *Provisional*. */
const PROBE_THOR: Readonly<Record<string, bigint>> = { 'BTC.BTC': 1_000_000n, 'ETH.ETH': 10_000_000n, USDC: 50_000_000_000n }
/** The most gas a deposit of Ether to the router may be given, whatever the node estimates. */
export const DEPOSIT_GAS_LIMIT = 250_000
/** What a token deposit is given: the allowance it needs does not exist yet when the deposit would be estimated. */
export const TOKEN_DEPOSIT_GAS = 250_000
/** What the allowance that comes before a token deposit is given. */
export const APPROVAL_GAS = 70_000
/** Extra input over the straight-line estimate, in basis points, for the first and the second try: a bigger swap moves the price against itself. */
const FIRST_MARGIN_BPS = 50n
const SECOND_MARGIN_BPS = 150n

const IF_IT_FAILS = 'THORChain sends a swap it cannot finish back to the address your deposit came from, less its fees. A deposit under its minimum may not come back at all. Nothing leaves your wallet until you confirm each signature.'
const FALLBACK_SECONDS = { BTC: 3600, ETH: 900 }
/** How long a deposit may wait, signed, before it is never sent: a router refuses it afterwards, and a vault named long ago may be retired. */
const UNCHECKED_DESTINATION = 'the destination could not be checked for a contract'

export const DEPOSIT_VALID_MS = 10 * 60_000
/** The longest a person is given to sign one transaction in the wallet's sheet. */
export const SHEET_DEADLINE_MS = 60_000

export interface SwapRowOptions {
  readonly now?: () => number
  /** The network Bitcoin addresses are for: `mainnet` as shipped. */
  readonly network?: BtcNetwork
}

const record = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
const assetOf = (value: unknown): AssetRef => ({ code: String(record(value)['standard']), asset: String(record(value)['asset']) })
const wire = (asset: AssetRef): { standard: string, asset: string } => ({ standard: asset.code, asset: asset.asset })
const unitsOf = (value: unknown): bigint | undefined => typeof value === 'string' && /^\d{1,60}$/.test(value) ? BigInt(value) : undefined

const probeOf = (asset: ThorAsset): bigint => PROBE_THOR[asset.notation] ?? PROBE_THOR[asset.ref.asset] ?? 1_000_000n
/** The input estimate for `required` units out when `spent` units in paid out `got`, with the margin on top. */
const scaled = (spent: bigint, got: bigint, required: bigint, margin: bigint): bigint => (spent * required * (10_000n + margin) + got * 10_000n - 1n) / (got * 10_000n)

function secondsOf (quote: SwapQuote, chain: ThorAsset['chain']): { expected: number, worst: number } {
  const stated = quote.totalSwapSeconds > 0 ? quote.totalSwapSeconds : quote.inboundConfirmationSeconds + quote.outboundDelaySeconds
  const expected = stated > 0 ? stated : FALLBACK_SECONDS[chain]
  return { expected, worst: Math.max(expected * 4, 3600) }
}

/** THORChain's rate for a Bitcoin vault as a whole number of satoshis per virtual byte, or undefined when it names none. */
function rateOf (rate: bigint | null): number | undefined {
  return rate === null || rate <= 0n ? undefined : Number(rate)
}

export function createSwapRow (host: Pick<OrivonIntegrationHost, 'refusal'>, options: SwapRowOptions = {}): IntegrationImplementation {
  const now = options.now ?? Date.now
  const network = options.network ?? 'mainnet'
  // A refusal is the answer to the payee itself and ends a later leg; anything that may read differently on another look is told as the service not answering, which is asked again.
  const refuse = (words: string): never => { throw host.refusal(words) }
  const notNow = (words: string): never => { throw Object.assign(new Error(words), { code: 'unavailable' }) }
  const readsOf = (context: IntegrationCallContext): SwapReads => createSwapReads(context, host)

  /** Whether an Ethereum leg can be paid and proven now: the chain is mainnet and a node proves what is at the router. */
  async function usable (reads: SwapReads): Promise<boolean> {
    if (await reads.chainId().catch(() => null) !== MAINNET_CHAIN_ID) return false
    const router = pinnedRouter(MAINNET_CHAIN_ID)?.contract ?? ''
    return await reads.code(router).then((code) => code.length > 0, () => false)
  }

  /** Why the payout of `to` cannot go to `destination`, or undefined: not an address of that chain, one that could not give the funds back, or a contract for an Ether payout. */
  async function destinationProblem (reads: SwapReads, to: ThorAsset, destination: string): Promise<string | undefined> {
    const unusable = destinationRefusal(to, destination, network)
    if (unusable !== undefined) return unusable
    if (to.kind !== 'ether') return undefined
    const code = await reads.code(destination).catch(() => null)
    return code === null ? UNCHECKED_DESTINATION : contractRefusal(to, code)
  }

  async function quoteLeg (reads: SwapReads, from: ThorAsset, to: ThorAsset, request: { from: unknown, to: unknown }, amount: bigint): Promise<Record<string, unknown> | undefined> {
    const limit = toThorUnitsCeil(to, amount)
    if (limit <= 0n) return undefined
    const required = expectedFor(limit)
    const read = vaultsFor(await reads.vaults(), { from, to }, network)
    if ('refusal' in read) return undefined
    const feeRate = from.chain === 'BTC' ? rateOf(read.vault.gasRate) : undefined
    // A rate above what the browser pays leaves the leg out: a deposit at it would never be signed.
    if (feeRate !== undefined && feeRate > MAX_QUOTED_FEE_RATE) return undefined
    const ask = async (spent: bigint): Promise<SwapQuote> => await reads.quote({ from: from.notation, to: to.notation, amount: spent })
    let spent = quantized(from, probeOf(from))
    let quote = await ask(spent)
    for (let attempt = 1; attempt < MAX_QUOTE_CALLS; attempt += 1) {
      if (quote.expectedAmountOut <= 0n) return undefined
      spent = quantized(from, scaled(spent, quote.expectedAmountOut, required, attempt === 1 ? FIRST_MARGIN_BPS : SECOND_MARGIN_BPS))
      quote = await ask(spent)
      if (limitOf(quote.expectedAmountOut) >= limit) break
    }
    if (limitOf(quote.expectedAmountOut) < limit || quoteRefusal(quote, { from, to, amount: spent, now: now() }, read.vault) !== undefined) return undefined
    const input = fromThorUnits(from, spent)
    const output = fromThorUnits(to, limitOf(quote.expectedAmountOut))
    if (!isUnits(input) || !isUnits(output) || output < amount) return undefined
    const common = {
      from: { ...record(request.from) },
      to: { ...record(request.to) },
      mechanism: 'swap',
      input: String(input),
      output: String(output),
      fee: { asset: { ...record(request.to) }, amount: String(fromThorUnits(to, quote.fees.total)) },
      expiresAt: Math.min(quote.expiresAt, now() + QUOTE_LIFETIME_MS),
      duration: secondsOf(quote, from.chain),
      custody: 'network',
      whoCanStop: ['network'],
      ifItFails: IF_IT_FAILS
    }
    if (from.chain === 'BTC') {
      return { ...common, shape: 'deposit', contracts: [], steps: 1, memoBytes: MAX_OP_RETURN_BYTES, ...(feeRate === undefined ? {} : { feeRate }) }
    }
    const router = ethereumRouter()
    const token = from.token?.contract
    return {
      ...common,
      shape: 'calls',
      target: router,
      contracts: token === undefined ? [router] : [token, router],
      steps: token === undefined ? 1 : 2,
      gas: token === undefined ? [DEPOSIT_GAS_LIMIT] : [APPROVAL_GAS, TOKEN_DEPOSIT_GAS]
    }
  }

  /** The two assets of a leg this swap serves, or a refusal. */
  const pairOf = (leg: unknown): { from: ThorAsset, to: ThorAsset } => thorPairOf(assetOf(record(leg)['from']), assetOf(record(leg)['to'])) ?? refuse('not a leg of this swap')

  return {
    quote: async (context, request) => {
      const { from, to, amount } = record(request)
      const wanted = unitsOf(amount)
      // Only a quote for an amount to deliver: what goes in is found from what must come out.
      const pair = thorPairOf(assetOf(from), assetOf(to))
      if (pair === undefined || wanted === undefined || wanted <= 0n) return { legs: [] }
      const reads = readsOf(context)
      if (!await usable(reads)) return { legs: [] }
      const leg = await quoteLeg(reads, pair.from, pair.to, { from, to }, wanted)
      return { legs: leg === undefined ? [] : [leg] }
    },

    check: async (context, leg, destination) => {
      const pair = thorPairOf(assetOf(record(leg)['from']), assetOf(record(leg)['to']))
      if (pair === undefined) return { refused: 'not a leg of this swap' }
      const problem = await destinationProblem(readsOf(context), pair.to, String(destination))
      return problem === undefined ? {} : { refused: problem }
    },

    prepare: async (context, leg, details) => {
      const pair = pairOf(leg)
      const { from, to } = pair
      const destination = record(details)['destination']
      const input = unitsOf(record(leg)['input'])
      const promised = unitsOf(record(leg)['output'])
      if (typeof destination !== 'string' || input === undefined || promised === undefined) return refuse('not a leg of this swap')
      const reads = readsOf(context)
      if (!await usable(reads)) return notNow('the payment could not be checked: no node proves what is on Ethereum')
      const problem = await destinationProblem(reads, to, destination)
      if (problem === UNCHECKED_DESTINATION) return notNow(problem)
      if (problem !== undefined) return refuse(problem)
      const amount = toThorUnits(from, input)
      if (amount <= 0n || fromThorUnits(from, amount) !== input) return refuse('THORChain counts eight decimals and this amount has more')
      // The vaults are read again and never kept: the one the quote named may have been retired since.
      const read = vaultsFor(await reads.vaults(), pair, network)
      if ('refusal' in read) return notNow(read.refusal)
      const { vault } = read
      const asked: SwapQuoteRequest = { from: from.notation, to: to.notation, amount, destination }
      const quote = await reads.quote(asked)
      const refused = quoteRefusal(quote, { from, to, amount, destination, now: now() }, vault)
      if (refused !== undefined) return notNow(refused)
      // What the person confirmed is the least it pays out, so a price that moved in their favour changes nothing they saw and one that moved against them is a change, which they confirm again.
      const least = limitOf(quote.expectedAmountOut)
      const holds = least >= toThorUnits(to, promised)
      const output = holds ? promised : fromThorUnits(to, least)
      const fee = holds ? record(record(leg)['fee'])['amount'] as string : String(fromThorUnits(to, quote.fees.total))
      const limit = toThorUnits(to, output)
      if (limit <= 0n) return refuse('the least the swap pays out cannot be told')
      const memo = swapMemo(to, destination, limit)
      const payout = { chain: to.chain, kind: to.kind, to: destination, asset: to.notation, ...(to.token === undefined ? {} : { token: to.token.contract }), min: String(output) }
      const answer = { input: String(input), output: String(output), fee: { asset: wire(to.ref), amount: fee } }

      if (from.chain === 'BTC') {
        if (new TextEncoder().encode(memo).length > MAX_OP_RETURN_BYTES) return refuse('the memo does not fit in a Bitcoin data output')
        const feeRate = rateOf(vault.gasRate)
        if (feeRate !== undefined && feeRate > MAX_QUOTED_FEE_RATE) return notNow('THORChain asks a fee rate above what Orivon pays')
        return {
          ...answer,
          target: vault.address,
          steps: [{ kind: 'deposit', to: vault.address, amount: String(input), memo, ...(feeRate === undefined ? {} : { feeRate }), sendBy: now() + DEPOSIT_VALID_MS }],
          keep: writeKeep({ source: 'BTC', payout, sent: String(input) })
        }
      }

      const router = ethereumRouter()
      const token = from.token?.contract ?? null
      const expiration = BigInt(Math.floor(Math.min(quote.expiresAt, now() + DEPOSIT_VALID_MS) / 1000))
      if (Number(expiration) * 1000 - now() < 2 * SHEET_DEADLINE_MS) return notNow('the quote lapses before the signatures could be made')
      const call = (callTo: string, value: bigint, data: Uint8Array): Record<string, unknown> => ({ kind: 'sign', standard: 'ETH_0_1', request: { chainId: MAINNET_CHAIN_ID, to: callTo, value: String(value), data: `0x${bytesToHex(data)}` } })
      const keep = writeKeep({ source: 'ETH', payout, deposit: { vault: vault.address, asset: token, amount: String(input), router } })
      // What cannot be read back would leave the leg with no way to be followed, so nothing is answered for it.
      if (readKeep(keep) === null) return refuse('the swap cannot be kept')
      return {
        ...answer,
        target: router,
        // The allowance is exactly the amount deposited, so what the router can pull is what the person confirmed and nothing is left over.
        steps: [
          ...(token === null ? [] : [call(token, 0n, encodeApprove(router, input))]),
          call(router, token === null ? input : 0n, encodeDepositWithExpiry(vault.address, token, input, memo, expiration)),
          { kind: 'wait' }
        ],
        keep
      }
    },

    status: async (context, transaction, kept) => {
      const keep = readKeep(kept)
      // A note this version cannot read is a failure to answer and never an end: coins may be on their way.
      if (keep === null) throw new Error('the kept swap cannot be read')
      return await followSwap(readsOf(context), keep, transaction as string)
    },

    // A THORChain swap asks nothing of the person after its deposit: a failed swap is sent back by THORChain.
    next: async () => refuse('this swap asks for no later step')
  }
}
