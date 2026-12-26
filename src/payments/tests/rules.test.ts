import { describe, expect, it } from 'vitest'
import { judgeRoute, NO_RULES, prefersLightning, RULE_KINDS, totalFee } from '../rules.js'
import type { PaymentRules, Rule, RuleContext } from '../rules.js'
import type { PaymentType } from '../types.js'
import { BTC, ETH, leg, LN, route } from './fixtures.js'

const ctx: RuleContext = {
  unit: { symbol: 'USD', decimals: 2 },
  priceFee: (fee) => (fee.asset.asset === 'ETH' ? fee.amount * 100n : fee.asset.asset === 'USDC' ? fee.amount / 10_000n : undefined),
}
const rules = (type: PaymentType, ...list: Rule[]): PaymentRules => ({ ...NO_RULES, [type]: list })

describe('rules are off until set', () => {
  it('breaks nothing with the default rules', () => {
    const risky = route([leg({ custody: 'custodial', fee: { asset: BTC, amount: 10n ** 12n } })])
    expect(judgeRoute(risky, NO_RULES, ctx)).toEqual({ broken: [], waived: [] })
  })
})

describe('the rule set is the one of the funds that leave', () => {
  it('applies the Ethereum rules to an ETH-funded route that pays a Lightning accept', () => {
    const paid = route([leg({ from: ETH, to: LN, custody: 'custodial' })], { paymentType: 'ethereum' })
    expect(judgeRoute(paid, rules('ethereum', { kind: 'never-custodial' }), ctx).broken).toEqual(['never-custodial'])
    expect(judgeRoute(paid, rules('lightning', { kind: 'never-custodial' }), ctx).broken).toEqual([])
  })

  it('does not read a type the table has not got as a rule set', () => {
    const odd = route([leg()], { paymentType: '__proto__' as never })
    expect(judgeRoute(odd, rules('ethereum', { kind: 'never-custodial' }), ctx)).toEqual({ broken: [], waived: [] })
  })
})

describe('never-custodial', () => {
  const only = rules('ethereum', { kind: 'never-custodial' })
  it('refuses a custodial leg and a network-held leg, allows none and time-locked', () => {
    expect(judgeRoute(route([leg({ custody: 'custodial' })]), only, ctx).broken).toEqual(['never-custodial'])
    expect(judgeRoute(route([leg({ custody: 'network' })]), only, ctx).broken).toEqual(['never-custodial'])
    expect(judgeRoute(route([leg({ custody: 'none' }), leg({ custody: 'time-locked' })]), only, ctx).broken).toEqual([])
  })
})

describe('max-fee', () => {
  const limit = (value: string, unit?: string): PaymentRules => rules('ethereum', { kind: 'max-fee', limit: value, ...(unit === undefined ? {} : { unit }) })
  const fees = (...amounts: bigint[]) => route(amounts.map((amount) => leg({ fee: { asset: ETH, amount } })))

  it('sums the fees of every leg in the ask unit and compares with the limit', () => {
    expect(totalFee(fees(1n, 2n), ctx)).toBe(300n)
    expect(judgeRoute(fees(1n, 2n), limit('3.00'), ctx).broken).toEqual([])
    expect(judgeRoute(fees(1n, 3n), limit('3.00'), ctx).broken).toEqual(['max-fee'])
  })

  it('is broken by a fee that cannot be priced, never read as free', () => {
    const unpriced = route([leg({ fee: { asset: BTC, amount: 1n } })])
    expect(totalFee(unpriced, ctx)).toBeUndefined()
    expect(judgeRoute(unpriced, limit('1000.00'), ctx).broken).toEqual(['max-fee'])
    const negative = { ...ctx, priceFee: () => -1n }
    expect(judgeRoute(fees(1n), limit('1000.00'), negative).broken).toEqual(['max-fee'])
  })

  it('counts all that does not come out of a leg in one coin, whatever fee is stated', () => {
    const between = (input: bigint, stated: bigint) => route([leg({ from: ETH, to: ETH, input, output: 100n, fee: { asset: ETH, amount: stated } })])
    expect(totalFee(between(150n, 0n), ctx)).toBe(5_000n)
    expect(totalFee(between(150n, 50n), ctx)).toBe(5_000n)
    expect(totalFee(between(150n, 60n), ctx)).toBe(6_000n)
    expect(totalFee(between(100n, 0n), ctx)).toBe(0n)
  })

  it('needs no pricing for a fee of zero, and breaks on a limit it cannot read or one in another unit', () => {
    const free = route([leg({ fee: { asset: BTC, amount: 0n } })])
    expect(judgeRoute(free, limit('0'), ctx).broken).toEqual([])
    expect(judgeRoute(fees(1n), limit('three'), ctx).broken).toEqual(['max-fee'])
    expect(judgeRoute(fees(1n), limit('1000.00', 'EUR'), ctx).broken).toEqual(['max-fee'])
    expect(judgeRoute(fees(1n), limit('1000.00', 'USD'), ctx).broken).toEqual([])
  })
})

