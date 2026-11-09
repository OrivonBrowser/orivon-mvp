// The Boltz leg: Bitcoin on chain in, a Lightning payment out. `quote` reads Boltz's fees and limits and so tells it nothing of who
// pays or is paid; every sheet render and every ranking goes through it. `prepare` is called only after the person has paid: it
// reads the invoice itself, asks Boltz for the swap with a fresh refund key, rebuilds the swap's scripts and address from its own
// inputs, bounds what Boltz asks for and when the coins come back, and keeps the swap before anything is locked.

import { hex } from '@scure/base'
import { Bolt11Error, decodeBolt11 } from '../lightning/bolt11.js'
import type { Bolt11Invoice, InvoiceNetwork } from '../lightning/bolt11.js'
import { BoltzError } from '../clients/boltz.js'
import type { BoltzCall, BoltzClient, SubmarinePair } from '../clients/boltz.js'
import { FeeUnreadable } from '../facilitator.js'
import type { Facilitator, PrepareDetails, PreparedLeg } from '../facilitator.js'
import { btcPricedRate, btcRateInBounds } from '../fees.js'
import type { AssetRef, Leg, LegRequest, QuotedLeg } from '../types.js'
import { sameAsset } from '../types.js'
import { SwapRefused, verifySwap } from './boltz-tree.js'

/** The id of the facilitator and of its row. The Boltz node of the network-node type keeps `builtin:boltz`, and a row's id is one in the registry. */
export const BOLTZ_FACILITATOR_ID = 'builtin:boltz-swap'
export const BOLTZ_NAME = 'Boltz (built in)'
export const BOLTZ_ORIGIN = 'https://api.boltz.exchange'

export const BITCOIN: AssetRef = { code: 'BTC_0_1', asset: 'BTC' }
export const LIGHTNING: AssetRef = { code: 'LN_0_1', asset: 'BTC' }

/** How long a quoted fee is shown as current. */
export const QUOTE_LIFETIME_MS = 120_000
/** The time the lockup is expected to take to confirm (three blocks, *provisional*): an invoice that lapses before this has passed would be paid after it died. */
export const LOCKUP_CONFIRMATION_SECONDS = 1800
/** The blocks between the chain's tip and the height the coins can be refunded from. A window, not Boltz's promise: *provisional*; the upper end is the sample configuration's 1008-block Taproot swap timeout plus a day, and the live service's range would settle it. */
export const SWAP_TIMEOUT_MIN_BLOCKS = 72
export const SWAP_TIMEOUT_MAX_BLOCKS = 1152
const SECONDS_PER_BLOCK = 600
const MSAT_PER_SAT = 1000n

export type BoltzNetwork = 'mainnet' | 'regtest'

const INVOICE_NETWORK: Readonly<Record<BoltzNetwork, InvoiceNetwork>> = { mainnet: 'bitcoin', regtest: 'regtest' }

export type BoltzRefusalReason = 'invoice' | 'network' | 'amount' | 'expiry' | 'limits' | 'service' | 'swap' | 'bounds' | 'leg'

/** A swap that is not made. The message is for the person's log and says nothing the invoice or the service did not already tell. */
export class BoltzRefusal extends Error {
  override readonly name = 'BoltzRefusal'
  constructor(readonly reason: BoltzRefusalReason, message: string) { super(message) }
}

/** The address a swap's refund pays when a fresh one of the person's own list is taken for it: the address and the path the wallet derives it at. */
export interface RefundAddress {
  readonly address: string
  /** A BIP-84 or BIP-86 path, such as `m/84'/0'/0'/0/7`. */
  readonly path: string
}

/** What the wallet answers when a refund asks for a fresh address: one, or the words of why it gave none. */
export type FreshRefund = ({ readonly ok: true } & RefundAddress) | { readonly ok: false, readonly reason: string }

/**
 * Asks the wallet for a fresh address. `accept` says why an address it made cannot be used, or nothing when it can, before the wallet takes the index
 * (nothing is taken until it has); no index is taken once `signal` has fired, so a wallet that answers late has taken nothing.
 */
export type AskFreshRefund = (accept: (candidate: RefundAddress) => string | undefined, signal: AbortSignal) => Promise<FreshRefund>

/** The key a swap's refund is signed with, taken from the list of swap refunds (`swapRefundPath`) and used for this swap only. */
export interface RefundKey {
  readonly index: number
  /** 33 bytes, compressed. */
  readonly publicKey: Uint8Array
  /** The name of the Account the key is of, as the wallet's pages name it; left out when the key source cannot tell. */
  readonly account?: string
}

