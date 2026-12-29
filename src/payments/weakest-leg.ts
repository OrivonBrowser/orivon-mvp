import type { Leg, LegScore, Route } from './types.js'

/** A finite number is a rating; anything else (NaN, a string, a missing value) is not. */
export function ratingOf(value: unknown): LegScore {
  return typeof value === 'number' && Number.isFinite(value) ? value : 'not-rated'
}

/** A chain is as trustworthy as its worst step, and one step nobody judged leaves the chain unjudged. */
export function weakestLeg(legs: readonly Pick<Leg, 'score'>[]): LegScore {
  if (legs.length === 0) return 'not-rated'
  let weakest = Infinity
  for (const leg of legs) {
    const score = ratingOf(leg.score)
    if (score === 'not-rated') return 'not-rated'
    if (score < weakest) weakest = score
  }
  return weakest
}

/** The route with each leg scored by `scoreOf` (a leg it cannot judge stays not rated) and its own score recomputed. */
export function rateRoute(route: Route, scoreOf: (leg: Leg) => unknown): Route {
  const legs = route.legs.map((leg) => ({ ...leg, score: ratingOf(scoreOf(leg)) }))
  return { ...route, legs, score: weakestLeg(legs) }
}
