// The mark that a plan is one the person confirmed. `begin` takes nothing else, and no message and no file can make one.
import type { PreparedLeg } from '../../payments/facilitator.js'
import { withLaterLegMargin } from '../../payments/fees.js'
import type { RuleKind } from '../../payments/rules.js'
import type { Leg } from '../../payments/types.js'
import type { LegExecutor, Payer } from './executors/executor.js'
import type { StoredLeg, StoredPayment } from './in-progress-model.js'

const CONFIRMED: unique symbol = Symbol('confirmed payment')

/** What the code that holds the person's confirmation of a route hands the runner. */
export interface PaymentPlan {
  /** The paying site and the tab that asked: the tab is this launch's alone and is never written. */
  readonly payer: Payer
  readonly legs: readonly Leg[]
  /** Where each leg's output goes, and the address a failed leg comes back to when its facilitator is told one. */
  readonly details: readonly { readonly destination: string, readonly refund?: string }[]
  /** The first leg as the facilitator prepared it after Pay. */
  readonly first: PreparedLeg
  readonly unit: { readonly symbol: string, readonly decimals: number }
  readonly amount: string
  readonly waived: readonly RuleKind[]
  /** When the site stops accepting the payment: no leg is asked for its signature at or after it. */
  readonly deadlineAt?: number
}

export interface ConfirmedPayment extends PaymentPlan { readonly [CONFIRMED]: true }

/** Called by the code that holds the person's confirmation of a route, and by nothing that reads a message or a file. */
export const confirmedPayment = (plan: PaymentPlan): ConfirmedPayment => ({ ...plan, details: plan.details.map((detail) => ({ ...detail, destination: keptDestination(detail.destination) })), [CONFIRMED]: true })

/** A BOLT 11 invoice in the all-capitals form a QR code carries; it is kept in the lower case the stored file reads. */
const UPPER_INVOICE = /^LN[A-Z0-9]{1,4090}$/

/** A destination in the one spelling a payment is prepared, remembered and stored under. */
export const keptDestination = (destination: string): string => UPPER_INVOICE.test(destination) ? destination.toLowerCase() : destination

export const isConfirmedPayment = (value: unknown): value is ConfirmedPayment => typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[CONFIRMED] === true

/** What a leg after the first may cost the network, from coins or in gas, as `StoredLeg.most`: the first is signed at the fee the person saw. A later quote of the leg does not move it. */
const mostOf = (leg: Leg, at: number): Pick<StoredLeg, 'most'> => at === 0 || leg.network === undefined ? {} : { most: withLaterLegMargin(leg.network.amount).toString() }

/** The payment as the runner keeps it from the moment its route is confirmed: every leg quoted, the first as the facilitator prepared it. */
export const storedPaymentOf = (input: ConfirmedPayment, id: string, now: number): StoredPayment => ({
  id,
  payer: input.payer.origin,
  unit: input.unit,
  amount: input.amount,
  waived: input.waived,
  createdAt: now,
  ...(input.deadlineAt === undefined ? {} : { deadlineAt: input.deadlineAt }),
  legs: input.legs.map((leg, at): StoredLeg => ({ leg, destination: (input.details[at] as { destination: string }).destination, ...(input.details[at]?.refund === undefined ? {} : { refund: input.details[at]?.refund as string }), ...mostOf(leg, at), ...(at === 0 ? { prepared: input.first } : {}), state: 'quoted', since: now }))
})

/** Why a payment cannot be run at all, or undefined when it can: it is not one the sheet confirmed, its legs are not a plan, or a leg names a facilitator no executor serves. */
export function unrunnable (input: unknown, executorFor: (facilitatorId: string) => LegExecutor | undefined): 'not-confirmed' | 'invalid' | 'no-executor' | undefined {
  if (!isConfirmedPayment(input)) return 'not-confirmed'
  const { legs, details, payer } = input
  if (legs.length < 1 || legs.length > 3 || details.length !== legs.length || payer.sender === undefined) return 'invalid'
  return legs.some((leg) => executorFor(leg.facilitator) === undefined) ? 'no-executor' : undefined
}