export interface RefundKeySource {
  /** The next unused index and its key; the index is spent when this returns, so a swap that fails after it does not reuse it. */
  reserve: () => Promise<RefundKey>
}

/** Everything the refund is built from later, kept before any coins are locked. */
export interface BoltzSwapRecord {
  readonly id: string
  readonly network: BoltzNetwork
  readonly createdAt: number
  readonly invoice: string
  readonly paymentHash: string
  readonly invoiceSats: number
  readonly refundIndex: number
  readonly refundPublicKey: string
  /** The name of the Account the refund key is of, for the line that tells the person which Account to make main; absent from a swap kept without it. */
  readonly account?: string
  /**
   * The address the refund pays and the path it is derived at, kept once the refund falls due and before it is signed, so a restart refunds to the same
   * address. A record with none (a swap that has not come to a refund, or whose refund went to the address that funded the lockup) pays that address.
   */
  readonly refundAddress?: string
  readonly refundAddressPath?: string
  readonly claimPublicKey: string
  readonly timeoutBlockHeight: number
  readonly expectedAmount: number
  readonly address: string
  readonly internalKey: string
  readonly merkleRoot: string
  readonly outputKey: string
  readonly claimLeaf: string
  readonly refundLeaf: string
}

export interface SwapStore {
  save: (record: BoltzSwapRecord) => Promise<void>
}

export interface BoltzDeps {
  readonly service: BoltzClient
  readonly network: BoltzNetwork
  readonly now: () => number
  /** The height of the best chain, from the person's own Bitcoin node. */
  readonly tipHeight: (signal?: AbortSignal) => Promise<number>
  readonly refundKeys: RefundKeySource
  readonly swaps: SwapStore
  /**
   * Satoshis per virtual byte the lockup is built at, or null. Given, a leg states the network fee of the lockup beside its input and is quoted only at a
   * rate a payment is built under; left out, a leg is offered on its input alone.
   */
  readonly bitcoinFeeRate?: (signal?: AbortSignal) => Promise<number | null>
}

/** The service's fee on `sats`, rounded up to a whole satoshi, as the service rounds it. */
export function serviceFee (sats: bigint, feeMilliPercent: number): bigint {
  return (sats * BigInt(feeMilliPercent) + 99_999n) / 100_000n
}

const feeOf = (sats: bigint, pair: SubmarinePair): bigint => serviceFee(sats, pair.feeMilliPercent) + BigInt(pair.minerFeeSats)

function readInvoice (text: string, network: BoltzNetwork): Bolt11Invoice {
  try {
    const invoice = decodeBolt11(text)
    if (invoice.network !== INVOICE_NETWORK[network]) throw new BoltzRefusal('network', 'the invoice is for another network')
    return invoice
  } catch (error) {
    if (error instanceof Bolt11Error) throw new BoltzRefusal('invoice', `the invoice cannot be paid: ${error.reason}`)
    throw error
  }
}

async function serviceCall<T> (run: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (signal?.aborted === true) throw error
    if (error instanceof BoltzError) throw new BoltzRefusal('service', `Boltz ${error.failure === 'invalid' ? 'refused the request' : 'could not answer'}`)
    throw error
  }
}

