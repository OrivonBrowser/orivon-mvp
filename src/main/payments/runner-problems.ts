// The payments that cannot go on without the person or a fix, as the Health view and the panel tell it.
import { DIRECT_TRANSFER_ID } from '../../payments/facilitators/direct-transfer.js'
import type { StopReason, StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'
import { isLate, MAX_UNREADABLE_SHOWN, PROBLEM_OF_ENDING } from './payments-view.js'
import type { ParkReason, ProblemReason } from './payments-view.js'

export { pendingPayments } from './pending-payments.js'
export type { PendingPayment } from './pending-payments.js'

/** A payment that cannot go on without the person or a fix, as the Health view and the panel tell it. */
export interface Problem {
  readonly paymentId: string
  /** The registry id of the facilitator whose card tells it. */
  readonly facilitator: string
  readonly reason: ProblemReason
  readonly since: number
}

/** The reasons a failed leg is listed as a problem: a leg that ended for want of its address, for a network fee its address cannot cover, or because a wait for the person lapsed at the site's deadline (`wait-lapsed`), is no fault of a service, and its record tells the person. */
const NOTABLE: readonly StopReason[] = ['interrupted', 'check-failed', 'rule-broken', 'pays-less', 'deadline-passed', 'delivered-less', 'quote-unavailable', 'network-failed', 'no-executor', 'given-up', 'send-arrived', 'send-unresolved']

/** The reasons a payment waits for the person with nothing a service did: a step waiting for the network fee is told on its own card, and no health row is about it. */
const FAULTLESS_WAITS: readonly string[] = ['fee-not-covered']

export interface ProblemSources {
  readonly payments: readonly StoredPayment[]
  readonly parked: ReadonlyMap<string, ParkReason>
  readonly slow: ReadonlySet<string>
  /** The payments whose current leg waits for the file of Lightning swaps to be readable. */
  readonly swapsWait: ReadonlySet<string>
  /** The payments whose refund waits for a swap that is not in the file while a copy of it is kept. */
  readonly swapInCopy: ReadonlySet<string>
  /** Saved payments that could not be read (records kept as written, and a file set aside), named at most `MAX_UNREADABLE_SHOWN` at a time. */
  readonly unreadable: number
  readonly unreadableSince: number
}

export function problemsOf (sources: ProblemSources): readonly Problem[] {
  const { payments } = sources
  const out: Problem[] = []
  for (const payment of payments) {
    const stoppedAt = payment.legs.findIndex((leg) => leg.state === 'failed')
    const current = stoppedAt !== -1 ? stoppedAt : payment.legs.findIndex((leg) => !isFinishedState(leg.state))
    const stored = payment.legs[current] ?? payment.legs.find(isLate)
    if (stored === undefined) continue
    const waiting = sources.parked.get(payment.id)
    if (waiting !== undefined) {
      if (!FAULTLESS_WAITS.includes(waiting)) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: waiting, since: stored.since })
    } else if (isLate(stored)) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: 'paid-late', since: stored.since })
    else if (stored.state === 'failed' && stored.held?.ending !== undefined) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: PROBLEM_OF_ENDING[stored.held.ending], since: stored.since })
    else if (stored.state === 'failed' && stored.stop !== undefined && NOTABLE.includes(stored.stop)) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: stored.stop, since: stored.since })
    else if (sources.slow.has(payment.id)) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: 'slow', since: stored.since })
  }
  for (const payment of payments) {
    const stored = payment.legs.find((leg) => !isFinishedState(leg.state))
    if (stored !== undefined && sources.swapsWait.has(payment.id)) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: 'waiting-swaps-file', since: stored.since })
  }
  for (const payment of payments) {
    const stored = payment.legs.find((leg) => !isFinishedState(leg.state))
    if (stored !== undefined && sources.swapInCopy.has(payment.id)) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: 'swap-in-copy', since: stored.since })
  }
  for (let at = 0; at < Math.min(sources.unreadable, MAX_UNREADABLE_SHOWN); at++) out.push({ paymentId: `unreadable-${String(at)}`, facilitator: DIRECT_TRANSFER_ID, reason: 'unreadable', since: sources.unreadableSince })
  return out
}
