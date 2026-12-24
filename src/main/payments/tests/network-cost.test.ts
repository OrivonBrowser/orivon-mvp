import { describe, expect, it } from 'vitest'
import type { CryptoMoney, PricedMove } from '../../wallet/crypto-money.js'
import { createPrices, depositMove } from '../network-cost.js'
import { MAX_UNITS } from '../../../payments/units.js'

type Cost = Awaited<ReturnType<CryptoMoney['cost']>>
const SITE = 'https://shop.eth'
const MOVES: readonly PricedMove[] = [{ kind: 'transfer', asset: 'BTC', amount: '1' }]
const PRICED: Cost = { ok: true, value: { ok: true, fee: 5n, reserve: 7n, most: 9n } }

function rig (answer: () => Cost | Promise<Cost> = () => PRICED) {
  const asked: unknown[] = []
  const prices = createPrices((code, origin) => code === 'NONE_0_1' ? undefined : { cost: async (moves) => { asked.push([code, origin, moves]); return await answer() } }, 30)
  return { asked, prices }
}

describe('what the network charges for moves', () => {
  it('is what the Crypto of the coin answers for the paying site, the fee and what is kept back for it', async () => {
    const r = rig()
    expect(await r.prices(SITE)('BTC_0_1', MOVES)).toEqual({ fee: 5n, reserve: 7n })
    expect(r.asked).toEqual([['BTC_0_1', SITE, MOVES]])
  })

  it.each<[string, () => Cost | Promise<Cost>]>([
    ['does not answer', () => ({ ok: false, reason: 'unavailable' })],
    ['refuses the fee', () => ({ ok: true, value: { ok: false, reason: 'fee-too-high' } })],
    ['fails', async () => { throw new Error('gone') }],
    ['answers after the time a price is waited for', async () => await new Promise(() => {})]
  ])('is not known when the Crypto %s', async (_what, answer) => {
    expect(await rig(answer).prices(SITE)('BTC_0_1', MOVES)).toBeUndefined()
  })

  it.each<[string, bigint, bigint]>([
    ['a fee above the most a payment can carry', MAX_UNITS + 1n, MAX_UNITS + 1n],
    ['a reserve above the most a payment can carry', 5n, MAX_UNITS + 1n],
    ['a reserve below the fee', 7n, 5n]
  ])('is not known when the Crypto answers %s', async (_what, fee, reserve) => {
    expect(await rig(() => ({ ok: true, value: { ok: true, fee, reserve } })).prices(SITE)('BTC_0_1', MOVES)).toBeUndefined()
  })

  it('is known when the reserve is the fee, up to the most a payment can carry', async () => {
    expect(await rig(() => ({ ok: true, value: { ok: true, fee: MAX_UNITS, reserve: MAX_UNITS } })).prices(SITE)('BTC_0_1', MOVES)).toEqual({ fee: MAX_UNITS, reserve: MAX_UNITS })
  })

  it('is not known while no Crypto of the coin is on', async () => {
    expect(await rig().prices(SITE)('NONE_0_1', MOVES)).toBeUndefined()
  })

  it('is asked once for a question put side by side, again once it was answered, and by itself for another site, coin or move', async () => {
    const r = rig()
    await Promise.all([r.prices(SITE)('BTC_0_1', MOVES), r.prices(SITE)('BTC_0_1', [...MOVES])])
    expect(r.asked).toHaveLength(1)
    await r.prices(SITE)('BTC_0_1', MOVES)
    expect(r.asked).toHaveLength(2)
    await Promise.all([r.prices(SITE)('BTC_0_1', MOVES), r.prices('https://other.eth')('BTC_0_1', MOVES), r.prices(SITE)('ETH_0_1', MOVES), r.prices(SITE)('BTC_0_1', [depositMove({ feeRate: 3 })])])
    expect(r.asked).toHaveLength(6)
  })

  it('is still answered to one asker when another that put the same question left', async () => {
    let done: (cost: Cost) => void = () => {}
    const r = rig(async () => await new Promise((resolve) => { done = resolve }))
    const leaving = new AbortController()
    const gone = r.prices(SITE)('BTC_0_1', MOVES, leaving.signal)
    const stays = r.prices(SITE)('BTC_0_1', MOVES)
    leaving.abort()
    await expect(gone).rejects.toThrow()
    done(PRICED)
    expect(await stays).toEqual({ fee: 5n, reserve: 7n })
  })
})

describe('a deposit to price', () => {
  it('names the rate its facilitator asks and a memo of the size it may have, and no address', () => {
    expect(depositMove({})).toEqual({ kind: 'deposit', amount: '1' })
    expect(depositMove({ feeRate: 12, memoBytes: 3 })).toEqual({ kind: 'deposit', amount: '1', feeRate: '12', memo: 'xxx' })
  })
})
