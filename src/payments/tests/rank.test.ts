import { describe, expect, it } from 'vitest'
import { rankRoutes, routeOrder } from '../rank.js'
import type { RankContext } from '../rank.js'
import { NO_RULES } from '../rules.js'
import type { Rule } from '../rules.js'
import type { Leg, Route } from '../types.js'
import { BTC, ETH, leg, LN, route } from './fixtures.js'

const context = (over: Partial<RankContext> = {}): RankContext => ({
  priority: [],
  rules: NO_RULES,
  rule: { unit: { symbol: 'USD', decimals: 2 }, priceFee: (fee) => fee.amount },
  ...over,
})
const one = (id: string, over: Partial<Leg> = {}, routeOver: Partial<Route> = {}): Route => route([leg({ facilitator: id, input: BigInt(id.length), ...over })], { id, ...routeOver })
const ids = (routes: readonly Route[], ctx = context()): string[] => rankRoutes(routes, ctx).map((entry) => entry.route.id)

describe('priority comes first and is data', () => {
  it('orders by the person facilitator order, and routes of unlisted facilitators after the listed ones', () => {
    const routes = [one('c'), one('a'), one('b')]
    expect(ids(routes, context({ priority: ['b', 'a'] }))).toEqual(['b', 'a', 'c'])
    expect(ids(routes, context({ priority: ['a', 'b'] }))).toEqual(['a', 'b', 'c'])
  })

  it('puts direct transfer first only because the default order starts with it: dragging it down moves it', () => {
    const direct = one('builtin:direct', { mechanism: 'transfer', score: 5 }, { score: 5 })
    const swap = one('builtin:uniswap', { score: 3 }, { score: 3 })
    expect(ids([swap, direct], context({ priority: ['builtin:direct', 'builtin:uniswap'] }))).toEqual(['builtin:direct', 'builtin:uniswap'])
    expect(ids([swap, direct], context({ priority: ['builtin:uniswap', 'builtin:direct'] }))).toEqual(['builtin:uniswap', 'builtin:direct'])
  })

  it('places a multi-leg route by its worst-placed facilitator', () => {
    const mixed = route([leg({ facilitator: 'a' }), leg({ facilitator: 'z' })], { id: 'mixed' })
    expect(ids([mixed, one('b')], context({ priority: ['a', 'b', 'z'] }))).toEqual(['b', 'mixed'])
  })
})

describe('score, fee and time', () => {
  it('puts a route nobody rated below every rated route at equal priority, whatever its fee', () => {
    const rated = one('rated', { score: 1, fee: { asset: ETH, amount: 999n } }, { score: 1 })
    const unrated = one('unrated', { fee: { asset: ETH, amount: 0n } })
    expect(ids([unrated, rated])).toEqual(['rated', 'unrated'])
  })

  it('prefers a higher weakest-leg score, then a lower fee, then a shorter time, then the id', () => {
    const a = one('a', { score: 3, fee: { asset: ETH, amount: 5n } }, { score: 3 })
    const b = one('b', { score: 4, fee: { asset: ETH, amount: 9n } }, { score: 4 })
    const c = one('c', { score: 4, fee: { asset: ETH, amount: 2n } }, { score: 4 })
    expect(ids([a, b, c])).toEqual(['c', 'b', 'a'])
    const slow = one('a-slow', { duration: { expected: 600, worst: 700 } }, { duration: { expected: 600, worst: 700 } })
    const fast = one('z-fast', { duration: { expected: 60, worst: 70 } }, { duration: { expected: 60, worst: 70 } })
    expect(ids([slow, fast])).toEqual(['z-fast', 'a-slow'])
    expect(ids([one('y'), one('x')])).toEqual(['x', 'y'])
  })

  it('puts a route whose fee cannot be priced after one that can', () => {
    const ctx = context({ rule: { unit: { symbol: 'USD', decimals: 2 }, priceFee: (fee) => (fee.asset.asset === 'BTC' ? undefined : fee.amount) } })
    expect(ids([one('unpriced', { fee: { asset: BTC, amount: 1n } }), one('priced', { fee: { asset: ETH, amount: 10n ** 9n } })], ctx)).toEqual(['priced', 'unpriced'])
  })
})

