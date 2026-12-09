// The THORChain leg: Bitcoin for Ether or USDC, or either of them for Bitcoin, swapped by THORChain's pools through a deposit the
// person signs. `quote` asks the node for the price of a pair and an amount and sends it nothing else, so it serves every ranking and
// every render of the sheet without telling THORChain who pays or is paid; `prepare` runs after Pay, writes the memo itself,
// sends the destination once to have the node's own memo to compare, and returns the vault or router the deposit goes to.

import type { BtcNetwork } from '../../wallet/btc/btc-address.js'
import { MAINNET_CHAIN_ID } from '../../wallet/eth/tokens.js'
import { ethereumAsset, NATIVE_SYMBOL } from '../assets.js'
import type { SwapQuote, SwapQuoteRequest } from '../clients/thornode.js'
import type { AgreedVault } from '../clients/thornode-quorum.js'
import { FeeUnreadable } from '../facilitator.js'
import type { Facilitator, PrepareDetails, PreparedLeg } from '../facilitator.js'
import { btcPricedRate, btcRateInBounds, ethFeesInBounds } from '../fees.js'
import { gasReserve } from '../gas-reserve.js'
import type { EthFees } from '../fees.js'
import type { AssetRef, Leg, LegRequest, NetworkCost, QuotedLeg } from '../types.js'
import { isUnits } from '../units.js'
import { fromThorUnits, quantized, thorPairOf, toThorUnits, toThorUnitsCeil } from './thorchain-assets.js'
import type { ThorAsset } from './thorchain-assets.js'
import { contractRefusal, destinationRefusal, ethereumRouter, quoteRefusal, vaultsFor } from './thorchain-checks.js'
import { expectedFor, limitOf, MAX_OP_RETURN_BYTES } from './thorchain-memo.js'

export const THORCHAIN_ID = 'builtin:thorchain'
export const THORCHAIN_ORIGIN = 'orivon://thorchain'
/** The name the registry row and the sheet show. */
export const THORCHAIN_NAME = 'THORChain (built in)'

/** The node calls a quote makes at most: one to learn the rate, two to land on an input that pays out enough. */
export const MAX_QUOTE_CALLS = 3
/** What the first call prices, in THORChain units: a few hundred dollars, only to learn the going rate. *Provisional*. */
const PROBE_THOR: Readonly<Record<string, bigint>> = { 'BTC.BTC': 1_000_000n, 'ETH.ETH': 10_000_000n, USDC: 50_000_000_000n }
/** Extra input over the straight-line estimate, in basis points, for the first and the second try: a bigger swap moves the price against itself. */
const FIRST_MARGIN_BPS = 50n
const SECOND_MARGIN_BPS = 150n

const IF_IT_FAILS = 'THORChain sends a swap it cannot finish back to the address your deposit came from, less its fees. A deposit under its minimum may not come back at all. Nothing leaves your wallet until you confirm each signature.'
const FALLBACK_SECONDS = { BTC: 3600, ETH: 900 }

export type ThorchainRefusalReason = 'leg' | 'destination' | 'amount' | 'halted' | 'vault' | 'disagreement' | 'quote' | 'memo' | 'unchecked'

/** A leg that is not prepared. The message is for the person's log. */
export class ThorchainRefusal extends Error {
  override readonly name = 'ThorchainRefusal'
  constructor (readonly reason: ThorchainRefusalReason, message: string) { super(message) }
}

/** What the facilitator reads of THORChain, one call each; main implements it over the THORNode standard. */
export interface ThornodeReads {
  quote: (request: SwapQuoteRequest, signal?: AbortSignal) => Promise<SwapQuote>
  /** The vaults the operators agree on, each with the operators that named it. */
  inboundAddresses: (signal?: AbortSignal) => Promise<readonly AgreedVault[]>
}

export interface ThorchainDeps {
  readonly now: () => number
  /** Whether a mainnet Ethereum receipt can be proven: provisionally, that the person's first Ethereum node is on and working (`src/main/payments/receipts-provable.ts`). While it cannot, an Ethereum leg could never be called done and gets no route. */
  readonly receiptsProvable: () => boolean
  /** The chain id the wallet's Ethereum reads answer on, or null. */
  readonly ethereumChain: (signal?: AbortSignal) => Promise<number | null>
  /** What the Ethereum node says a transaction should pay now, or null: the gas of an Ether or token deposit is reserved at it, and without it there is no such deposit to offer. */
  readonly ethereumFees: (signal?: AbortSignal) => Promise<EthFees | null>
  /** Satoshis per virtual byte for the next block or two, or null: a Bitcoin deposit is built at it or at THORChain's rate, whichever is higher. */
  readonly bitcoinFeeRate: (signal?: AbortSignal) => Promise<number | null>
  /** The network Bitcoin addresses are for: `mainnet` as shipped. */
  readonly bitcoinNetwork: BtcNetwork
  readonly thornode: ThornodeReads
  /** The code at an Ethereum address, empty for an account: read before an Ether payout is promised to it. */
  readonly code: (address: string, signal?: AbortSignal) => Promise<Uint8Array>
}

