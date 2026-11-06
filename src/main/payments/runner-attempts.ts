// What the runner does with a leg whose beginning failed, and which records it keeps. Pure.
import { AddressHeldError, FeeNotCovered, LegError } from './executors/executor.js'
import type { SentStep } from './executors/executor.js'
import type { StopReason, StoredPayment } from './in-progress-model.js'

/** What becomes of a leg whose beginning failed: ended with a reason, asked again, or parked until the person asks. */
export type AttemptEnd =
  | { readonly kind: 'end', readonly reason: StopReason, readonly event: 'broke' | 'rejected' }
  | { readonly kind: 'retry' }
  | { readonly kind: 'park', readonly reason: StopReason }

/**
 * A leg that sent a transaction of its own ahead of the one it returns (`sent`) is never begun again, by a retry, by a second attempt over the wallet's page or
 * by the person's Ask again: a second beginning signs and sends those transactions a second time, and a step that pulls the input pulls it twice. It ends, and
 * its record says what was sent. A first leg ends as well, since nothing has moved that a later launch could ask for; a later leg that sent nothing waits.
 */
export function afterFailedStart (error: unknown, now: { readonly first: boolean, readonly sent: SentStep | undefined, readonly tries: number, readonly maxTries: number }): AttemptEnd {
  const final = now.first || now.sent !== undefined
  if (error instanceof AddressHeldError) return final ? { kind: 'end', reason: 'address-held', event: 'broke' } : { kind: 'park', reason: 'address-held' }
  switch (error instanceof LegError ? error.kind : 'unavailable') {
    case 'declined': return { kind: 'end', reason: 'rejected', event: 'rejected' }
    case 'refused': return { kind: 'end', reason: error instanceof FeeNotCovered ? 'fee-not-covered' : 'check-failed', event: 'broke' }
    case 'cancelled': return final ? { kind: 'end', reason: 'interrupted', event: 'broke' } : { kind: 'park', reason: 'waiting-signature' }
    case 'unavailable':
      if (now.sent === undefined && now.tries < now.maxTries) return { kind: 'retry' }
      return final ? { kind: 'end', reason: 'network-failed', event: 'broke' } : { kind: 'park', reason: 'waiting-signature' }
  }
}

/**
 * Whether the record of a payment that ended tells the person something nobody else does: funds moved, a transaction was sent or held, or it ended for want of
 * its address or for a network fee its address could not cover. Such a record stays until the person dismisses it.
 */
export const tellsThePerson = (payment: StoredPayment): boolean => payment.legs.some((leg) => leg.held !== undefined || leg.state === 'done' || leg.sent !== undefined || leg.stop === 'address-held' || leg.stop === 'fee-not-covered')
