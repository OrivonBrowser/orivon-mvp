import type { AssetRef, Leg, LegFee, LegRequest, Mechanism, NetworkCost, QuotedLeg } from './types.js'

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
  /**
   * Optional, and only the browser's own facilitators have it. The network fee `leg` costs once the payee is known, read from the person's node the way the executor reads it
   * (a payee that is a contract can need more gas than a plain transfer), which the quote cannot state because it names no payee. `undefined`: the quote's statement stands.
   * `null`: it could not be read, or is more than the executor would pay, and the leg is not offered. The payee goes to the person's own node and to no one else.
   */
  networkFor?(leg: Leg, payee: string, signal?: AbortSignal): Promise<NetworkCost | null | undefined>
}

/** Where the funds go and how a failed leg comes back; known only once the person has paid. */
export interface PrepareDetails {
  readonly destination: string
  readonly refund?: { readonly kind: 'address'; readonly address: string } | { readonly kind: 'public-key'; readonly key: string }
}

/** The final answer for a leg, made with the destination. */
export interface PreparedLeg {
  readonly input: bigint
  readonly output: bigint
  readonly fee: LegFee
  readonly target: string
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
}

export type Facilitator = FacilitatorQuoter & FacilitatorPreparer

export type PreparedChange = 'input' | 'output' | 'fee' | 'target'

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
  return changes
}