describe('only-facilitators and always-shield-through', () => {
  it('breaks on a leg of a facilitator outside the list, and on an empty list', () => {
    const mixed = route([leg({ facilitator: 'a' }), leg({ facilitator: 'b' })])
    expect(judgeRoute(mixed, rules('ethereum', { kind: 'only-facilitators', ids: ['a', 'b'] }), ctx).broken).toEqual([])
    expect(judgeRoute(mixed, rules('ethereum', { kind: 'only-facilitators', ids: ['a'] }), ctx).broken).toEqual(['only-facilitators'])
    expect(judgeRoute(mixed, rules('ethereum', { kind: 'only-facilitators', ids: [] }), ctx).broken).toEqual(['only-facilitators'])
  })

  it('wants a leg that goes through the named protocol', () => {
    const shielded = route([leg({ mechanism: 'shield', protocol: 'railgun' }), leg({ mechanism: 'unshield', protocol: 'railgun' })])
    const rule = rules('ethereum', { kind: 'always-shield-through', protocol: 'railgun' })
    expect(judgeRoute(shielded, rule, ctx).broken).toEqual([])
    expect(judgeRoute(route([leg()]), rule, ctx).broken).toEqual(['always-shield-through'])
    expect(judgeRoute(shielded, rules('ethereum', { kind: 'always-shield-through', protocol: 'other' }), ctx).broken).toEqual(['always-shield-through'])
  })
})

describe('a rule that cannot be evaluated breaks the route', () => {
  const bad: [string, unknown][] = [
    ['an unknown kind', { kind: 'brand-new' }],
    ['a missing protocol', { kind: 'always-shield-through' }],
    ['an empty protocol', { kind: 'always-shield-through', protocol: '' }],
    ['missing ids', { kind: 'only-facilitators' }],
  ]
  for (const [name, rule] of bad) {
    it(`breaks every route for ${name}`, () => {
      for (const one of [route([leg()]), route([leg({ mechanism: 'transfer' })])]) {
        expect(judgeRoute(one, rules('ethereum', rule as Rule), ctx).broken).toHaveLength(1)
      }
    })
  }
})

describe('ignoreOnce', () => {
  const stack = rules('ethereum', { kind: 'never-custodial' }, { kind: 'only-facilitators', ids: ['x'] })
  const bad = route([leg({ custody: 'custodial' })])

  it('lifts only the rules it names, and says which it lifted', () => {
    expect(judgeRoute(bad, stack, ctx)).toEqual({ broken: ['never-custodial', 'only-facilitators'], waived: [] })
    expect(judgeRoute(bad, stack, ctx, ['never-custodial'])).toEqual({ broken: ['only-facilitators'], waived: ['never-custodial'] })
  })

  it('is a parameter of one call: the rules object is unchanged and the next call without it breaks again', () => {
    const before = JSON.stringify(stack)
    judgeRoute(bad, stack, ctx, ['never-custodial', 'only-facilitators'])
    expect(JSON.stringify(stack)).toBe(before)
    expect(judgeRoute(bad, stack, ctx).broken).toHaveLength(2)
  })

  it('does not list a waived rule that the route meets', () => {
    expect(judgeRoute(route([leg()]), stack, ctx, ['never-custodial']).waived).toEqual([])
  })
})

describe('prefer-lightning', () => {
  it('is a preference: it never breaks a route, and applies by type and until ignored', () => {
    const preferring = rules('ethereum', { kind: 'prefer-lightning' })
    expect(judgeRoute(route([leg()]), preferring, ctx).broken).toEqual([])
    expect(prefersLightning(preferring, 'ethereum')).toBe(true)
    expect(prefersLightning(preferring, 'bitcoin-onchain')).toBe(false)
    expect(prefersLightning(preferring, 'ethereum', ['prefer-lightning'])).toBe(false)
  })
})

describe('a rule this version cannot read', () => {
  const unread = rules('ethereum', { kind: 'unread' })
  const cheap = route([leg({ custody: 'none', fee: { asset: ETH, amount: 0n } })])

  it('breaks every route of its type, however cheap and however self-custodied, and no route of another type', () => {
    expect(judgeRoute(cheap, unread, ctx)).toEqual({ broken: ['unread'], waived: [] })
    expect(judgeRoute(route([leg()], { paymentType: 'lightning' }), unread, ctx)).toEqual({ broken: [], waived: [] })
  })

  it('stands beside the rules that do read, which are judged as they were', () => {
    const both = rules('ethereum', { kind: 'never-custodial' }, { kind: 'unread' })
    expect(judgeRoute(route([leg({ custody: 'custodial' })]), both, ctx).broken).toEqual(['never-custodial', 'unread'])
    expect(judgeRoute(cheap, both, ctx).broken).toEqual(['unread'])
  })

  it('is set aside only by naming it, which is what the one explicit choice of a person does, and then lists as waived', () => {
    expect(judgeRoute(cheap, unread, ctx, ['never-custodial', 'max-fee'])).toEqual({ broken: ['unread'], waived: [] })
    expect(judgeRoute(cheap, unread, ctx, ['unread'])).toEqual({ broken: [], waived: ['unread'] })
  })

  it('is a kind a payment may record as set aside', () => {
    expect(RULE_KINDS).toContain('unread')
  })
})
