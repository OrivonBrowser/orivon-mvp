// The network fee of each step after the first, read again when the person presses Pay and before anything moves. The plan reserved those steps at a margin above the fee it read
// (`LATER_LEG_FEE_MARGIN_PERCENT`); a fee that has already risen past that margin by Pay is found here, while the funds are still the person's, and not at a later step, after
// the earlier steps moved them. The question put to each step's facilitator is the pair and the amount the plan put to it. An answer that names other contracts than the ones
// the step was scored by is found here too: the score on the sheet would not be the one of what is signed.
import { checkQuotedLeg } from '../../payments/check-quote.js'
import { DEFAULT_LIMITS, untilAborted } from '../../payments/compose.js'
import type { Facilitator } from '../../payments/facilitator.js'
import { withLaterLegMargin } from '../../payments/fees.js'
import { sameContracts } from '../../payments/types.js'
import type { Leg, Route } from '../../payments/types.js'

/** Whether the fee of `fresh` is above what the plan reserved for `leg`, a step after the first. */
function risenPast (leg: Leg, fresh: Leg): boolean {
  const planned = leg.network
  const now = fresh.network
  return planned !== undefined && now !== undefined && planned.kind === now.kind && now.amount > withLaterLegMargin(planned.amount)
}

/**
 * The index of the first step after the first whose network fee is now above what the plan reserved for it, `unread` when the fee of a step that states one could not be read
 * now, `changed` when a step is no longer quoted with the contracts it was scored by, and undefined when every step is within its reserve. A step that states no network fee is
 * not asked.
 */
export async function laterFeeRise (facilitators: readonly Facilitator[], route: Route, now: number, signal: AbortSignal): Promise<number | 'unread' | 'changed' | undefined> {
  for (const [at, leg] of route.legs.entries()) {
    const facilitator = at === 0 || leg.network === undefined ? undefined : facilitators.find((candidate) => candidate.id === leg.facilitator)
    if (facilitator === undefined) continue
    const request = { from: leg.from, to: leg.to, amount: leg.output }
    let answers: readonly unknown[]
    // A facilitator that ignores its signal cannot hold Pay past the page leaving.
    try { answers = await untilAborted(facilitator.quote(request, signal), signal) } catch { return 'unread' }
    const offers = answers.flatMap((raw) => { const checked = checkQuotedLeg(raw, request, facilitator, now, DEFAULT_LIMITS); return 'leg' in checked ? [checked.leg] : [] })
    if (offers.length === 0) return 'unread'
    // An answer may offer several ways: the step is held to the one that was planned, wherever it is listed.
    const same = offers.filter((offer) => offer.mechanism === leg.mechanism && (leg.contracts === undefined || sameContracts(leg.contracts, offer.contracts ?? [])))
    const fresh = same.find((offer) => offer.input === leg.input) ?? same[0]
    if (fresh === undefined) return 'changed'
    if (risenPast(leg, fresh)) return at
  }
  return undefined
}
