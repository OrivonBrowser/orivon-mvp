import type { PaymentRules, RuleContext, RuleKind, RuleVerdict } from './rules.js'
import { judgeRoute, prefersLightning, totalFee, usesLightning } from './rules.js'
import type { Route } from './types.js'
import { ratingOf } from './weakest-leg.js'

export interface RankContext {
  /**
   * The person's order of facilitators, most preferred first, as registry ids. Direct transfer leads
   * only because the order starts with it by default; nothing here knows its id.
   */
  readonly priority: readonly string[]
  readonly rules: PaymentRules
  readonly rule: RuleContext
  readonly ignoreOnce?: readonly RuleKind[]
}

export interface RankedRoute {
  readonly route: Route
  readonly verdict: RuleVerdict
}

interface RankKey {
  readonly blocked: number
  readonly priority: number
  readonly preferred: number
  readonly unrated: number
  readonly score: number
  readonly unpriced: number
  readonly fee: bigint
  readonly expected: number
  readonly id: string
}

/** A key part is never NaN or undefined: the comparator below must be a total order. */
function finite(value: number): number {
  return Number.isFinite(value) ? value : Number.MAX_VALUE
}

function position(priority: readonly string[], facilitator: string): number {
  const at = priority.indexOf(facilitator)
  return at === -1 ? priority.length : at
}

function keyOf(route: Route, context: RankContext, verdict: RuleVerdict): RankKey {
  const score = ratingOf(route.score)
  const fee = totalFee(route, context.rule.priceFee)
  const wantsLightning = prefersLightning(context.rules, route.paymentType, context.ignoreOnce)
  return {
    blocked: verdict.broken.length,
    priority: route.legs.reduce((worst, leg) => Math.max(worst, position(context.priority, leg.facilitator)), 0),
    preferred: wantsLightning && !usesLightning(route) ? 1 : 0,
    unrated: score === 'not-rated' ? 1 : 0,
    score: score === 'not-rated' ? 0 : -score,
    unpriced: fee === undefined ? 1 : 0,
    fee: fee ?? 0n,
    expected: finite(route.duration.expected),
    id: route.id,
  }
}

function compareParts<T extends number | bigint | string>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function compareKeys(a: RankKey, b: RankKey): number {
  return (
    compareParts(a.blocked, b.blocked) ||
    compareParts(a.priority, b.priority) ||
    compareParts(a.preferred, b.preferred) ||
    compareParts(a.unrated, b.unrated) ||
    compareParts(a.score, b.score) ||
    compareParts(a.unpriced, b.unpriced) ||
    compareParts(a.fee, b.fee) ||
    compareParts(a.expected, b.expected) ||
    compareParts(a.id, b.id)
  )
}

/**
 * Routes in the order the sheet shows them. A route that breaks a rule the person has not set aside
 * comes after every route that does not, and a route that breaks fewer rules before one that breaks more, so that
 * setting aside the rules of the first route lists lifts the fewest; within each group the order is the person's
 * facilitator priority (the worst-placed facilitator of the route), then the prefer-lightning rule, then the
 * weakest leg's score with a route nobody rated below every rated one, then the fee, then the expected time.
 */
export function rankRoutes(routes: readonly Route[], context: RankContext): readonly RankedRoute[] {
  const ranked = routes.map((route) => {
    const verdict = judgeRoute(route, context.rules, context.rule, context.ignoreOnce)
    return { route, verdict, key: keyOf(route, context, verdict) }
  })
  ranked.sort((a, b) => compareKeys(a.key, b.key))
  return ranked.map(({ route, verdict }) => ({ route, verdict }))
}

/** The same order as a comparator over routes, for choosing which routes to keep before ranking. */
export function routeOrder(context: RankContext): (a: Route, b: Route) => number {
  const keys = new WeakMap<Route, RankKey>()
  const keyFor = (route: Route): RankKey => {
    let key = keys.get(route)
    if (key === undefined) {
      key = keyOf(route, context, judgeRoute(route, context.rules, context.rule, context.ignoreOnce))
      keys.set(route, key)
    }
    return key
  }
  return (a, b) => compareKeys(keyFor(a), keyFor(b))
}
