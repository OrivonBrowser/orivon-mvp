// Where a THORChain leg is. It is a `LegState` (so a runner stores and resumes it like any other) with what the swap adds: the deposit
// the person signed, the payout the browser will look for on the destination chain, and where a refund would come back to. Plain data:
// nothing in it is a word THORChain said.

import type { LegState } from './executor.js'

export const THORCHAIN_EXECUTOR_ID = 'thorchain'

/**
 * How far ahead of now a deposit may stay valid at most: a router refuses it afterwards, and a vault named long ago may be retired. It must not exceed
 * `REFUSAL_GRACE_MS`: the shared steps of a transfer drop a leg the network refuses and does not list a grace after the last send recorded (or signing), and
 * this executor stamps every step that tries a send, so only a deposit left unstepped that long can reach them, and by then its own expiry has ended it.
 */
export const DEPOSIT_VALID_MS = 10 * 60_000

export type SwapChain = 'BTC' | 'ETH'

/** What the destination chain must show for the leg to be done. */
export interface SwapPayout {
  readonly chain: SwapChain
  readonly kind: 'bitcoin' | 'ether' | 'token'
  /** Where the funds are paid, as the person gave it. */
  readonly destination: string
  /** THORChain's notation of the asset, in capitals. */
  readonly notation: string
  /** The token contract, EIP-55; a token only. */
  readonly token?: string
  /** The least the payout may be, in units of the asset on its own chain, as decimal text. */
  readonly minimum: string
}

/** What the deposit the router must have taken, for an Ethereum deposit. */
export interface SwapDeposit {
  readonly vault: string
  /** The token contract; null for the chain's own coin. */
  readonly asset: string | null
  readonly amount: string
  readonly router: string
  /** Seconds since 1970 after which the router refuses the deposit, as decimal text. */
  readonly expiration: string
}

/** The exact-amount allowance a token deposit needs, signed with the deposit and sent before it. */
export interface SwapApproval {
  readonly signedHex: string
  readonly txid: string
  readonly nonce: number
}

/** The most addresses a swap keeps for its refund: the file of payments in progress reads no more, so a deposit that spends from more is not made. */
export const MAX_REFUND_ADDRESSES = 8

export interface SwapProgress {
  /** `deposit`: the transaction is being sent and mined. `swapping`: the deposit is in, and the payout is looked for. */
  readonly stage: 'deposit' | 'swapping'
  readonly source: SwapChain
  readonly payout: SwapPayout
  /** The addresses a refund would come back to: the person's own, from the deposit's inputs. */
  readonly refundTo: readonly string[]
  readonly deposit?: SwapDeposit
  readonly approval?: SwapApproval
}

export interface ThorchainState extends LegState {
  readonly swap: SwapProgress
}

export const isThorchainState = (state: LegState): state is ThorchainState => {
  const swap = (state as Partial<ThorchainState>).swap
  return state.executor === THORCHAIN_EXECUTOR_ID && typeof swap === 'object' && swap !== null && (swap.stage === 'deposit' || swap.stage === 'swapping')
}

/** The nonce of the allowance signed ahead of a deposit: it goes back to the ledger with the deposit, and is let go with it. */
export const approvalNonces = (state: LegState): readonly number[] => {
  const approval = isThorchainState(state) ? state.swap.approval : undefined
  return approval === undefined ? [] : [approval.nonce]
}
