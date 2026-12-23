// What a payment in Ether or in a token is willing to pay the network, and the bound above which none is made. A fee comes from a node the person chose, which can lie or fail: the bound is the Crypto's
// own, so a node that answers a 5,000 gwei cap is a node with no way to pay, never a payment at that fee. *Provisional*: a season of real fees would settle the figures.

/** Wei per gas above which no payment is made: the fee cap (`maxFeePerGas`) of the transaction. */
export const MAX_ETH_FEE_PER_GAS = 500n * 1_000_000_000n

export const ETHER_TRANSFER_GAS = 21_000n
/** What a price shown allows for an ERC-20 `transfer` (a first-time recipient costs about this much). */
export const TOKEN_TRANSFER_GAS_ESTIMATE = 70_000n
/** The most gas a transfer may be given, whatever the node estimates. */
export const TOKEN_TRANSFER_GAS_LIMIT = 150_000n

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

/** The gas limit a transfer is signed with: the node's estimate and a quarter more, never over `limit`. The price reserves it for the estimate a plain transfer has, the build for the one the node gave. */
export const gasLimitOf = (estimate: bigint, limit: bigint): bigint => estimate * 5n / 4n > limit ? limit : estimate * 5n / 4n
