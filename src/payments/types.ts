/**
 * The vocabulary of the route planner: what a page asks, what a person holds, what a
 * facilitator offers for one leg, and the route composed from legs. Pure data; amounts
 * are `bigint` base units everywhere.
 */

/** The kinds of funds a payment can leave from; the rules a person sets are kept per type. */
export type PaymentType = 'ethereum' | 'bitcoin-onchain' | 'lightning'

export const PAYMENT_TYPES: readonly PaymentType[] = ['ethereum', 'bitcoin-onchain', 'lightning']

/** One asset on one network, as the standard codes name them: `{ code: 'ETH_0_1', asset: 'USDC' }`. */
export interface AssetRef {
  readonly code: string
  readonly asset: string
}

/** Lightning is its own code, so the asset alone never decides which kind of funds leave. */
const PAYMENT_TYPE_BY_CODE: Readonly<Record<string, PaymentType>> = {
  ETH_0_1: 'ethereum',
  BTC_0_1: 'bitcoin-onchain',
  LN_0_1: 'lightning',
}

/** The kind of funds an asset is, or `undefined` for a network this build has no rules for. */
export function paymentTypeOf(asset: AssetRef): PaymentType | undefined {
  return Object.hasOwn(PAYMENT_TYPE_BY_CODE, asset.code) ? PAYMENT_TYPE_BY_CODE[asset.code] : undefined
}

export function sameAsset(a: AssetRef, b: AssetRef): boolean {
  return a.code === b.code && a.asset === b.asset
}

export function assetKey(asset: AssetRef): string {
  return `${asset.code}:${asset.asset}`
}

/** Whether two quotes named the same contracts, in any order. */
export const sameContracts = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join() === [...b].sort().join()

/** An asset the planner may ask quotes for, with the decimals that turn its decimal strings into units. */
export interface SupportedAsset {
  readonly asset: AssetRef
  readonly decimals: number
}

/** Where a holding lies, as the Crypto of its coin is told it. */
export interface HeldAt {
  readonly path: string
  readonly address: string
  readonly format?: string
}

/** What the person holds in one asset. It never reaches a facilitator. */
export interface Holding {
  readonly asset: AssetRef
  readonly balance: bigint
  /** For a coin whose Crypto says what a payment of it can carry, the addresses `balance` lies at. */
  readonly sources?: readonly HeldAt[]
}

/** What the planner asks the Crypto of a coin: the most units one payment can carry from `sources`, its network fee paid. It names no payee, which the planner does not know. */
export interface Reach {
  readonly asset: AssetRef
  readonly sources: readonly HeldAt[]
  /** The least the facilitator says the payment must pay the network, in the coin's own measure of it: handed to the Crypto, never reckoned with. */
  readonly feeRate?: number
  /** The size of the memo the payment carries. */
  readonly memoBytes?: number
  /** For a payment made after others, the units the one before it delivers to `sources`: it is then priced at the margin of a later leg (`LATER_LEG_FEE_MARGIN_PERCENT`). */
  readonly arriving?: bigint
}

/** What the active Crypto of a coin says of an address as a payee of it. `unjudged`: no Crypto of the coin is on, or it did not answer, so nobody can say. */
export type PayeeVerdict = 'payable' | 'refused' | 'unjudged'
export type PayeeJudge = (asset: AssetRef, to: string) => Promise<PayeeVerdict>

/** One way the payee can be paid, with the amount in that asset's own unit as a decimal string. */
export interface PaymentAskAccept {
  readonly asset: AssetRef
  readonly amount: string
  /** When this way to be paid stops being good, in milliseconds since the epoch: an invoice's expiry. A route that ends in it and takes longer is not offered. */
  readonly until?: number
}

/** What the page asked, reduced to what planning needs: no addresses, no reference. */
export interface PaymentAsk {
  /** The unit the page priced the ask in (`USD`); fee limits are measured in it. */
  readonly unit: { readonly symbol: string; readonly decimals: number }
  readonly accepts: readonly PaymentAskAccept[]
}

/** A quote request: the pair and the amount of `to` wanted, nothing about who pays or who is paid. */
export interface LegRequest {
  readonly from: AssetRef
  readonly to: AssetRef
  /** Units of `to` the leg must deliver. */
  readonly amount: bigint
}

export const MECHANISMS = ['transfer', 'swap', 'atomic-swap', 'bridge', 'lightning', 'shield', 'unshield'] as const
export type Mechanism = (typeof MECHANISMS)[number]

