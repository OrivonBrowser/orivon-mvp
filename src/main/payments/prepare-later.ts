// The checks that stand between a later leg and its signature. When the runner reaches leg 2 or 3 the quote may be hours old, so the leg
// takes its input from what the earlier leg delivered and never from the quote, is quoted again when its quote ran out, is prepared
// with the destination (the first time a facilitator learns it), is held to what the payee is owed, and is judged against the rules the person has now.
import { checkQuotedLeg } from '../../payments/check-quote.js'
import { DEFAULT_LIMITS } from '../../payments/compose.js'
import type { Facilitator, PreparedLeg } from '../../payments/facilitator.js'
import { changesOnPrepare, legAsPrepared, PayeeRefused } from '../../payments/facilitator.js'
import { withLaterLegMargin } from '../../payments/fees.js'
import { networkFeeOf } from '../../payments/network-fee.js'
import type { PaymentRules, RuleContext, RuleKind } from '../../payments/rules.js'
import { judgeRoute } from '../../payments/rules.js'
import type { Leg, Route } from '../../payments/types.js'
import { paymentTypeOf } from '../../payments/types.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'

export interface PrepareDeps {
  readonly facilitatorFor: (facilitatorId: string, origin: string) => Facilitator | undefined
  readonly rules: () => PaymentRules
  readonly ruleContext: (unit: StoredPayment['unit']) => RuleContext
  readonly now: () => number
}

export type Prepared =
  | { readonly ok: true, readonly leg: Leg, readonly prepared: PreparedLeg }
  /** `retry`: the failure is the service not answering, which may pass; anything else ends the leg. */
  | { readonly ok: false, readonly reason: StopReason, readonly retry: boolean }

const stop = (reason: StopReason, retry = false): Prepared => ({ ok: false, reason, retry })

function routeOf (payment: StoredPayment, index: number, leg: Leg): Route | undefined {
  const legs = payment.legs.map((stored, at) => at === index ? leg : stored.leg)
  const first = legs[0]
  const paymentType = first === undefined ? undefined : paymentTypeOf(first.from)
  return paymentType === undefined ? undefined : { id: payment.id, paymentType, legs, score: 'not-rated', expiresAt: 0, duration: { expected: 0, worst: 0 } }
}

const broken = (deps: PrepareDeps, payment: StoredPayment, index: number, leg: Leg): boolean => {
  const route = routeOf(payment, index, leg)
  return route === undefined || judgeRoute(route, deps.rules(), deps.ruleContext(payment.unit), payment.waived as readonly RuleKind[]).broken.length > 0
}

/** Why a leg that was prepared and then waited for its signature may no longer be asked: its facilitator is off, or a rule the person has now is broken. */
export function stopOfWaitingLeg (deps: PrepareDeps, payment: StoredPayment, index: number): StopReason | undefined {
  const stored = payment.legs[index]
  if (stored === undefined) return 'check-failed'
  if (deps.facilitatorFor(stored.leg.facilitator, payment.payer) === undefined) return 'no-executor'
  return broken(deps, payment, index, stored.leg) ? 'rule-broken' : undefined
}

/**
 * Whether a leg that waited for its signature can be asked as it was prepared. A deposit is stored whole with the leg, so it stands for as long as it may be sent, whatever the
 * quote it came from; any other leg needs its quote and the steps its facilitator holds, which a restart loses. What does not stand is prepared again.
 */
export function standsAsPrepared (deps: PrepareDeps, payment: StoredPayment, index: number): boolean {
  const stored = payment.legs[index]
  const sendBy = stored?.prepared?.deposit?.sendBy
  if (stored === undefined) return false
  if (sendBy !== undefined) return deps.now() < sendBy
  return stored.leg.expiresAt > deps.now() && deps.facilitatorFor(stored.leg.facilitator, payment.payer)?.holds?.(stored.leg, stored.destination) !== false
}

