// The checks that stand between a later leg and its signature. When the runner reaches leg 2 or 3 the quote may be hours old, so the leg
// takes its input from what the earlier leg delivered and never from the quote, is quoted again when its quote ran out or was forgotten, is prepared
// with the destination (the first time a facilitator learns it), is held to what the payee is owed, and is judged against the rules the person has now.
import { checkQuotedLeg } from '../../payments/check-quote.js'
import { DEFAULT_LIMITS } from '../../payments/compose.js'
import type { Facilitator, PreparedLeg } from '../../payments/facilitator.js'
import { changesOnPrepare, legAsPrepared, PayeeRefused, QuoteForgotten } from '../../payments/facilitator.js'
import { withLaterLegMargin } from '../../payments/fees.js'
import type { PaymentRules, RuleContext, RuleKind } from '../../payments/rules.js'
import { judgeRoute, rulesOf, totalFee } from '../../payments/rules.js'
import type { Leg, Route } from '../../payments/types.js'
import { CUSTODIES, paymentTypeOf, sameContracts } from '../../payments/types.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'

export interface PrepareDeps {
  readonly facilitatorFor: (facilitatorId: string, origin: string) => Facilitator | undefined
  readonly rules: () => PaymentRules
  readonly ruleContext: (unit: StoredPayment['unit']) => RuleContext
  /** Reads the prices of the coins the person holds again, for the site that is paid; left out, the ones read last are all there are. */
  readonly readPrices?: (payer: string) => Promise<void>
  readonly now: () => number
  readonly log?: (message: string) => void
}

export type Prepared =
  | { readonly ok: true, readonly leg: Leg, readonly prepared: PreparedLeg }
  /** `retry`: the failure is the service not answering, which may pass; anything else ends the leg. */
  | { readonly ok: false, readonly reason: StopReason, readonly retry: boolean }

const stop = (reason: StopReason, retry = false): Prepared => ({ ok: false, reason, retry })

/** The quote of the leg ran out, or a relaunch forgot it and it no longer stands as it was. The legs before have moved the funds, so the leg is quoted again at once. */
const FORGOTTEN = stop('quote-unavailable', true)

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

/**
 * Whether a rule about fees holds for the payment and the leg cannot be priced, once the prices have been read again: a leg may come up hours after its sheet, or after
 * a relaunch, when no price is kept any more. That says nothing of the fee, and the legs before have moved the funds, so it is a reason to look again and not yet a broken rule.
 */
export async function unpricedLeg (deps: PrepareDeps, payment: StoredPayment, index: number): Promise<boolean> {
  const stored = payment.legs[index]
  const route = stored === undefined ? undefined : routeOf(payment, index, stored.leg)
  if (route === undefined || payment.waived.includes('max-fee')) return false
  const unpriced = (): boolean => rulesOf(deps.rules(), route.paymentType).some((rule) => rule.kind === 'max-fee') && totalFee(route, deps.ruleContext(payment.unit)) === undefined
  if (!unpriced()) return false
  await deps.readPrices?.(payment.payer).catch(() => {})
  return unpriced()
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

/** The most the network may ask for a later leg, as the plan fixed it. A record of an earlier version holds the fee the leg was priced at, whose margin stands for it. */
export function mostOf ({ most, leg }: StoredLeg): bigint | undefined {
  if (most !== undefined) return BigInt(most)
  return leg.networkFee === undefined ? undefined : withLaterLegMargin(leg.networkFee.amount)
}

/** Whether a deposit asks more of the network than the plan kept back for the leg: its rate is the facilitator's word, and no sheet is left to show it on. */
function pastReserve (stored: StoredLeg, prepared: PreparedLeg): boolean {
  const most = mostOf(stored)
  return prepared.networkFee !== undefined && most !== undefined && prepared.networkFee.amount > most
}

/** Whether the leg is one an earlier version kept without the contracts its quote named: nothing says which ones it was scored by. */
const keptUnnamed = (leg: Leg): boolean => leg.contracts === undefined && leg.target !== undefined && leg.mechanism !== 'transfer'

/**
 * Whether a new quote holds the person's funds no worse than the leg they confirmed: the same kind of operation, no stronger custody, a time lock where there was one and no
 * longer, and nobody new who can stop it. No sheet is left to show a later leg's new terms on.
 */
export function termsNoWorse (confirmed: Leg, fresh: Leg): boolean {
  const lock = confirmed.inputs.timelockBlocks
  const now = fresh.inputs.timelockBlocks
  return fresh.mechanism === confirmed.mechanism && CUSTODIES.indexOf(fresh.custody) <= CUSTODIES.indexOf(confirmed.custody) &&
    (lock === null ? now === null : now !== null && now <= lock) &&
    fresh.inputs.whoCanStop.every((stopper) => stopper === 'nobody' || confirmed.inputs.whoCanStop.includes(stopper))
}

/**
 * Readies leg `index` for its signature. The person confirmed the leg at the score of the contracts its quote named, and this is the last look before a signature: a new quote is taken only when it
 * names those, and one that names others leaves the leg as it is, with what the leg before it delivered in the person's wallet.
 */
export async function prepareLater (deps: PrepareDeps, payment: StoredPayment, index: number, signal: AbortSignal): Promise<Prepared> {
  const stored = payment.legs[index]
  const delivered = payment.legs[index - 1]?.held?.delivered
  if (stored === undefined || delivered === undefined) return stop('check-failed')
  const facilitator = deps.facilitatorFor(stored.leg.facilitator, payment.payer)
  if (facilitator === undefined) return stop('no-executor')
  const unnamed = keptUnnamed(stored.leg)
  const leg: Leg = unnamed ? { ...stored.leg, score: 'not-rated' } : stored.leg
  const prepare = async (quoted: Leg): Promise<Prepared> => broken(deps, payment, index, quoted) ? stop('rule-broken') : await prepareOnce(deps, facilitator, payment, index, quoted, BigInt(delivered), signal)
  let looked = leg.expiresAt <= deps.now() ? FORGOTTEN : await prepare(leg)
  if (looked === FORGOTTEN) {
    const request = { from: leg.from, to: leg.to, amount: leg.output }
    let answers: readonly unknown[]
    try { answers = await facilitator.quote(request, signal) } catch { return stop('quote-unavailable', true) }
    const quoted = answers.flatMap((raw) => { const checked = checkQuotedLeg(raw, request, facilitator, deps.now(), DEFAULT_LIMITS); return 'leg' in checked ? [checked.leg] : [] })
    // Nothing offered may pass, as a node that is not up yet at a launch does; an answer that is no quote of this leg does not.
    if (quoted.length === 0) return stop('quote-unavailable', answers.length === 0)
    const fresh = quoted.find((offer) => (unnamed || sameContracts(offer.contracts ?? [], leg.contracts ?? [])) && termsNoWorse(leg, offer))
    if (fresh === undefined) {
      deps.log?.(`[payments] payment ${payment.id}: step ${String(index + 1)} of ${String(payment.legs.length)} was not signed: its facilitator now names other contracts than the ones the step was scored by, or worse terms`)
      return stop('quote-unavailable', true)
    }
    looked = await prepare({ ...fresh, score: leg.score })
  }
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
    if (error instanceof PayeeRefused) return stop('check-failed')
    return error instanceof QuoteForgotten ? FORGOTTEN : stop('quote-unavailable', true)
  }
  if (pastReserve(stored, prepared)) return stop('quote-unavailable', true)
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
