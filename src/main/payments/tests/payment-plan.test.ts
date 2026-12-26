import { describe, expect, it } from 'vitest'
import type { Facilitator } from '../../../payments/facilitator.js'
import type { RankedRoute } from '../../../payments/rank.js'
import { NO_RULES } from '../../../payments/rules.js'
import { hold, NOW, pair, quoted, quoter } from '../../../payments/tests/fixtures.js'
import type { Leg, Route } from '../../../payments/types.js'
import { planRoutes, sameSheet } from '../payment-plan.js'
import type { PlanServices } from '../payment-plan.js'

const ETH = { code: 'ETH_0_1', asset: 'ETH' }
const USDC = { code: 'ETH_0_1', asset: 'USDC' }

function leg (over: Partial<Leg> = {}): Leg {
  return {
    from: ETH, to: USDC, mechanism: 'swap', input: 1_000n, output: 25_000_000n, fee: { asset: ETH, amount: 10n }, expiresAt: 1, duration: { expected: 60, worst: 600 }, custody: 'none',
    ifItFails: 'x', facilitator: 'dex-a', provider: 'https://dex-a.example', score: 4, inputs: { custody: 'none', timelockBlocks: null, whoCanStop: ['you'] }, target: '0xvault', ...over
  }
}
const ranked = (id: string, legs: Leg[] = [leg()], broken: RankedRoute['verdict']['broken'] = []): RankedRoute => ({ route: { id, paymentType: 'ethereum', legs, score: 4, expiresAt: 1, duration: { expected: 60, worst: 600 } } as Route, verdict: { broken, waived: [] } } as RankedRoute)

describe('whether a quote taken at Pay is the sheet the person pressed Pay on', () => {
  const shown = [ranked('a'), ranked('b', [leg({ facilitator: 'dex-b' })])]

  it('is the same when the routes, their order and every amount, fee and contract agree', () => {
    expect(sameSheet(shown, [ranked('a'), ranked('b', [leg({ facilitator: 'dex-b' })])])).toBe(true)
  })

  it('is not when a route came or went, or the order changed', () => {
    expect(sameSheet(shown, [ranked('a')])).toBe(false)
    expect(sameSheet(shown, [...shown, ranked('c')])).toBe(false)
    expect(sameSheet(shown, [shown[1] as RankedRoute, shown[0] as RankedRoute])).toBe(false)
  })

  it('is not when a fee, an amount, a contract or the provider of a step changed', () => {
    for (const change of [{ fee: { asset: ETH, amount: 11n } }, { input: 1_001n }, { output: 25_000_001n }, { target: '0xother' }, { facilitator: 'dex-c' }, { fee: { asset: USDC, amount: 10n } }] as Array<Partial<Leg>>) {
      expect(sameSheet(shown, [ranked('a', [leg(change)]), shown[1] as RankedRoute]), JSON.stringify(change, (_k, v: unknown) => typeof v === 'bigint' ? String(v) : v)).toBe(false)
    }
  })

  it('is not when the terms of a step changed or its score fell', () => {
    for (const change of [{ custody: 'custodial' }, { mechanism: 'transfer' }, { ifItFails: 'y' }, { inputs: { custody: 'none', timelockBlocks: 144, whoCanStop: ['you'] } }, { inputs: { custody: 'none', timelockBlocks: null, whoCanStop: ['provider'] } }, { score: 3 }] as Array<Partial<Leg>>) {
      expect(sameSheet(shown, [ranked('a', [leg(change)]), shown[1] as RankedRoute]), JSON.stringify(change)).toBe(false)
    }
  })

  it('is the same when a score rose, or could not be read again', () => {
    for (const change of [{ score: 'not-rated' }, { score: 5 }] as Array<Partial<Leg>>) {
      expect(sameSheet(shown, [ranked('a', [leg(change)]), shown[1] as RankedRoute])).toBe(true)
    }
  })

  it('is not when a row a rule did not dim is dimmed now', () => {
    expect(sameSheet(shown, [ranked('a', [leg()], ['never-custodial']), shown[1] as RankedRoute])).toBe(false)
  })

  it('is the same for a time that passes, which the person does not read as a price', () => {
    expect(sameSheet(shown, [{ ...ranked('a'), route: { ...ranked('a').route, expiresAt: 999 } }, shown[1] as RankedRoute])).toBe(true)
  })
})