describe('the order is total', () => {
  it('is the same for every input order, with NaN scores, NaN durations and a non-bigint price', () => {
    const odd = [
      one('nan', {}, { score: Number.NaN, duration: { expected: Number.NaN, worst: Number.NaN } }),
      one('rated', { score: 2 }, { score: 2 }),
      one('undef', {}, { score: undefined as never }),
      one('inf', {}, { duration: { expected: Infinity, worst: Infinity } }),
      one('plain'),
    ]
    const ctx = context({ rule: { unit: { symbol: 'USD', decimals: 2 }, priceFee: () => 'x' as never } })
    const expected = ids(odd, ctx)
    expect(expected[0]).toBe('rated')
    for (let shift = 1; shift < odd.length; shift++) expect(ids([...odd.slice(shift), ...odd.slice(0, shift)], ctx)).toEqual(expected)
    expect(ids([...odd].reverse(), ctx)).toEqual(expected)
  })
})

describe('rules', () => {
  const never: Rule = { kind: 'never-custodial' }
  const custodial = one('cust', { custody: 'custodial' })
  const clean = one('clean')

  it('lists a route that breaks a rule after every route that does not, with the rule named', () => {
    const ctx = context({ rules: { ...NO_RULES, ethereum: [never] }, priority: ['cust', 'clean'] })
    const ranked = rankRoutes([custodial, clean], ctx)
    expect(ranked.map((entry) => entry.route.id)).toEqual(['clean', 'cust'])
    expect(ranked[1]?.verdict.broken).toEqual(['never-custodial'])
  })

  it('lists a route that breaks fewer rules before one that breaks more, whatever the person\'s order of facilitators', () => {
    const unread: Rule = { kind: 'unread' }
    const ctx = context({ rules: { ...NO_RULES, ethereum: [never, unread] }, priority: ['cust', 'clean'] })
    const ranked = rankRoutes([custodial, clean], ctx)
    expect(ranked.map((entry) => entry.route.id)).toEqual(['clean', 'cust'])
    expect(ranked.map((entry) => entry.verdict.broken.length)).toEqual([1, 2])
  })

  it('ranks them by priority again once the rule is set aside for the ask', () => {
    const ctx = context({ rules: { ...NO_RULES, ethereum: [never] }, priority: ['cust', 'clean'], ignoreOnce: ['never-custodial'] })
    const ranked = rankRoutes([clean, custodial], ctx)
    expect(ranked.map((entry) => entry.route.id)).toEqual(['cust', 'clean'])
    expect(ranked[0]?.verdict).toEqual({ broken: [], waived: ['never-custodial'] })
  })

  it('prefer-lightning lifts a route that uses Lightning above an equal-priority one, and not above a better priority', () => {
    const lightning = route([leg({ mechanism: 'lightning', from: LN, facilitator: 'boltz' })], { id: 'z-ln' })
    const plain = one('a-plain')
    const ctx = context({ rules: { ...NO_RULES, ethereum: [{ kind: 'prefer-lightning' }] } })
    expect(ids([plain, lightning], ctx)).toEqual(['z-ln', 'a-plain'])
    expect(ids([plain, lightning], context())).toEqual(['a-plain', 'z-ln'])
    expect(ids([plain, lightning], { ...ctx, priority: ['a-plain', 'boltz'] })).toEqual(['a-plain', 'z-ln'])
  })

  it('gives the same order through routeOrder as through rankRoutes', () => {
    const routes = [one('c'), one('a', { custody: 'custodial' }), one('b')]
    const ctx = context({ rules: { ...NO_RULES, ethereum: [never] } })
    expect([...routes].sort(routeOrder(ctx)).map((entry) => entry.id)).toEqual(ids(routes, ctx))
  })
})
