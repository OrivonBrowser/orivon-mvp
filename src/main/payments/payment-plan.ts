// The routes of an ask, planned and ranked for a sheet: the facilitators the person has on quote the ask, the legs are rated by the Web3 Score
// of the contract each signature is for, and the person's rules and order rank the result. Planning asks only for pairs and amounts (the
// planner derives every request from the ask), so what the person holds reaches no facilitator.
import { readDirectAsset } from '../../payments/assets.js'
import type { EthereumNetwork } from '../../payments/assets.js'
import { composeRoutes } from '../../payments/compose.js'
import type { Facilitator } from '../../payments/facilitator.js'
import { rankRoutes, routeOrder } from '../../payments/rank.js'
import type { RankContext, RankedRoute } from '../../payments/rank.js'
import { feesOf } from '../../payments/rules.js'
import type { RuleKind } from '../../payments/rules.js'
import { sameAsset } from '../../payments/types.js'
import type { AssetRef, FeeShortfall, Holding, PaymentAsk, Reach, Route, SupportedAsset, Unpriced } from '../../payments/types.js'
import type { LegScores } from './leg-scores.js'
import type { PaymentRulesSource } from './payments-subsystem.js'

/** What planning reads of the payments side of the process. */
export interface PlanServices {
  readonly facilitators: (origin: string) => readonly Facilitator[]
  readonly supportedAssets: () => readonly SupportedAsset[]
  readonly holdings: (origin: string) => Promise<readonly Holding[]>
  /** The most units one payment can carry from where the person's money lies (`PaymentsServices.most`). */
  readonly most?: (origin: string, asked: Reach, signal?: AbortSignal) => Promise<bigint | undefined>
  /** The most the network may charge a transfer of an asset to an address (`PaymentsServices.transferCost`). */
  readonly transferCost?: (origin: string, asset: AssetRef, to: string, signal?: AbortSignal) => Promise<bigint | undefined>
  readonly rules: () => PaymentRulesSource
  readonly scores: Pick<LegScores, 'rate'>
  readonly now: () => number
  /** Whether `address` holds code on `network`, read from that network's own servers, or null when that cannot be read. It carries the address and the network and nothing else. */
  readonly codeAt: (origin: string, address: string, network: EthereumNetwork, signal: AbortSignal) => Promise<boolean | null>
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

/** What planning found: the routes, the assets held back for the network fee alone (`ComposeResult.feeShort`), and why other ways to pay were left out (`ComposeResult.unpriced`). */
export interface PlannedRoutes {
  readonly routes: readonly Route[]
  readonly feeShort: readonly FeeShortfall[]
  readonly unpriced: readonly Unpriced[]
}

/** The address of the payee for an asset, or undefined when the page asked to be paid nothing in it. */
export type PayeeOf = (asset: AssetRef) => string | undefined

/** Whether the route pays an accept after it has stopped being good, as an invoice that has lapsed: one leg is held to the time it is expected to take, several to their worst, since the first has moved the funds by then. */
function outlasts (route: Route, asset: AssetRef, until: number, now: number): boolean {
  const last = route.legs[route.legs.length - 1]
  return last !== undefined && sameAsset(last.to, asset) && now + (route.legs.length > 1 ? route.duration.worst : route.duration.expected) * 1000 >= until
}

/**
 * The routes that can be paid from what the person holds, network fee included, every leg rated. Throws when the planner could not run; the caller shows no route.
 * Nothing about the payment goes to a node but, with `payeeOf`, whether the payee holds code, which the network fee of a transfer of Ether to it depends on: it is asked of a node, and of the
 * coin's Crypto when the payee may be a contract.
 */
export async function planRoutes (services: PlanServices, origin: string, ask: PaymentAsk, signal: AbortSignal, payeeOf?: PayeeOf): Promise<PlannedRoutes> {
  const holdings = await services.holdings(origin)
  const context = rankContextOf(services, origin, ask, [])
  const composed = await composeRoutes({
    ask,
    holdings,
    ...(services.most === undefined ? {} : { most: async (asked: Reach, stop?: AbortSignal) => await services.most?.(origin, asked, stop) }),
    quoters: services.facilitators(origin),
    supported: services.supportedAssets(),
    now: services.now(),
    signal,
    order: routeOrder(context),
    ...(payeeOf === undefined ? {} : {
      payeeHasCode: async (asset: AssetRef, stop?: AbortSignal) => {
        const payee = payeeOf(asset)
        const direct = readDirectAsset(asset)
        return payee === undefined || direct === undefined || direct.kind === 'bitcoin' ? null : await services.codeAt(origin, payee, direct.network, stop ?? signal)
      },
      payeeCost: async (asset: AssetRef, stop?: AbortSignal) => {
        const payee = payeeOf(asset)
        return payee === undefined ? undefined : await services.transferCost?.(origin, asset, payee, stop ?? signal)
      }
    })
  })
  const timed = ask.accepts.find((accept) => accept.until !== undefined)
  const inTime = timed?.until === undefined ? composed.routes : composed.routes.filter((route) => !outlasts(route, timed.asset, timed.until as number, services.now()))
  const unpriced: readonly Unpriced[] = inTime.length === composed.routes.length ? composed.unpriced : [...composed.unpriced, 'invoice-lapses']
  return { routes: await services.scores.rate(inTime, origin), feeShort: composed.feeShort, unpriced }
}

/** The routes in the order the sheet shows them. Pure over the routes: asking again with other rules set aside quotes nothing. */
export const rankPlanned = (services: PlanServices, origin: string, ask: PaymentAsk, routes: readonly Route[], ignoreOnce: readonly RuleKind[]): readonly RankedRoute[] =>
  rankRoutes(routes, rankContextOf(services, origin, ask, ignoreOnce))

/** Whether a step's score is lower than the one shown. A score that could not be read again is no lower one: a provider that did not answer in time must not redraw the sheet. */
function scoresLower (shown: Route, fresh: Route): boolean {
  return shown.legs.some((leg, at) => { const now = fresh.legs[at]?.score; return typeof leg.score === 'number' && typeof now === 'number' && now < leg.score })
}

/** What the person read of a route and would pay: if any of it differs in a later quote, the sheet is shown again. */
function priceOf (route: Route): string {
  return route.legs.map((leg) => [leg.facilitator, leg.input, leg.output, ...feesOf(leg).flatMap((fee) => [fee.amount, fee.asset.code, fee.asset.asset]), leg.target ?? '', ...[...leg.contracts ?? []].sort(),
    leg.mechanism, leg.custody, String(leg.inputs.timelockBlocks), ...[...leg.inputs.whoCanStop].sort(), leg.ifItFails].join('|')).join('>')
}

/** Whether a quote taken at Pay is the sheet the person pressed Pay on: the same routes in the same order, each at the same amounts, fees, contracts and terms, and no lower score. */
export function sameSheet (shown: readonly RankedRoute[], fresh: readonly RankedRoute[]): boolean {
  return shown.length === fresh.length && shown.every((entry, at) => entry.route.id === fresh[at]?.route.id && priceOf(entry.route) === priceOf((fresh[at] as RankedRoute).route) && !scoresLower(entry.route, (fresh[at] as RankedRoute).route) && entry.verdict.broken.join() === fresh[at]?.verdict.broken.join())
}
