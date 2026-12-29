import { describe, expect, it } from 'vitest'
import { rateRoute, ratingOf, weakestLeg } from '../weakest-leg.js'
import { leg, route } from './fixtures.js'

describe('a route is as good as its weakest leg', () => {
  it('is the lowest score when every leg is rated', () => {
    expect(weakestLeg([leg({ score: 4 }), leg({ score: 2 }), leg({ score: 5 })])).toBe(2)
  })

  it('is not rated when any leg is not', () => {
    expect(weakestLeg([leg({ score: 5 }), leg({ score: 'not-rated' }), leg({ score: 5 })])).toBe('not-rated')
    expect(weakestLeg([])).toBe('not-rated')
  })

  it('reads a NaN, a string or a missing score as not rated, never as a number', () => {
    expect(ratingOf(Number.NaN)).toBe('not-rated')
    expect(ratingOf(Infinity)).toBe('not-rated')
    expect(ratingOf('4')).toBe('not-rated')
    expect(ratingOf(undefined)).toBe('not-rated')
    expect(weakestLeg([leg({ score: Number.NaN }), leg({ score: 5 })])).toBe('not-rated')
  })

  it('rates a route from a lookup, leaving a leg the lookup cannot judge unrated', () => {
    const base = route([leg({ facilitator: 'a' }), leg({ facilitator: 'b' })])
    expect(base.score).toBe('not-rated')
    expect(rateRoute(base, (one) => (one.facilitator === 'a' ? 4 : 3)).score).toBe(3)
    const partly = rateRoute(base, (one) => (one.facilitator === 'a' ? 4 : undefined))
    expect(partly.score).toBe('not-rated')
    expect(partly.legs.map((one) => one.score)).toEqual([4, 'not-rated'])
    expect(base.legs[0]?.score).toBe('not-rated')
  })
})