const probeOf = (asset: ThorAsset): bigint => PROBE_THOR[asset.notation] ?? PROBE_THOR[asset.ref.asset] ?? 1_000_000n

/** The input estimate for `required` units out when `spent` units in paid out `got`, with the margin on top. */
const scaled = (spent: bigint, got: bigint, required: bigint, margin: bigint): bigint => (spent * required * (10_000n + margin) + got * 10_000n - 1n) / (got * 10_000n)

function secondsOf (quote: SwapQuote, chain: ThorAsset['chain']): { expected: number, worst: number } {
  const stated = quote.totalSwapSeconds > 0 ? quote.totalSwapSeconds : quote.inboundConfirmationSeconds + quote.outboundDelaySeconds
  const expected = stated > 0 ? stated : FALLBACK_SECONDS[chain]
  return { expected, worst: Math.max(expected * 4, 3600) }
}

export function createThorchainFacilitator (deps: ThorchainDeps): Facilitator {
  /** The swap's two assets when this facilitator serves the pair and the Ethereum side can be paid and proven now: every pair has one Ethereum side. */
  async function usable (from: AssetRef, to: AssetRef, signal: AbortSignal | undefined): Promise<{ from: ThorAsset, to: ThorAsset } | undefined> {
    const pair = thorPairOf(from, to)
    if (pair === undefined || !deps.receiptsProvable()) return undefined
    return await deps.ethereumChain(signal).catch(() => null) === MAINNET_CHAIN_ID ? pair : undefined
  }

  /**
   * What the deposit costs the network, as the executor will pay it: the most gas an Ether deposit may be given, or the allowance and the deposit of a token, at the fee
   * cap, in Ether; or the rate a Bitcoin deposit is built at, which is the wallet's or THORChain's if that is higher, with the memo's data output at its largest.
   * A `FeeUnreadable` when the going fee cannot be read or is above what the browser pays: such a deposit is not offered.
   */
  async function networkOf (from: ThorAsset, vaultRate: bigint | null, signal: AbortSignal | undefined): Promise<NetworkCost> {
    if (from.chain === 'ETH') {
      const fees = await deps.ethereumFees(signal).catch((): null => null)
      if (!ethFeesInBounds(fees)) throw new FeeUnreadable()
      return { kind: 'gas', asset: ethereumAsset('mainnet', NATIVE_SYMBOL), amount: gasReserve({ kind: 'router-deposit', input: from.kind === 'ether' ? 'coin' : 'token' }, fees) }
    }
    const wallet = await deps.bitcoinFeeRate(signal).catch((): null => null)
    if (!btcRateInBounds(wallet)) throw new FeeUnreadable()
    const rate = Math.max(wallet, vaultRate === null ? 0 : Number(vaultRate))
    if (!btcRateInBounds(rate)) throw new FeeUnreadable()
    return { kind: 'bitcoin', rate: btcPricedRate(rate), dataBytes: MAX_OP_RETURN_BYTES }
  }

  async function quoteLeg (request: LegRequest, pair: { from: ThorAsset, to: ThorAsset }, signal: AbortSignal | undefined): Promise<QuotedLeg | undefined> {
    const { from, to } = pair
    const limit = toThorUnitsCeil(to, request.amount)
    if (limit <= 0n) return undefined
    const required = expectedFor(limit)
    const read = vaultsFor(await deps.thornode.inboundAddresses(signal), pair, deps.bitcoinNetwork)
    if ('refusal' in read) return undefined
    const network = await networkOf(from, read.vault.gasRate, signal)
    const ask = async (amount: bigint): Promise<SwapQuote> => await deps.thornode.quote({ from: from.notation, to: to.notation, amount }, signal)
    let spent = quantized(from, probeOf(from))
    let quote = await ask(spent)
    for (let attempt = 1; attempt < MAX_QUOTE_CALLS; attempt += 1) {
      if (quote.expectedAmountOut <= 0n) return undefined
      spent = quantized(from, scaled(spent, quote.expectedAmountOut, required, attempt === 1 ? FIRST_MARGIN_BPS : SECOND_MARGIN_BPS))
      quote = await ask(spent)
      if (limitOf(quote.expectedAmountOut) >= limit) break
    }
    if (limitOf(quote.expectedAmountOut) < limit || quoteRefusal(quote, { from, to, amount: spent, now: deps.now() }, read.vault) !== undefined) return undefined
    const input = fromThorUnits(from, spent)
    const output = fromThorUnits(to, limitOf(quote.expectedAmountOut))
    if (!isUnits(input) || !isUnits(output) || output < request.amount) return undefined
    return {
      from: request.from,
      to: request.to,
      mechanism: 'swap',
      input,
      output,
      fee: { asset: request.to, amount: fromThorUnits(to, quote.fees.total) },
      network,
      expiresAt: quote.expiresAt,
      duration: secondsOf(quote, from.chain),
      custody: 'network',
      whoCanStop: ['network'],
      ifItFails: IF_IT_FAILS
    }
  }

  /** Why the payout of `to` cannot go to `destination`, or undefined: not an address of that chain, one that could not give the funds back, or a contract for an Ether payout. */
  async function destinationProblem (to: ThorAsset, destination: string, signal: AbortSignal | undefined): Promise<{ readonly reason: 'destination' | 'unchecked', readonly text: string } | undefined> {
    const unusable = destinationRefusal(to, destination, deps.bitcoinNetwork)
    if (unusable !== undefined) return { reason: 'destination', text: unusable }
    if (to.kind !== 'ether') return undefined
    const code = await deps.code(destination, signal).catch(() => null)
    if (code === null) return { reason: 'unchecked', text: 'the destination could not be checked for a contract' }
    const held = contractRefusal(to, code)
    return held === undefined ? undefined : { reason: 'destination', text: held }
  }

  return {
    id: THORCHAIN_ID,
    origin: THORCHAIN_ORIGIN,
    mechanisms: ['swap'],
    serves: (from, to) => thorPairOf(from, to) !== undefined && deps.receiptsProvable(),

    async quote (request: LegRequest, signal): Promise<readonly QuotedLeg[]> {
      if (!isUnits(request.amount)) return []
      try {
        const pair = await usable(request.from, request.to, signal)
        const leg = pair === undefined ? undefined : await quoteLeg(request, pair, signal)
        return leg === undefined ? [] : [leg]
      } catch (error) {
        if (error instanceof FeeUnreadable) throw error
        return []
      }
    },

    async checkDestination (leg: Leg, destination: string, signal): Promise<string | undefined> {
      const pair = leg.facilitator === THORCHAIN_ID && leg.mechanism === 'swap' ? thorPairOf(leg.from, leg.to) : undefined
      return pair === undefined ? 'not a leg of this facilitator' : (await destinationProblem(pair.to, destination, signal))?.text
    },

    async prepare (leg: Leg, details: PrepareDetails, signal): Promise<PreparedLeg> {
      const pair = leg.facilitator === THORCHAIN_ID && leg.mechanism === 'swap' ? await usable(leg.from, leg.to, signal) : undefined
      if (pair === undefined) throw new ThorchainRefusal('leg', 'not a leg of this facilitator')
      const { from, to } = pair
      const unusable = await destinationProblem(to, details.destination, signal)
      if (unusable !== undefined) throw new ThorchainRefusal(unusable.reason, unusable.text)
      const amount = toThorUnits(from, leg.input)
      if (amount <= 0n || fromThorUnits(from, amount) !== leg.input) throw new ThorchainRefusal('amount', 'THORChain counts eight decimals and this amount has more')
      const listed = await deps.thornode.inboundAddresses(signal).catch(() => undefined)
      if (listed === undefined) throw new ThorchainRefusal('vault', 'the vaults could not be confirmed by two THORChain operators')
      const read = vaultsFor(listed, pair, deps.bitcoinNetwork)
      if ('refusal' in read) throw new ThorchainRefusal(read.disagreement === true ? 'disagreement' : 'halted', read.refusal)
      const request: SwapQuoteRequest = { from: from.notation, to: to.notation, amount, destination: details.destination }
      const quote = await deps.thornode.quote(request, signal).catch(() => { throw new ThorchainRefusal('quote', 'THORChain could not quote this swap') })
      const refused = quoteRefusal(quote, { from, to, amount, destination: details.destination, now: deps.now() }, read.vault)
      if (refused !== undefined) throw new ThorchainRefusal(refused.startsWith('the node wrote') ? 'memo' : 'quote', refused)
      // What the person confirmed is the least it pays out, so a price that moved in their favour changes nothing they saw and one that moved against them is a change.
      const confirmed = toThorUnits(to, leg.output)
      const now = limitOf(quote.expectedAmountOut)
      const holds = now >= confirmed
      return {
        input: leg.input,
        output: holds ? leg.output : fromThorUnits(to, now),
        fee: holds ? leg.fee : { asset: leg.to, amount: fromThorUnits(to, quote.fees.total) },
        target: from.chain === 'ETH' ? ethereumRouter() : read.vault.address
      }
    }
  }
}
