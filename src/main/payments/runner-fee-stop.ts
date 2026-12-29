// What the runner makes of a step an executor refused for its network fee: a first step, refused before anything moved, ends the payment; a step after the first, refused with
// the funds of the steps before it already moved, waits for the person, who can add to the paying address, let the fee fall or ask again. A step that sent a transaction of its own ahead is never begun again, so it ends. Either way the words reach the log.
import { FeeNotCovered, FeeOutOfBounds } from './executors/executor.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { feeAssetWords } from './payments-view.js'
import type { FeeWait } from './payments-view.js'

export type FeeStop =
  | { readonly log: string, readonly wait: FeeWait }
  | { readonly log: string, readonly end: StopReason, readonly silent?: true }

/** The decision for a refusal at leg `at` of `payment`, or undefined when the refusal is not about the network fee. */
export function feeStopOf (error: unknown, payment: StoredPayment, at: number): FeeStop | undefined {
  if (!(error instanceof FeeNotCovered || error instanceof FeeOutOfBounds)) return undefined
  const stored = payment.legs[at] as StoredLeg
  const feeIn = error instanceof FeeNotCovered && error.short === 'input' ? '' : `; the network fee is paid in ${feeAssetWords(stored.leg)}`
  if (at > 0 && stored.sent === undefined) {
    const wait: FeeWait = error instanceof FeeOutOfBounds ? error.problem : error.short === 'input' ? 'input-short' : 'short'
    return { log: `[payments] payment ${payment.id}: step ${String(at + 1)} of ${String(payment.legs.length)} stopped and waits: ${error.reason}; the steps before it were sent and what they delivered is at the paying address${feeIn}`, wait }
  }
  const sent = stored.sent === undefined ? 'before anything was sent' : `after an earlier transaction of ${at === 0 ? 'its first step' : `step ${String(at + 1)}`} was sent`
  // A fee that cannot be read or is too high is no check that failed, and the log tells it: nothing of the payment stays for the person when nothing moved.
  return { log: `[payments] payment ${payment.id}: a payment stopped ${sent}: ${error.reason}${feeIn}`, ...(error instanceof FeeNotCovered ? { end: 'fee-not-covered' as const } : { end: 'check-failed' as const, silent: true as const }) }
}