export function createBoltzFacilitator (deps: BoltzDeps): Facilitator {
  const refusal = (reason: BoltzRefusalReason, message: string): never => { throw new BoltzRefusal(reason, message) }
  const call = (signal: AbortSignal | undefined): BoltzCall => (signal === undefined ? {} : { signal })

  return {
    id: BOLTZ_FACILITATOR_ID,
    origin: BOLTZ_ORIGIN,
    mechanisms: ['lightning'],
    serves: (from, to) => sameAsset(from, BITCOIN) && sameAsset(to, LIGHTNING),

    async quote (request: LegRequest, signal): Promise<readonly QuotedLeg[]> {
      if (!sameAsset(request.from, BITCOIN) || !sameAsset(request.to, LIGHTNING) || request.amount <= 0n) return []
      const pair = await serviceCall(async () => await deps.service.pairs(call(signal)), signal)
      if (request.amount < BigInt(pair.minimalSats) || request.amount > BigInt(pair.maximalSats)) return []
      const fee = feeOf(request.amount, pair)
      const rate = deps.bitcoinFeeRate === undefined ? undefined : await deps.bitcoinFeeRate(signal).catch((): null => null)
      if (rate !== undefined && !btcRateInBounds(rate)) throw new FeeUnreadable()
      return [{
        from: BITCOIN,
        to: LIGHTNING,
        mechanism: 'lightning',
        input: request.amount + fee,
        output: request.amount,
        fee: { asset: BITCOIN, amount: fee },
        // The fee above is the service's and is inside the input; the lockup is a payment of that input from the person's coins, and the network charges for it on top.
        ...(rate === undefined ? {} : { network: { kind: 'bitcoin' as const, rate: btcPricedRate(rate) } }),
        expiresAt: deps.now() + QUOTE_LIFETIME_MS,
        duration: { expected: LOCKUP_CONFIRMATION_SECONDS, worst: SWAP_TIMEOUT_MAX_BLOCKS * SECONDS_PER_BLOCK },
        custody: 'time-locked',
        timelockBlocks: SWAP_TIMEOUT_MAX_BLOCKS,
        whoCanStop: ['provider'],
        ifItFails: `refund after the swap's timeout block, at most ${String(SWAP_TIMEOUT_MAX_BLOCKS)} blocks (about ${String(Math.round((SWAP_TIMEOUT_MAX_BLOCKS * SECONDS_PER_BLOCK) / 3600))} hours) after it is made`
      }]
    },

    async prepare (leg: Leg, details: PrepareDetails, signal): Promise<PreparedLeg> {
      if (!sameAsset(leg.from, BITCOIN) || !sameAsset(leg.to, LIGHTNING)) return refusal('leg', 'not a leg of this facilitator')
      const invoice = readInvoice(details.destination, deps.network)
      if (invoice.amountMsat === null || invoice.amountMsat <= 0n) return refusal('amount', 'the invoice names no amount')
      if (invoice.amountMsat % MSAT_PER_SAT !== 0n) return refusal('amount', 'the invoice is not a whole number of satoshis')
      const invoiceSats = invoice.amountMsat / MSAT_PER_SAT
      if (invoiceSats !== leg.output) return refusal('amount', 'the invoice is not for the amount of the leg')
      if (deps.now() + LOCKUP_CONFIRMATION_SECONDS * 1000 >= invoice.expiresAt * 1000) return refusal('expiry', 'the invoice lapses before the lockup would confirm')

      const pair = await serviceCall(async () => await deps.service.pairs(call(signal)), signal)
      if (invoiceSats < BigInt(pair.minimalSats) || invoiceSats > BigInt(pair.maximalSats)) return refusal('limits', 'the amount is outside what Boltz takes')
      const ceiling = invoiceSats + feeOf(invoiceSats, pair)
      if (ceiling !== leg.input) return { input: ceiling, output: invoiceSats, fee: { asset: BITCOIN, amount: ceiling - invoiceSats }, target: '' }
      const tip = await deps.tipHeight(signal)

      const refund = await deps.refundKeys.reserve()
      const text = details.destination.toLowerCase()
      const swap = await serviceCall(async () => await deps.service.createSubmarine({ invoice: text, refundPublicKey: hex.encode(refund.publicKey), pairHash: pair.hash }, call(signal)), signal)

      let verified
      try {
        verified = verifySwap(swap, { paymentHash: invoice.paymentHash, refundPublicKey: refund.publicKey, network: deps.network })
      } catch (error) {
        if (error instanceof SwapRefused) return refusal('swap', `the swap is not the one asked for: ${error.reason}`)
        throw error
      }
      if (BigInt(swap.expectedAmount) < invoiceSats || BigInt(swap.expectedAmount) > ceiling) return refusal('bounds', 'the lockup is for more than the invoice and the fees asked')
      const blocks = swap.timeoutBlockHeight - tip
      if (blocks < SWAP_TIMEOUT_MIN_BLOCKS || blocks > SWAP_TIMEOUT_MAX_BLOCKS) return refusal('bounds', 'the refund height is outside the window')

      await deps.swaps.save({
        id: swap.id,
        network: deps.network,
        createdAt: deps.now(),
        invoice: text,
        paymentHash: hex.encode(invoice.paymentHash),
        invoiceSats: Number(invoiceSats),
        refundIndex: refund.index,
        refundPublicKey: hex.encode(refund.publicKey),
        ...(refund.account === undefined ? {} : { account: refund.account }),
        claimPublicKey: swap.claimPublicKey,
        timeoutBlockHeight: swap.timeoutBlockHeight,
        expectedAmount: swap.expectedAmount,
        address: verified.address,
        internalKey: hex.encode(verified.internalKey),
        merkleRoot: hex.encode(verified.merkleRoot),
        outputKey: hex.encode(verified.outputKey),
        claimLeaf: hex.encode(verified.claimLeaf),
        refundLeaf: hex.encode(verified.refundLeaf)
      })
      return { input: BigInt(swap.expectedAmount), output: invoiceSats, fee: { asset: BITCOIN, amount: BigInt(swap.expectedAmount) - invoiceSats }, target: verified.address }
    }
  }
}
