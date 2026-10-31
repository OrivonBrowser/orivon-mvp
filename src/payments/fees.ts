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
/** What a quote allows for a Bitcoin payment: a few inputs, the payment and the change. */
export const BITCOIN_TRANSFER_VBYTES = 200n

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

/** Satoshis for the allowance of a payment at `rate` satoshis per virtual byte, rounded up. */
export const btcFeeOf = (rate: number): bigint => BigInt(Math.ceil(rate)) * BITCOIN_TRANSFER_VBYTES
