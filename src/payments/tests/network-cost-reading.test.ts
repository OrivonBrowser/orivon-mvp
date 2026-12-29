import { describe, expect, it } from 'vitest'
import { checkQuotedLeg, readNetworkCost } from '../check-quote.js'
import { MAX_QUOTED_FEE_RATE } from '../fees.js'
import type { LegRequest, QuotedLeg } from '../types.js'
import { MAX_UNITS } from '../units.js'
import { ETH, NOW, quoted, quoter } from './fixtures.js'

const request: LegRequest = { from: ETH, to: ETH, amount: 100n }
const from = quoter('plain', [])

const check = (network: unknown) => checkQuotedLeg({ ...quoted(request), network } as unknown as QuotedLeg, request, from, NOW, { maxQuoteLifetimeMs: 300_000 })

describe('the network fee a quoter states', () => {
  it('is kept on the leg the planner holds when it is a gas cost or what a payment of coins costs', () => {
    expect(check({ kind: 'gas', asset: ETH, amount: 5n })).toMatchObject({ leg: { network: { kind: 'gas', asset: ETH, amount: 5n } } })
    expect(check({ kind: 'coins', amount: 2_400n, feeRate: 12, memoBytes: 80 })).toMatchObject({ leg: { network: { kind: 'coins', amount: 2_400n, feeRate: 12, memoBytes: 80 } } })
    expect(check({ kind: 'gas', asset: ETH, amount: 5n, byPayee: true })).toMatchObject({ leg: { network: { byPayee: true } } })
  })

  it('is absent from a leg that states none', () => {
    const result = checkQuotedLeg(quoted(request), request, from, NOW, { maxQuoteLifetimeMs: 300_000 })
    expect('leg' in result && 'network' in result.leg).toBe(false)
  })

  it.each([
    ['a kind it does not know', { kind: 'tip', amount: 5n }],
    ['a gas cost in a number', { kind: 'gas', asset: ETH, amount: 5 }],
    ['a negative gas cost', { kind: 'gas', asset: ETH, amount: -1n }],
    ['a gas cost above any amount', { kind: 'gas', asset: ETH, amount: MAX_UNITS + 1n }],
    ['a gas cost with no asset', { kind: 'gas', amount: 5n }],
    ['a gas cost by the payee that says how', { kind: 'gas', asset: ETH, amount: 5n, byPayee: 6n }],
    ['coins at no cost', { kind: 'coins' }],
    ['coins at a cost in a number', { kind: 'coins', amount: 5 }],
    ['coins at a negative cost', { kind: 'coins', amount: -1n }],
    ['a rate above the bound a quote may state', { kind: 'coins', amount: 5n, feeRate: MAX_QUOTED_FEE_RATE + 1 }],
    ['a rate of zero', { kind: 'coins', amount: 5n, feeRate: 0 }],
    ['a rate that is not finite', { kind: 'coins', amount: 5n, feeRate: Number.POSITIVE_INFINITY }],
    ['a rate that is text', { kind: 'coins', amount: 5n, feeRate: '12' }],
    ['a memo longer than a data output', { kind: 'coins', amount: 5n, memoBytes: 81 }],
    ['something that is not a record', 'free']
  ])('drops a leg that states %s', (_name, network) => {
    expect(check(network)).toEqual({ drop: 'malformed' })
  })

  it('reads the bound itself, and reads nothing as nothing', () => {
    expect(readNetworkCost({ kind: 'coins', amount: 0n, feeRate: MAX_QUOTED_FEE_RATE })).toEqual({ kind: 'coins', amount: 0n, feeRate: MAX_QUOTED_FEE_RATE })
    expect(readNetworkCost(undefined)).toBeUndefined()
    expect(readNetworkCost(null)).toBeNull()
  })
})
