// The fee a direct transfer is willing to pay, and the bound above which it offers no route. A fee rate comes from a node the
// person chose, which can lie or fail; the bound is the browser's own, so a node that answers 2,000 sat/vB or a 5,000 gwei cap
// is a node with no route, never a payment at that rate. The bounds are *provisional*: a season of real fees would settle them.

/** Satoshis per virtual byte above which no Bitcoin route is offered. */
export const MAX_BTC_FEE_RATE = 500
/** Wei per gas above which no Ethereum route is offered: the fee cap (`maxFeePerGas`) of the transaction. */
export const MAX_ETH_FEE_PER_GAS = 500n * 1_000_000_000n

export const ETHER_TRANSFER_GAS = 21_000n
/** What a quote allows for an ERC-20 `transfer` (a first-time recipient costs about this much). */
export const TOKEN_TRANSFER_GAS_ESTIMATE = 70_000n
/** The most gas a token transfer may be given, whatever the node estimates. */
export const TOKEN_TRANSFER_GAS_LIMIT = 150_000n
/** The most gas each transaction of an installed facilitator's leg may be given, whatever the node estimates or its quote states (*provisional*). */
export const STEP_GAS_LIMIT = 700_000n
/** The most gas a swap's router call and each allowance before it may be given, whatever the node estimates (*provisional*). */
export const SWAP_GAS_LIMIT = 700_000n
export const APPROVAL_GAS_LIMIT = 150_000n
/** The most gas a deposit of Ether to a swap's router may be given, whatever the node estimates. */
export const DEPOSIT_GAS_LIMIT = 250_000n
/** What a token deposit to a swap's router is given: the allowance it needs does not exist yet when the deposit would be estimated. */
export const TOKEN_DEPOSIT_GAS = 250_000n
/** What the allowance that comes before a token deposit is given. */
export const APPROVAL_GAS = 70_000n
/** What a quote allows for a Bitcoin payment: a few inputs, the payment and the change. */
export const BITCOIN_TRANSFER_VBYTES = 200n

/**
 * How much dearer than the fee read at plan a leg after the first is reserved, in percent (*provisional*). The legs before it take from a minute (a transfer) to an hour (a
 * swap held by a network, up to 2 hours at worst), and the leg's fee is read again at its turn, after the earlier legs have moved the funds, so a refusal for the fee there strands them.
 * An Ether fee cap is already twice the base fee, so a rise of half again is a base fee up by half: about four full blocks in a row, and more than the swing of an ordinary hour; a
 * Bitcoin rate that rises by half in an hour is a busy one. Above the margin the leg waits for the person to add to the address or for the fee to fall, and is not ended. The
 * first leg is reserved at the fee as read: it is refused before anything has moved, and it is read again within the minute after Pay. A season of real fees would settle the figure.
 */
export const LATER_LEG_FEE_MARGIN_PERCENT = 50n

/** `amount` of gas, in wei, with the margin of a leg after the first, rounded up. */
export const withLaterLegMargin = (amount: bigint): bigint => (amount * (100n + LATER_LEG_FEE_MARGIN_PERCENT) + 99n) / 100n

/** The Bitcoin rate a leg after the first is priced at: the rate read at plan with the margin, rounded up to a whole satoshi per virtual byte. */
export const laterLegRate = (rate: number): number => btcPricedRate(rate * (100 + Number(LATER_LEG_FEE_MARGIN_PERCENT)) / 100)

/** The fee fields of an EIP-1559 transaction, in wei per gas. */
export interface EthFees {
  readonly maxFeePerGas: bigint
  readonly maxPriorityFeePerGas: bigint
}

export function ethFeesInBounds (fees: EthFees | null | undefined): fees is EthFees {
  return fees !== null && fees !== undefined &&
    typeof fees.maxFeePerGas === 'bigint' && typeof fees.maxPriorityFeePerGas === 'bigint' &&
    fees.maxFeePerGas > 0n && fees.maxFeePerGas <= MAX_ETH_FEE_PER_GAS &&
    fees.maxPriorityFeePerGas >= 0n && fees.maxPriorityFeePerGas <= fees.maxFeePerGas
}

export function btcRateInBounds (rate: number | null | undefined): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate <= MAX_BTC_FEE_RATE
}

/** Wei for `gas` at the fee cap: the most the transaction can cost. */
export const ethFeeOf = (gas: bigint, fees: EthFees): bigint => gas * fees.maxFeePerGas

/**
 * The rate a Bitcoin payment is priced at before it is built: the node's figure rounded up to a whole satoshi per virtual byte. The quote's fee and the planner's
 * reserve use it, so the reserve is under one satoshi per virtual byte above what the build will pay, which also covers a small rise of the rate before the build.
 */
export const btcPricedRate = (rate: number): number => Math.ceil(rate)

/** Satoshis for the allowance of a payment at `rate` satoshis per virtual byte, rounded up. */
export const btcFeeOf = (rate: number): bigint => BigInt(btcPricedRate(rate)) * BITCOIN_TRANSFER_VBYTES

/** The gas limit a transfer is signed with: the node's estimate and a quarter more, never over `limit`. The quote reserves it for the estimate a plain transfer has, the executor for the one the node gave. */
export const gasLimitOf = (estimate: bigint, limit: bigint): bigint => estimate * 5n / 4n > limit ? limit : estimate * 5n / 4n