/** Whether a deposit asks more of the network than the plan kept back for the leg: its rate is the facilitator's word, and no sheet is left to show it on. */
function pastReserve (shown: Leg, prepared: PreparedLeg): boolean {
  const { deposit } = prepared
  if (deposit?.feeRate === undefined || shown.networkFee === undefined) return false
  const asked = networkFeeOf({ kind: 'bitcoin', rate: deposit.feeRate, ...(deposit.memo === undefined ? {} : { dataBytes: new TextEncoder().encode(deposit.memo).length }) })
  return asked.amount > withLaterLegMargin(shown.networkFee.amount)
}

export async function prepareLater (deps: PrepareDeps, payment: StoredPayment, index: number, signal: AbortSignal): Promise<Prepared> {
  const stored = payment.legs[index]
  const delivered = payment.legs[index - 1]?.held?.delivered
  if (stored === undefined || delivered === undefined) return stop('check-failed')
  const facilitator = deps.facilitatorFor(stored.leg.facilitator, payment.payer)
  if (facilitator === undefined) return stop('no-executor')
  let leg = stored.leg
  if (leg.expiresAt <= deps.now()) {
    const request = { from: leg.from, to: leg.to, amount: leg.output }
    let answers: readonly unknown[]
    try { answers = await facilitator.quote(request, signal) } catch { return stop('quote-unavailable', true) }
    const checked = answers.map((raw) => checkQuotedLeg(raw, request, facilitator, deps.now(), DEFAULT_LIMITS)).find((answer) => 'leg' in answer)
    if (checked === undefined || !('leg' in checked)) return stop('quote-unavailable')
    leg = { ...checked.leg, score: leg.score }
  }
  if (broken(deps, payment, index, leg)) return stop('rule-broken')
  const looked = await prepareOnce(deps, facilitator, payment, index, leg, BigInt(delivered), signal)
  // A facilitator whose price moved may answer the new amounts and nothing to sign: it is asked once more, at them.
  const signable = (answer: Prepared): boolean => !answer.ok || answer.prepared.deposit !== undefined || facilitator.holds?.(answer.leg, stored.destination) !== false
  if (!looked.ok || signable(looked)) return looked
  const again = await prepareOnce(deps, facilitator, payment, index, looked.leg, BigInt(delivered), signal)
  return signable(again) ? again : stop('quote-unavailable', true)
}

/** One `prepare` of a later leg, held to what the payee is owed, to what the plan kept back, to the rules of now and to what the leg before it delivered. */
async function prepareOnce (deps: PrepareDeps, facilitator: Facilitator, payment: StoredPayment, index: number, quoted: Leg, delivered: bigint, signal: AbortSignal): Promise<Prepared> {
  const stored = payment.legs[index] as StoredLeg
  let leg = quoted
  let prepared: PreparedLeg
  try {
    prepared = await facilitator.prepare(leg, { destination: stored.destination, ...(stored.refund === undefined ? {} : { refund: { kind: 'address' as const, address: stored.refund } }) }, signal)
  } catch (error) {
    // A refusal of the payee is the facilitator's answer to the address itself: another look cannot change it, so it ends the leg rather than being retried as a service that did not answer.
    return error instanceof PayeeRefused ? stop('check-failed') : stop('quote-unavailable', true)
  }
  if (pastReserve(stored.leg, prepared)) return stop('quote-unavailable', true)
  // A price that moved, or a facilitator that answers low, never lowers what the payee is paid: the last leg owes the output the person
  // confirmed and any other the input the next leg was quoted to take in, and a leg that falls short ends here with the earlier legs' funds in the wallet.
  const next = payment.legs[index + 1]
  const owed = next === undefined ? stored.leg.output : next.leg.input
  if (!(typeof prepared.output === 'bigint' && prepared.output >= owed)) return stop('pays-less')
  if (changesOnPrepare(leg, prepared).length > 0) {
    // The leg's own sheet shows what was prepared, and the rules are asked again of those amounts.
    leg = legAsPrepared(leg, prepared)
    if (broken(deps, payment, index, leg)) return stop('rule-broken')
  }
  if (delivered < prepared.input) return stop('delivered-less')
  return { ok: true, leg, prepared }
}
