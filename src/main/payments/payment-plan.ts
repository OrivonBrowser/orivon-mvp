// The routes of an ask, planned and ranked for a sheet: the facilitators the person has on quote the ask, the legs are rated by the Web3 Score
// of the contract each signature is for, and the person's rules and order rank the result. Planning asks only for pairs and amounts (the
// planner derives every request from the ask), so what the person holds reaches no facilitator.
import { composeRoutes } from '../../payments/compose.js'
import type { Facilitator } from '../../payments/facilitator.js'
import { rankRoutes, routeOrder } from '../../payments/rank.js'
import type { RankContext, RankedRoute } from '../../payments/rank.js'
import type { RuleKind } from '../../payments/rules.js'
import type { AssetRef, FeeShortfall, Holding, Leg, PaymentAsk, Route, SupportedAsset } from '../../payments/types.js'
import type { LegScores } from './leg-scores.js'
import type { PaymentRulesSource } from './payments-subsystem.js'

/** What planning reads of the payments side of the process. */
export interface PlanServices {
  readonly facilitators: (origin: string) => readonly Facilitator[]
  readonly supportedAssets: () => readonly SupportedAsset[]
  readonly holdings: (origin: string) => Promise<readonly Holding[]>
  readonly rules: () => PaymentRulesSource
  readonly scores: Pick<LegScores, 'rate'>
  readonly now: () => number
}

/** The context the ranking reads: the person's order of facilitators, the rules of now, and the rules set aside for this payment. */
export function rankContextOf (services: PlanServices, origin: string, ask: PaymentAsk, ignoreOnce: readonly RuleKind[]): RankContext {
  const source = services.rules()
  return {
    priority: services.facilitators(origin).map((facilitator) => facilitator.id),
    rules: source.rules(),
    rule: source.ruleContext(ask.unit),
    ...(ignoreOnce.length === 0 ? {} : { ignoreOnce })
  }
}

/** What planning found: the routes, and the assets held back for the network fee alone (`ComposeResult.feeShort`). */
export interface PlannedRoutes {
  readonly routes: readonly Route[]
  readonly feeShort: readonly FeeShortfall[]
}

/** The address of the payee for an asset, or undefined when the page asked to be paid nothing in it. */
export type PayeeOf = (asset: AssetRef) => string | undefined

/**
 * The network fee of a route that is one leg, now that the payee is known, asked of the facilitator that quoted the leg: a payee that is a contract can need more gas than
 * the quote could state. A route of several legs keeps what its quotes state, since the person does not hold the input of a later leg yet for the node to simulate the call.
 */
function pricedWith (facilitators: readonly Facilitator[], payeeOf: PayeeOf) {
  return async (legs: readonly Leg[], signal?: AbortSignal): Promise<readonly Leg[] | null> => {
    const only = legs.length === 1 ? legs[0] : undefined
    const payee = only === undefined ? undefined : payeeOf(only.to)
    const owner = only === undefined ? undefined : facilitators.find((facilitator) => facilitator.id === only.facilitator)
    if (only === undefined || payee === undefined || owner?.networkFor === undefined) return legs
    const network = await owner.networkFor(only, payee, signal)
    if (network === null) return null
    return network === undefined ? legs : [{ ...only, network }]
  }
}

/**
 * The routes that can be paid from what the person holds, network fee included, every leg rated. Throws when the planner could not run; the caller shows no route.
 * With `payeeOf`, the network fee of a route that is one leg is read for the payee it pays.
 */
export async function planRoutes (services: PlanServices, origin: string, ask: PaymentAsk, signal: AbortSignal, payeeOf?: PayeeOf): Promise<PlannedRoutes> {
  const holdings = await services.holdings(origin)
  const context = rankContextOf(services, origin, ask, [])
  const facilitators = services.facilitators(origin)
  const composed = await composeRoutes({
    ask,
    holdings,
    quoters: facilitators,
    supported: services.supportedAssets(),
    now: services.now(),
    signal,
    order: routeOrder(context),
    ...(payeeOf === undefined ? {} : { priced: pricedWith(facilitators, payeeOf) })
  })
  return { routes: await services.scores.rate(composed.routes, origin), feeShort: composed.feeShort }
}

/** The routes in the order the sheet shows them. Pure over the routes: asking again with other rules set aside quotes nothing. */
export const rankPlanned = (services: PlanServices, origin: string, ask: PaymentAsk, routes: readonly Route[], ignoreOnce: readonly RuleKind[]): readonly RankedRoute[] =>
  rankRoutes(routes, rankContextOf(services, origin, ask, ignoreOnce))

/** What the person read of a route and would pay: if any of it differs in a later quote, the sheet is shown again. */
function priceOf (route: Route): string {
  return route.legs.map((leg) => [leg.facilitator, leg.input, leg.output, leg.fee.amount, leg.fee.asset.code, leg.fee.asset.asset, leg.target ?? ''].join('|')).join('>')
}

/** Whether a quote taken at Pay is the sheet the person pressed Pay on: the same routes in the same order, each at the same amounts, fees and contracts. */
export function sameSheet (shown: readonly RankedRoute[], fresh: readonly RankedRoute[]): boolean {
  return shown.length === fresh.length && shown.every((entry, at) => entry.route.id === fresh[at]?.route.id && priceOf(entry.route) === priceOf((fresh[at] as RankedRoute).route) && entry.verdict.broken.join() === fresh[at]?.verdict.broken.join())
}
