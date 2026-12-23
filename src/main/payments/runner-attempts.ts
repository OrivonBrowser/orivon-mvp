// What the runner does with a leg whose beginning failed, and which records it keeps. Pure.
import { ownSendRootOf } from '../wallet/own-send-origin.js'
import { AddressHeldError, FeeNotCovered, LegError, UnreadPaymentError } from './executors/executor.js'
import type { SentStep } from './executors/executor.js'
import type { StopReason, StoredPayment } from './in-progress-model.js'
import type { FeeWait } from './payments-view.js'
import type { FeeStop } from './runner-fee-stop.js'

/** What becomes of a leg whose beginning failed: ended with a reason, asked again, or parked until the person asks. */
export type AttemptEnd =
  | { readonly kind: 'end', readonly reason: StopReason, readonly event: 'broke' | 'rejected', /** The end is told by the log alone: nothing of the payment stays for the person when nothing moved. */ readonly silent?: true }
  | { readonly kind: 'retry' }
  | { readonly kind: 'park', readonly reason: StopReason, readonly feeWait?: FeeWait }

/**
 * A leg that sent a transaction of its own ahead of the one it returns (`sent`) is never begun again, by a retry, by a second attempt over the wallet's page or
 * by the person's Ask again: a second beginning signs and sends those transactions a second time, and a step that pulls the input pulls it twice. It ends, and
 * its record says what was sent. A first leg ends as well, since nothing has moved that a later launch could ask for; a later leg that sent nothing waits.
 */
export function afterFailedStart (error: unknown, now: { readonly first: boolean, readonly sent: SentStep | undefined, readonly tries: number, readonly maxTries: number, readonly fee?: FeeStop, /** What a check that is no fee refused ended as: an earlier send from the address that may still be mined, or a failed check. */ readonly refusal?: StopReason }): AttemptEnd {
  const final = now.first || now.sent !== undefined
  if (error instanceof UnreadPaymentError) return final ? { kind: 'end', reason: 'not-read', event: 'broke' } : { kind: 'park', reason: 'not-read' }
  if (error instanceof AddressHeldError) return final ? { kind: 'end', reason: 'address-held', event: 'broke' } : { kind: 'park', reason: 'address-held' }
  switch (error instanceof LegError ? error.kind : 'unavailable') {
    case 'declined': return { kind: 'end', reason: 'rejected', event: 'rejected' }
    case 'refused':
      // A step after the first that sent nothing waits for the network fee, since the steps before it already moved the funds.
      if (!final && now.fee !== undefined && 'wait' in now.fee) return { kind: 'park', reason: 'fee-not-covered', feeWait: now.fee.wait }
      return { kind: 'end', reason: now.refusal ?? (error instanceof FeeNotCovered ? 'fee-not-covered' : 'check-failed'), event: 'broke', ...now.fee !== undefined && 'silent' in now.fee ? { silent: true as const } : {} }
    case 'cancelled': return final ? { kind: 'end', reason: 'interrupted', event: 'broke' } : { kind: 'park', reason: 'waiting-signature' }
    case 'unavailable':
      if (now.sent === undefined && now.tries < now.maxTries) return { kind: 'retry' }
      return final ? { kind: 'end', reason: 'network-failed', event: 'broke' } : { kind: 'park', reason: 'waiting-signature' }
  }
}

/**
 * Whether the record of a payment that ended tells the person something nobody else does: funds moved, a transaction was sent or held, or it ended for want of
 * its address or of a network fee it cannot cover. Such a record stays until the person dismisses it.
 */
export const tellsThePerson = (payment: StoredPayment): boolean => payment.legs.some((leg) => leg.held !== undefined || leg.state === 'done' || leg.sent !== undefined || leg.stop === 'address-held' || leg.stop === 'fee-not-covered')

/** A payment that ended for want of its address and sent nothing: its record is all there is of it. */
export const onlyAddressHeld = (payment: StoredPayment): boolean => payment.legs.every((stored) => stored.held === undefined && stored.sent === undefined && stored.state !== 'done') && payment.legs.some((stored) => stored.stop === 'address-held')

/** Whether `other` is an earlier record of the payment `payment`: the same payer (every send of the wallet page is one), amount and unit, ended for want of its address with nothing sent. */
export const repeatsOf = (payment: StoredPayment, other: StoredPayment): boolean => onlyAddressHeld(other) && ownSendRootOf(other.payer) === ownSendRootOf(payment.payer) && other.amount === payment.amount && other.unit.symbol === payment.unit.symbol
