import { describe, expect, it } from 'vitest'
import { checkQuotedLeg, readNetworkCost } from '../check-quote.js'
import { MAX_BTC_FEE_RATE } from '../fees.js'
import type { LegRequest, QuotedLeg } from '../types.js'
import { MAX_UNITS } from '../units.js'
import { ETH, NOW, quoted, quoter } from './fixtures.js'

const request: LegRequest = { from: ETH, to: ETH, amount: 100n }
const from = quoter('plain', [])

const check = (network: unknown) => checkQuotedLeg({ ...quoted(request), network } as unknown as QuotedLeg, request, from, NOW, { maxQuoteLifetimeMs: 300_000 })

describe('the network fee a quoter states', () => {
  it('is kept on the leg the planner holds when it is a gas cost or a Bitcoin rate', () => {
    expect(check({ kind: 'gas', asset: ETH, amount: 5n })).toMatchObject({ leg: { network: { kind: 'gas', asset: ETH, amount: 5n } } })
    expect(check({ kind: 'bitcoin', rate: 12 })).toMatchObject({ leg: { network: { kind: 'bitcoin', rate: 12 } } })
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
    ['a Bitcoin rate above the bound a payment is built under', { kind: 'bitcoin', rate: MAX_BTC_FEE_RATE + 1 }],
    ['a Bitcoin rate of zero', { kind: 'bitcoin', rate: 0 }],
    ['a Bitcoin rate that is not finite', { kind: 'bitcoin', rate: Number.POSITIVE_INFINITY }],
    ['a Bitcoin rate that is text', { kind: 'bitcoin', rate: '12' }],
    ['something that is not a record', 'free']
  ])('drops a leg that states %s', (_name, network) => {
    expect(check(network)).toEqual({ drop: 'malformed' })
  })

  it('reads the bound itself, and reads nothing as nothing', () => {
    expect(readNetworkCost({ kind: 'bitcoin', rate: MAX_BTC_FEE_RATE })).toEqual({ kind: 'bitcoin', rate: MAX_BTC_FEE_RATE })
    expect(readNetworkCost(undefined)).toBeUndefined()
    expect(readNetworkCost(null)).toBeNull()
  })
})
