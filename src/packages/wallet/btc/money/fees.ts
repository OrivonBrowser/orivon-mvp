// The fee a payment is willing to pay and the sentences for one it is not. A fee rate comes from a node the person chose, which can lie or fail: the bound is the Crypto's own, so a node that
// answers above it is a node with no way to pay, never a payment at that rate. *Provisional*: a season of real fees would settle the figures.

import type { MoneyRefusal } from '../../../../wallet/crypto.js'

/** Satoshis per virtual byte above which no payment is built. */
export const MAX_BTC_FEE_RATE = 500
/** What a fee quoted before the payment is built allows for: a few inputs, the payment and the change. */
export const BITCOIN_TRANSFER_VBYTES = 200n

export const FEE_UNREADABLE_WORDS = 'the network fee could not be read'
export const FEE_TOO_HIGH_WORDS = 'the network asks a fee above what Orivon pays'
export const DEPOSIT_RATE_TOO_HIGH_WORDS = 'the facilitator asks a fee rate above what Orivon pays'

export function btcRateInBounds (rate: unknown): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate <= MAX_BTC_FEE_RATE
}

/** The words for a rate that did not pass `btcRateInBounds`: above the bound it was read and is too high, in any other case it could not be read. */
export const boundsWords = (rate: unknown): string => typeof rate === 'number' && rate > MAX_BTC_FEE_RATE ? FEE_TOO_HIGH_WORDS : FEE_UNREADABLE_WORDS

/** The same as a reason of the standard. */
export const boundsReason = (rate: unknown): MoneyRefusal => typeof rate === 'number' && rate > MAX_BTC_FEE_RATE ? 'fee-too-high' : 'fee-unreadable'

/** Satoshis for the allowance of a payment at `rate`, the rate rounded up to a whole satoshi per virtual byte. */
export const btcFeeOf = (rate: number): bigint => BigInt(Math.ceil(rate)) * BITCOIN_TRANSFER_VBYTES