/** `network`: held by a network of validators the person did not choose. */
export const CUSTODIES = ['none', 'time-locked', 'network', 'custodial'] as const
export type Custody = (typeof CUSTODIES)[number]

export const STOPPERS = ['nobody', 'you', 'provider', 'network'] as const
export type Stopper = (typeof STOPPERS)[number]

/** A Web3 Score level of an operation, or `not-rated`: never a guessed number. */
export type LegScore = number | 'not-rated'

export interface Duration {
  /** Seconds. */
  readonly expected: number
  readonly worst: number
}

export interface LegFee {
  readonly asset: AssetRef
  readonly amount: bigint
}

/**
 * What the network charges for the transactions of a leg paid from the person's holding, on top of `input`: the planner keeps it back, so a leg is offered
 * only when the person holds the input and also covers this. Every amount is what the active Crypto of the coin answered (`cost`). `gas` is the most the transactions can cost, in the
 * asset the chain is paid in. `coins` is a payment made of what its addresses hold, which pays the network out of the asset it moves: `amount` is what the person is shown, and what it
 * takes from the holding follows from the coins, which the Crypto is asked (`Reach`) with the least the facilitator wants paid and the size of the memo. `byPayee` is on a transfer whose
 * cost depends on who is paid, which the quote cannot know because it names no payee: the planner asks again with the payee when that is, or may be, a contract.
 */
export type NetworkCost =
  | { readonly kind: 'gas', readonly asset: AssetRef, readonly amount: bigint, readonly byPayee?: true }
  | { readonly kind: 'coins', readonly amount: bigint, readonly feeRate?: number, readonly memoBytes?: number }

/** Why a way to pay that the holding covers is not offered, though nothing it holds is short: the network fee could not be read, or the payee cannot be reached by a payment of several steps from here. */
export const UNPRICED_REASONS = ['fee-unreadable', 'payee-contract', 'payee-unreadable', 'invoice-lapses'] as const
export type Unpriced = (typeof UNPRICED_REASONS)[number]

/** A way to pay left out for the network fee alone: the asset it would have started from, and the asset its fee is paid in (the same, or the coin of the chain). */
export interface FeeShortfall {
  readonly asset: AssetRef
  readonly feeAsset: AssetRef
}

/** What the sheet shows for a leg nobody has judged. */
export interface LegInputs {
  readonly custody: Custody
  readonly timelockBlocks: number | null
  readonly whoCanStop: readonly Stopper[]
}

/** What a quoter answers for one request, before the browser has checked it. */
export interface QuotedLeg {
  readonly from: AssetRef
  readonly to: AssetRef
  readonly mechanism: Mechanism
  /** Units of `from` consumed. */
  readonly input: bigint
  /** Units of `to` delivered; at least the request's amount. */
  readonly output: bigint
  readonly fee: LegFee
  /** What the network charges on top of `input`, when the leg is paid from the person's holding. */
  readonly network?: NetworkCost
  /**
   * What the network charges for the leg's transactions when `fee` does not hold it: the leg costs the person the two together (`feesOf`). An installed facilitator's `fee` is
   * what it says it takes for itself, so the browser states this beside it. A direct transfer's `fee` is the network's already.
   */
  readonly networkFee?: LegFee
  readonly rate?: string
  /** Milliseconds since the epoch. */
  readonly expiresAt: number
  readonly duration: Duration
  readonly custody: Custody
  readonly timelockBlocks?: number
  readonly whoCanStop: readonly Stopper[]
  readonly ifItFails: string
  /** The privacy protocol a shield, unshield or private transfer goes through (`railgun`). */
  readonly protocol?: string
  /** The contract or vault a signature will go to, when the facilitator knows it at quote time. */
  readonly target?: string
  /** The contracts the quote named for the leg's signatures. The leg is scored by them, so a later leg keeps them until its turn: a quote that names others is not taken. */
  readonly contracts?: readonly string[]
}

/** A quoted leg after the browser checked it; its provider and its inputs are the browser's, not the answer's. */
export interface Leg extends Omit<QuotedLeg, 'timelockBlocks' | 'whoCanStop'> {
  /** The registry id of the facilitator that quoted it: the key of the person's order. */
  readonly facilitator: string
  /** The facilitator's origin. */
  readonly provider: string
  readonly score: LegScore
  readonly inputs: LegInputs
}

export interface Route {
  readonly id: string
  /** The kind of the funds that leave the person's wallet, which picks the rules. */
  readonly paymentType: PaymentType
  readonly legs: readonly Leg[]
  /** The weakest leg's score. */
  readonly score: LegScore
  readonly expiresAt: number
  readonly duration: Duration
}
