import { describe, expect, it } from 'vitest'
import { withLaterLegMargin } from '../../../payments/fees.js'
import { coinsAt } from '../../../packages/wallet/btc/money/tests/held-coins.js'
import type { Facilitator } from '../../../payments/facilitator.js'
import type { Leg, NetworkCost, Route } from '../../../payments/types.js'
import { laterFeeRise } from '../fee-recheck.js'
import { hop } from './ask-payment-rig.js'
import { legOf, NOW } from './payments-fixture.js'

const stop = new AbortController().signal
const ETH = { code: 'ETH_0_1', asset: 'ETH' }
const DAI = { code: 'ETH_0_1', asset: 'DAI' }
const USDC = { code: 'ETH_0_1', asset: 'USDC' }
const GAS = 10n ** 15n
const DURATION = { expected: 60, worst: 600 }

/** The second step of a route, stating the network fee it is told to, or failing while it is told `down`. */
function stating (id: string, network: () => NetworkCost | 'down' | undefined): Facilitator {
  const base = hop(id, 'DAI', 'USDC', DURATION)
  return {
    ...base,
    quote: async (request) => {
      const stated = network()
      if (stated === 'down') throw new Error('no node')
      return (await base.quote(request)).map((quoted) => ({ ...quoted, ...(stated === undefined ? {} : { network: stated }) }))
    }
  }
}

const gas = (amount: bigint): NetworkCost => ({ kind: 'gas', asset: ETH, amount })

/** ETH into DAI, then DAI into the payee's USDC; the second step carries the network fee the plan read. */
function route (planned: NetworkCost | undefined): Route {
  const legs: Leg[] = [
    legOf(false, 'hop-a', { from: ETH, to: DAI, output: 25_000_000n }),
    legOf(false, 'hop-b', { from: DAI, to: USDC, output: 25_000_000n, ...(planned === undefined ? {} : { network: planned }) })
  ]
  return { id: 'x', paymentType: 'ethereum', legs, score: 'not-rated', expiresAt: NOW + 600_000, duration: DURATION } as Route
}

describe('the fee of a later step, asked again at Pay', () => {
  it('finds no rise while the fee is where the plan read it, or at the margin the plan reserved, to the wei', async () => {
    const now = { network: gas(GAS) as NetworkCost | 'down' | undefined }
    const facilitators = [hop('hop-a', 'ETH', 'DAI', DURATION), stating('hop-b', () => now.network)]
    expect(await laterFeeRise(facilitators, route(gas(GAS)), NOW, stop)).toBeUndefined()
    now.network = gas(withLaterLegMargin(GAS))
    expect(await laterFeeRise(facilitators, route(gas(GAS)), NOW, stop)).toBeUndefined()
  })

  it('names the step whose gas fee is a wei past the margin', async () => {
    const facilitators = [hop('hop-a', 'ETH', 'DAI', DURATION), stating('hop-b', () => gas(withLaterLegMargin(GAS) + 1n))]
    expect(await laterFeeRise(facilitators, route(gas(GAS)), NOW, stop)).toBe(1)
  })

  it('says a step changed when its facilitator now names other contracts than the ones it was scored by, in any order', async () => {
    const now = { contracts: ['0xaa', '0xbb'] }
    const base = stating('hop-b', () => gas(GAS))
    const later: Facilitator = { ...base, quote: async (request) => (await base.quote(request)).map((quoted) => ({ ...quoted, contracts: now.contracts })) }
    const planned = route(gas(GAS))
    const shown: Route = { ...planned, legs: planned.legs.map((leg, at) => at === 1 ? { ...leg, contracts: ['0xbb', '0xaa'] } : leg) }
    const facilitators = [hop('hop-a', 'ETH', 'DAI', DURATION), later]
    expect(await laterFeeRise(facilitators, shown, NOW, stop)).toBeUndefined()
    now.contracts = ['0xaa', '0xcc']
    expect(await laterFeeRise(facilitators, shown, NOW, stop)).toBe('changed')
    now.contracts = ['0xaa', '0xbb', '0xcc']
    expect(await laterFeeRise(facilitators, shown, NOW, stop)).toBe('changed')
  })

  it('holds the step to the offer that was planned when the answer lists another one first', async () => {
    const base = stating('hop-b', () => gas(GAS))
    const two: Facilitator = {
      ...base,
      quote: async (request) => {
        const [quoted] = await base.quote(request) as unknown as readonly Record<string, unknown>[]
        return [{ ...quoted, contracts: ['0xother'], network: gas(withLaterLegMargin(GAS) + 1n) }, { ...quoted, contracts: ['0xaa'], network: gas(GAS) }] as never
      }
    }
    const planned = route(gas(GAS))
    const shown: Route = { ...planned, legs: planned.legs.map((leg, at) => at === 1 ? { ...leg, contracts: ['0xaa'] } : leg) }
    expect(await laterFeeRise([hop('hop-a', 'ETH', 'DAI', DURATION), two], shown, NOW, stop)).toBeUndefined()
  })

  it('names the step whose Bitcoin fee is past the margin the plan reserved, and not the one at it', async () => {
    const now = { rate: 15 }
    const facilitators = [hop('hop-a', 'ETH', 'DAI', DURATION), stating('hop-b', () => coinsAt(now.rate))]
    expect(await laterFeeRise(facilitators, route(coinsAt(10)), NOW, stop)).toBeUndefined()
    now.rate = 16
    expect(await laterFeeRise(facilitators, route(coinsAt(10)), NOW, stop)).toBe(1)
  })

  it('does not ask a step that states no network fee, nor the first step, whose fee the person is told at Pay', async () => {
    let asked = 0
    const counting = (id: string): Facilitator => ({ ...hop(id, 'DAI', 'USDC', DURATION), quote: async () => { asked += 1; throw new Error('not asked') } })
    expect(await laterFeeRise([counting('hop-a'), counting('hop-b')], route(undefined), NOW, stop)).toBeUndefined()
    expect(asked).toBe(0)
  })

  it('says the fee could not be read when the facilitator fails, or answers a quote that does not check', async () => {
    expect(await laterFeeRise([hop('hop-a', 'ETH', 'DAI', DURATION), stating('hop-b', () => 'down')], route(gas(GAS)), NOW, stop)).toBe('unread')
    const none: Facilitator = { ...hop('hop-b', 'DAI', 'USDC', DURATION), quote: async () => [] }
    expect(await laterFeeRise([hop('hop-a', 'ETH', 'DAI', DURATION), none], route(gas(GAS)), NOW, stop)).toBe('unread')
  })

  it('leaves a step whose facilitator is no longer there to the executor, which refuses what it cannot carry', async () => {
    expect(await laterFeeRise([hop('hop-a', 'ETH', 'DAI', DURATION)], route(gas(GAS)), NOW, stop)).toBeUndefined()
  })

  it('is not held past the page leaving by a facilitator that never answers and ignores its signal', async () => {
    const never: Facilitator = { ...hop('hop-b', 'DAI', 'USDC', DURATION), quote: () => new Promise(() => {}) }
    const leaving = new AbortController()
    const asked = laterFeeRise([hop('hop-a', 'ETH', 'DAI', DURATION), never], route(gas(GAS)), NOW, leaving.signal)
    leaving.abort()
    expect(await asked).toBe('unread')
  })
})
