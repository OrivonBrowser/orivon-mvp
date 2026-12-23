import type { AssetRef, Leg, LegFee, LegRequest, Mechanism, QuotedLeg } from './types.js'

/**
 * What a quote throws when the going network fee could not be read, or is above what the browser pays: the leg is not offered, and the person is told that, not that
 * nothing they hold can pay. Any other failure of a quote is a quoter that failed.
 */
export class FeeUnreadable extends Error {
  override readonly name = 'FeeUnreadable'
}

/** What `prepare` throws when the facilitator refused the payee or the leg itself: asking again cannot change the answer, so the leg ends. */
export class PayeeRefused extends Error {
  override readonly name = 'PayeeRefused'
}

/**
 * What `prepare` throws when the facilitator holds no quote of the leg as it is: a relaunch forgets every quote, and the price or the network fee has moved since. The leg can
 * only go on from a new quote.
 */
export class QuoteForgotten extends Error {
  override readonly name = 'QuoteForgotten'
}

/**
 * What the route planner asks of a facilitator. `quote` takes the pair and the amount and
 * nothing else, so it serves ranking and every render of the sheet without telling the
 * facilitator who pays or who is paid.
 */
export interface FacilitatorQuoter {
  /** The registry id of the integration; the key the person's facilitator order uses. */
  readonly id: string
  /** The facilitator's origin; every leg it quotes is attributed to this, whatever the answer says. */
  readonly origin: string
  readonly mechanisms: readonly Mechanism[]
  /**
   * Whether the facilitator can serve the pair at all. A pure read of what it supports, never of
   * the person's holdings, so the set of requests stays the same whatever the person holds.
   * Absent means it may be asked about any pair.
   */
  serves?(from: AssetRef, to: AssetRef): boolean
  quote(request: LegRequest, signal?: AbortSignal): Promise<readonly QuotedLeg[]>
}

/** Where the funds go and how a failed leg comes back; known only once the person has paid. */
export interface PrepareDetails {
  readonly destination: string
  readonly refund?: { readonly kind: 'address'; readonly address: string } | { readonly kind: 'public-key'; readonly key: string }
}

/** A leg paid by one payment to an address the facilitator gives. */
export interface PreparedDeposit {
  readonly to: string
  readonly memo?: string
  /** The least satoshis per virtual byte the deposit may pay. */
  readonly feeRate?: number
  /** Milliseconds since the epoch after which the deposit is never sent, nor sent again. */
  readonly sendBy?: number
}

/** A key of the person's Account made for one leg: its random index, its public key in hex and the Account that holds it. */
export interface LegKey {
  readonly index: number
  readonly publicKey: string
  readonly account?: string
}

/** The final answer for a leg, made with the destination. */
export interface PreparedLeg {
  readonly input: bigint
  readonly output: bigint
  readonly fee: LegFee
  readonly target: string
  /** Set when the leg is one deposit and not a list of signatures. */
  readonly deposit?: PreparedDeposit
  /** What the network charges the deposit at the rate the facilitator asks, set when that is above what the network itself asks now: the Crypto's figure. Read before the signature and not stored. */
  readonly networkFee?: LegFee
  /** The facilitator's own note about the leg, which the browser stores before anything is signed and never reads. */
  readonly keep?: string
  /** The key made for the leg, stored so that a restart before the signature needs no second `prepare`. */
  readonly key?: LegKey
}

/**
 * The second half of a facilitator. Main calls `prepare` after Pay and before the leg's first
 * signature (for a later leg, when the runner reaches it), never while ranking.
 */
export interface FacilitatorPreparer {
  prepare(leg: Leg, details: PrepareDetails, signal?: AbortSignal): Promise<PreparedLeg>
  /**
   * Optional. Why `destination` is not somewhere this facilitator can safely pay the output of `leg`, in words for the person's log, or
   * undefined. Main asks it at Pay for every leg after the first, whose `prepare` would otherwise meet the destination only after the
   * earlier legs had moved the person's funds. It sends the destination to no service; reading the chain for it is the one exception.
   */
  checkDestination?(leg: Leg, destination: string, signal?: AbortSignal): Promise<string | undefined>
  /**
   * Optional. Whether what `prepare` answered for `leg` and `destination` is still at hand, for a facilitator that holds the steps to sign in memory alone. A leg it no longer
   * holds, after a restart or past its quote, is prepared again before it is asked. Absent, a prepared leg needs nothing beside what is stored with it.
   */
  holds?(leg: Leg, destination: string): boolean
}

export type Facilitator = FacilitatorQuoter & FacilitatorPreparer

export type PreparedChange = 'input' | 'output' | 'fee' | 'target' | 'network'

/** What the network charges a deposit whose facilitator asks more for it than its leg was priced at, or undefined when it does not. */
function dearerNetwork(leg: Leg, prepared: PreparedLeg): Pick<Leg, 'network' | 'networkFee'> | undefined {
  const { networkFee, deposit } = prepared
  if (networkFee === undefined || leg.network?.kind !== 'coins' || networkFee.amount <= leg.network.amount) return undefined
  return { network: { ...leg.network, amount: networkFee.amount, ...(deposit?.feeRate === undefined ? {} : { feeRate: deposit.feeRate }) }, networkFee }
}

/** The leg at the amounts, the target and the network fee it was prepared at: what the person is shown when the prepared answer changes anything. */
export function legAsPrepared(leg: Leg, prepared: PreparedLeg): Leg {
  return { ...leg, input: prepared.input, output: prepared.output, fee: prepared.fee, ...(leg.target === undefined ? {} : { target: prepared.target }), ...dearerNetwork(leg, prepared) }
}

/**
 * What a prepared answer changes against the quoted leg. A quote that named no target does not
 * make the target a change. An empty list means the sheet the person confirmed still holds.
 */
export function changesOnPrepare(quoted: Leg, prepared: PreparedLeg): readonly PreparedChange[] {
  const changes: PreparedChange[] = []
  if (typeof prepared.input !== 'bigint' || prepared.input !== quoted.input) changes.push('input')
  if (!(typeof prepared.output === 'bigint' && prepared.output >= quoted.output)) changes.push('output')
  if (prepared.fee?.amount !== quoted.fee.amount || prepared.fee?.asset?.code !== quoted.fee.asset.code || prepared.fee?.asset?.asset !== quoted.fee.asset.asset) changes.push('fee')
  if (quoted.target !== undefined && prepared.target !== quoted.target) changes.push('target')
  if (dearerNetwork(quoted, prepared) !== undefined) changes.push('network')
  return changes
}