describe('the network the code of a payee is read on', () => {
  const SEPOLIA = { code: 'ETH_0_1', asset: 'ETH@sepolia' }
  const MAIN_PAYEE = '0x1111111111111111111111111111111111111111'
  const TEST_PAYEE = '0x2222222222222222222222222222222222222222'

  it('is the network of the asset the payee is paid in, so a payee on a test network is read on that network and a payee on mainnet on mainnet', async () => {
    const reads: Array<{ address: string, network: string }> = []
    const transfers = quoter('pay', [pair(ETH, ETH), pair(SEPOLIA, SEPOLIA)], (request) => [quoted(request, { mechanism: 'transfer', input: request.amount, network: { kind: 'gas', asset: request.from, amount: 1_000n, byPayee: true } })], ['transfer'])
    const services: PlanServices = {
      facilitators: () => [transfers as unknown as Facilitator],
      supportedAssets: () => [{ asset: ETH, decimals: 18 }, { asset: SEPOLIA, decimals: 18 }],
      holdings: async () => [hold(ETH, 10n ** 18n), hold(SEPOLIA, 10n ** 18n)],
      rules: () => ({ rules: () => NO_RULES, ruleContext: (unit) => ({ unit, priceFee: () => 0n }) }),
      scores: { rate: async (routes) => routes },
      now: () => NOW,
      codeAt: async (_origin, address, network) => { reads.push({ address, network }); return false }
    }
    const ask = { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH, amount: '0.001' }, { asset: SEPOLIA, amount: '0.001' }] }
    const planned = await planRoutes(services, 'https://shop.eth', ask, new AbortController().signal, (asset) => asset.asset === 'ETH' ? MAIN_PAYEE : TEST_PAYEE)
    expect(planned.routes.map((route) => route.legs[0]?.from.asset).sort()).toEqual(['ETH', 'ETH@sepolia'])
    expect(reads.sort((a, b) => a.address.localeCompare(b.address))).toEqual([{ address: MAIN_PAYEE, network: 'mainnet' }, { address: TEST_PAYEE, network: 'sepolia' }])
  })
})

describe('an invoice that lapses', () => {
  const BTC = { code: 'BTC_0_1', asset: 'BTC' }
  const LN = { code: 'LN_0_1', asset: 'BTC' }
  const plan = async (until: number | undefined, expected: number): Promise<{ routes: number, unpriced: readonly string[] }> => {
    const swap = quoter('swap', [pair(BTC, LN)], (request) => [quoted(request, { mechanism: 'lightning', input: request.amount, duration: { expected, worst: 90_000 } })], ['lightning'])
    const services: PlanServices = {
      facilitators: () => [swap as unknown as Facilitator],
      supportedAssets: () => [{ asset: BTC, decimals: 8 }, { asset: LN, decimals: 8 }],
      holdings: async () => [hold(BTC, 10n ** 8n)],
      rules: () => ({ rules: () => NO_RULES, ruleContext: (unit) => ({ unit, priceFee: () => 0n }) }),
      scores: { rate: async (routes) => routes },
      now: () => NOW,
      codeAt: async () => false
    }
    const ask = { unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: LN, amount: '0.0001', ...(until === undefined ? {} : { until }) }] }
    const planned = await planRoutes(services, 'https://shop.eth', ask, new AbortController().signal)
    return { routes: planned.routes.length, unpriced: planned.unpriced }
  }

  it('leaves out the way that takes as long as the invoice lasts, and says why', async () => {
    expect(await plan(NOW + 1_800_000, 1800)).toEqual({ routes: 0, unpriced: ['invoice-lapses'] })
  })

  it('keeps a way that finishes in time, and every way when the ask carries no expiry', async () => {
    expect(await plan(NOW + 1_801_000, 1800)).toEqual({ routes: 1, unpriced: [] })
    expect(await plan(undefined, 1800)).toEqual({ routes: 1, unpriced: [] })
  })
})
