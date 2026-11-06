// What the runner lists as a payment that cannot go on without the person or a fix: the Health view and the panel tell it from this.
import { DIRECT_TRANSFER_ID } from '../../payments/facilitators/direct-transfer.js'
import { isUnresolvedSend, isWatchedLockup } from './executors/executor.js'
import type { StopReason, StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'
import type { ProblemReason } from './payments-view.js'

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

/** The reasons a failed leg is listed as a problem: a leg that ended for want of its address is no fault of a service, and its record tells the person. */
const NOTABLE: readonly StopReason[] = ['check-failed', 'rule-broken', 'pays-less', 'deadline-passed', 'delivered-less', 'quote-unavailable', 'network-failed', 'no-executor']

export interface ProblemSources {
  readonly payments: readonly StoredPayment[]
  /** Payments whose leg waits for the person, by the reason it was parked. */
  readonly parked: ReadonlyMap<string, StopReason>
  /** Payments that take longer than their legs said they would. */
  readonly slow: ReadonlySet<string>
  readonly unreadable: readonly string[]
  readonly unreadableSince: number
}

export function problemsOf (sources: ProblemSources): readonly Problem[] {
  const out: Problem[] = []
  for (const payment of sources.payments) {
    const stoppedAt = payment.legs.findIndex((leg) => leg.state === 'failed')
    const current = stoppedAt !== -1 ? stoppedAt : payment.legs.findIndex((leg) => !isFinishedState(leg.state))
    const stored = payment.legs[current]
    if (stored === undefined) continue
    const waiting = sources.parked.get(payment.id)
    if (waiting !== undefined) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: waiting, since: stored.since })
    else if (stored.state === 'failed' && stored.held !== undefined && (isUnresolvedSend(stored.held) || isWatchedLockup(stored.held))) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: isWatchedLockup(stored.held) ? 'watched-swap' : 'may-arrive', since: stored.since })
    else if (stored.state === 'failed' && stored.stop !== undefined && NOTABLE.includes(stored.stop)) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: stored.stop, since: stored.since })
    else if (sources.slow.has(payment.id)) out.push({ paymentId: payment.id, facilitator: stored.leg.facilitator, reason: 'slow', since: stored.since })
  }
  for (let at = 0; at < sources.unreadable.length; at++) out.push({ paymentId: `unreadable-${String(at)}`, facilitator: DIRECT_TRANSFER_ID, reason: 'unreadable', since: sources.unreadableSince })
  return out
}
