import { describe, expect, it } from 'vitest'
import type { RankedRoute } from '../../../payments/rank.js'
import type { Leg, Route } from '../../../payments/types.js'
import { sameSheet } from '../payment-plan.js'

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

  it('is not when a row a rule did not dim is dimmed now', () => {
    expect(sameSheet(shown, [ranked('a', [leg()], ['never-custodial']), shown[1] as RankedRoute])).toBe(false)
  })

  it('is the same for a time that passes, which the person does not read as a price', () => {
    expect(sameSheet(shown, [{ ...ranked('a'), route: { ...ranked('a').route, expiresAt: 999 } }, shown[1] as RankedRoute])).toBe(true)
  })
})
