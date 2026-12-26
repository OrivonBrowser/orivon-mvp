import { describe, expect, it } from 'vitest'
import { createFeePrices, FEE_PRICE_TTL_MS } from '../fee-prices.js'
import { judgeRoute, totalFee } from '../rules.js'
import type { PaymentRules } from '../rules.js'
import type { Route } from '../types.js'

const USD = { symbol: 'USD', decimals: 2 }
const ETH_FEE = { asset: { code: 'ETH_0_1', asset: 'ETH' }, amount: 10n ** 15n }
const route = (fee = ETH_FEE): Route => ({ id: 'r', paymentType: 'ethereum', legs: [{ fee, custody: 'none', from: ETH_FEE.asset, to: ETH_FEE.asset, input: 1n, output: 1n }] }) as unknown as Route
const rules = (limit: string): PaymentRules => ({ ethereum: [{ kind: 'max-fee', limit, unit: 'USD' }], 'bitcoin-onchain': [], lightning: [] })

describe('a fee priced from what a Crypto gave', () => {
  const priced = (now = () => 0) => {
    const prices = createFeePrices(now)
    prices.note('ETH', '3000')
    return prices
  }

  it('is worth its coin in the unit of the payment', () => {
    expect(priced().context(USD).priceFee(ETH_FEE)).toBe(300n)
    expect(priced().context({ symbol: 'USDC', decimals: 6 }).priceFee(ETH_FEE)).toBe(3_000_000n)
    expect(priced().context({ symbol: 'ETH', decimals: 18 }).priceFee(ETH_FEE)).toBe(10n ** 15n)
  })

  it('lets a route under a dollar limit through and breaks one over it, in any unit that can be priced', () => {
    expect(judgeRoute(route(), rules('5'), priced().context(USD)).broken).toEqual([])
    expect(judgeRoute(route(), rules('2'), priced().context(USD)).broken).toEqual(['max-fee'])
    expect(judgeRoute(route(), rules('5'), priced().context({ symbol: 'ETH', decimals: 18 })).broken).toEqual([])
    expect(judgeRoute(route(), rules('2'), priced().context({ symbol: 'ETH', decimals: 18 })).broken).toEqual(['max-fee'])
  })

  it('counts what a rate loses against the prices when that is more than the fee stated, and nothing within what the prices may be off', () => {
    const swap = (input: bigint, over = {}): Route => ({ ...route(), legs: [{ fee: { ...ETH_FEE, amount: 0n }, custody: 'none', from: ETH_FEE.asset, to: { code: 'ETH_0_1', asset: 'USDC' }, input, output: 3_000_000_000n, ...over }] }) as unknown as Route
    const context = priced().context(USD)
    expect(judgeRoute(swap(104n * 10n ** 16n), rules('5'), context).broken).toEqual([])
    expect(judgeRoute(swap(2n * 10n ** 18n), rules('5'), context).broken).toEqual(['max-fee'])
    expect(totalFee(swap(2n * 10n ** 18n), context)).toBe(300_000n)
    expect(totalFee(swap(2n * 10n ** 18n, { to: { code: 'ETH_0_1', asset: 'USDC@sepolia' } }), context)).toBe(0n)
    // With no price for a coin the rate says nothing, and the stated fee stands.
    expect(totalFee(swap(2n * 10n ** 18n, { to: { code: 'ETH_0_1', asset: 'DAI' } }), context)).toBe(0n)
  })

  it('has no price for a coin nothing read, or one read too long ago, and a fee rule then breaks', () => {
    expect(createFeePrices(() => 0).context(USD).priceFee(ETH_FEE)).toBeUndefined()
    let time = 0
    const prices = priced(() => time)
    time = FEE_PRICE_TTL_MS + 1
    expect(prices.context(USD).priceFee(ETH_FEE)).toBeUndefined()
    expect(judgeRoute(route(), rules('5'), prices.context(USD)).broken).toEqual(['max-fee'])
  })

  it('ignores what is no price', () => {
    const prices = createFeePrices(() => 0)
    for (const usd of ['', '-1', '0', 'nan']) prices.note('ETH', usd)
    expect(prices.context(USD).priceFee(ETH_FEE)).toBeUndefined()
  })
})
