// The payment as the file holds it before its first step.
import type { ConfirmedPayment } from './confirmed-payment.js'
import type { StoredLeg, StoredPayment } from './in-progress-model.js'

/** Every leg quoted and the first one prepared, with the deadline of the request when it set one. */
export function storedPaymentOf (input: ConfirmedPayment, id: string, now: number): StoredPayment {
  const { legs, details, first, payer } = input
  return {
    id,
    payer: payer.origin,
    unit: input.unit,
    amount: input.amount,
    waived: input.waived,
    createdAt: now,
    ...(input.deadlineAt === undefined ? {} : { deadlineAt: input.deadlineAt }),
    legs: legs.map((leg, at): StoredLeg => ({ leg, destination: (details[at] as { destination: string }).destination, ...(details[at]?.refund === undefined ? {} : { refund: details[at]?.refund as string }), ...(at === 0 ? { prepared: first } : {}), state: 'quoted', since: now }))
  }
}
