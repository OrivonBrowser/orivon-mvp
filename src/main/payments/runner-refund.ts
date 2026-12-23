// The runner's part of a step that is due from the person: the signature that takes coins back from a lock, or a later step a
// facilitator's page wrote. What the executor hands back is written to disk before it is asked for anything more, so that a signature
// is sent only once it is kept and is never asked for twice.
import { LegError, RefundAccountError, UnreadPaymentError } from './executors/executor.js'
import type { LegExecutor, LegState, Payer } from './executors/executor.js'
import type { StoredLeg, StoredPayment } from './in-progress-model.js'
import { eventForPhase } from './leg-states.js'
import type { RunEvent } from './leg-states.js'
import type { ParkReason } from './payments-view.js'
import type { AwayWaits } from './runner-away.js'

/** What the runner does next with a payment. */
export type Move = 'next' | 'poll' | 'retry' | 'parked'

const MAX_TRIES = 5

export interface RefundContext {
  readonly executorFor: (facilitatorId: string, paymentId: string) => LegExecutor | undefined
  readonly away: AwayWaits
  readonly payerOf: (payment: StoredPayment) => Payer
  readonly park: (id: string, reason: ParkReason) => Move
  /** Keeps the payment in memory and on disk; false when the disk refused. */
  readonly commit: (payment: StoredPayment) => boolean
  /** Puts back a payment a refused write was to change. */
  readonly restore: (payment: StoredPayment) => void
  readonly withLeg: (payment: StoredPayment, at: number, change: Partial<StoredLeg>) => StoredPayment
  readonly move: (payment: StoredPayment, at: number, event: RunEvent, change?: Partial<StoredLeg>) => StoredPayment
  readonly refundAccounts: Map<string, string>
  readonly log: (message: string) => void
}

export function createRefunds (context: RefundContext): (payment: StoredPayment, at: number, signal: AbortSignal, tries: number) => Promise<Move> {
  const { park, commit, log } = context
  return async (payment, at, signal, tries) => {
    const stored = payment.legs[at] as StoredLeg
    const held = stored.held as LegState
    // A step not yet signed is written by the integration's page; signed bytes are only sent, which needs no page.
    if (held.key !== undefined && held.step === undefined && context.away.waits(payment.id, stored.leg.facilitator)) return 'poll'
    context.away.forget(payment.id)
    const executor = context.executorFor(stored.leg.facilitator, payment.id)
    if (executor?.refund === undefined) return park(payment.id, 'no-executor')
    const signed = held.step
    let next: LegState
    try {
      next = await executor.refund(held, context.payerOf(payment), signal)
    } catch (error) {
      if (signal.aborted) return 'parked'
      // Only the Account the leg's key was made with can sign: nothing is asked while another is main, and the person is told which one to make main.
      if (error instanceof RefundAccountError) {
        if (error.account === undefined) context.refundAccounts.delete(payment.id)
        else context.refundAccounts.set(payment.id, error.account)
        return park(payment.id, 'waiting-refund-account')
      }
      // Signed bytes are held: what is left is sending them again, which is no question to the person and goes on being tried.
      if (signed !== undefined && error instanceof LegError && error.kind === 'unavailable') return 'poll'
      // A step the executor refused is due still: what it said reaches the log, for a report to read, since the panel names only that a check failed.
      if (error instanceof LegError && error.kind === 'refused') log(`[payments] a refund that is due was not signed: ${error.reason}`)
      if (error instanceof UnreadPaymentError) {
        commit(context.withLeg(payment, at, { stopBy: error.crypto }))
        return park(payment.id, 'not-read')
      }
      // A wallet that could not be asked yet (a launch finds the Account still starting) is no answer of the person's: the step is tried again as a first signature is, and waits for the person's Ask again only when the tries are used.
      if (!(error instanceof LegError && error.kind !== 'unavailable') && tries < MAX_TRIES) return 'retry'
      // A step the person answered no, or closed, stays due: it is asked again at the next launch or from the panel, never in a loop here.
      return park(payment.id, error instanceof LegError && error.kind === 'refused' ? 'check-failed' : 'waiting-refund')
    }
    const event = eventForPhase(stored.state, next.phase)
    if (event !== undefined) {
      if (event === 'broke') log(`[payments] payment ${payment.id}: a step failed: ${next.failure ?? 'no reason was given'}`)
      commit(context.move(payment, at, event, { held: next, ...(event === 'broke' ? { stop: 'network-failed' as const } : {}) }))
      return 'next'
    }
    if (next.phase !== 'refund-pending' || (next.step === undefined && next.payTo === undefined)) return park(payment.id, 'waiting-refund')
    if (JSON.stringify(next) === JSON.stringify(stored.held)) return 'poll'
    const kept = commit(context.withLeg(payment, at, { held: next }))
    if (!kept) { context.restore(payment); return 'poll' }
    return 'next'
  }
}
