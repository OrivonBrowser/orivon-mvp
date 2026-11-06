// The coins of a Bitcoin send that was tried and that no node shows stay protected when they leave the list of coins (a node shows the send, or an address cannot be read),
// a spender ends a send only when it is verified, a send an earlier launch may have made counts as tried, and a payment is built from the coins of the sends it must replace.
import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET } from '../../../../payments/assets.js'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { MEMPOOL_GIVE_UP_MS } from '../bitcoin-transfer.js'
import type { LegExecutor, LegState } from '../executor.js'
import { isUnresolvedSend, NOT_SENT_FAILURE, REFUSAL_GRACE_MS, SUPERSEDED_CONFIRMATIONS } from '../executor.js'
import { PortError } from '../ports.js'
import { ARRIVED_REFUSAL, NOT_REPLACING_REFUSAL, UNREADABLE_REFUSAL, UNRESOLVED_REFUSAL } from '../unresolved-sends.js'
import { ask, BTC_ADDRESS, BTC_PAYEE, coinOf, fundedCoin, NOW, pickAll, pickLargestFirst, rig, spenderOf } from './rig.js'

const AMOUNT = 250_000n

type Rig = ReturnType<typeof rig>

const spentBy = (state: LegState): string[] => (readSpendingTransaction(hexToBytes(state.signedHex))?.inputs ?? []).map((input) => `${input.txid}:${String(input.index)}`)
const key = (coin: { readonly txid: string, readonly index: number }): string => `${coin.txid}:${String(coin.index)}`

async function pay (r: Rig, executor: LegExecutor, amount = AMOUNT): Promise<LegState> {
  return await executor.start(await r.confirm(ask(BITCOIN_ASSET, amount), BTC_PAYEE), r.signal)
}

/** What a payment begun now throws, or undefined when it was made. */
async function refusal (r: Rig, executor: LegExecutor, amount = AMOUNT): Promise<{ readonly message: string, readonly arrived?: boolean } | undefined> {
  return await pay(r, executor, amount).then((): undefined => undefined, (error: unknown) => error as { message: string, arrived?: boolean })
}

/** A send of the first coin whose first send timed out and that no node showed for three days: given up as one that may still arrive. */
async function mayArrive (): Promise<{ readonly r: Rig, readonly executor: LegExecutor, readonly state: LegState }> {
  const r = rig()
  const executor = r.executor()
  const signed = await pay(r, executor)
  r.btc.world.sendError = new PortError('unknown')
  const tried = await executor.advance(signed, r.signal)
  r.btc.world.sendError = new PortError('rejected')
  r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
  const state = await executor.advance(tried, r.signal)
  expect(isUnresolvedSend(state)).toBe(true)
  r.btc.world.sendError = null
  return { r, executor, state }
}

const COIN = key(fundedCoin(1))

describe('a payment begun when the coin of a send that may still arrive is not in the list of coins', () => {
  it('is refused, and nothing is built from other coins, when a node shows the send', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.confirmations.set(state.txid, 0)
    const error = await refusal(r, executor)
    expect(error?.message).toBe(ARRIVED_REFUSAL)
    expect(error?.arrived).toBe(true)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is refused when the coin is spent by the very send and the node has not listed the send yet', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: state.txid, confirmations: 0 })
    const error = await refusal(r, executor)
    expect(error?.message).toBe(ARRIVED_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is refused, with words that offer the dismissal, when nothing can be read about the send', async () => {
    const { r, executor } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.readDown = true
    r.btc.world.outspendDown = true
    const error = await refusal(r, executor)
    expect(error?.message).toBe(UNREADABLE_REFUSAL)
    expect(error?.arrived).toBe(false)
    expect(UNREADABLE_REFUSAL).toMatch(/Dismiss/)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is refused when the node does not know the send and the coin is spent by a transaction nothing proves', async () => {
    const { r, executor } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: 'aa'.repeat(32), confirmations: SUPERSEDED_CONFIRMATIONS })
    expect((await refusal(r, executor))?.message).toBe(UNREADABLE_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is made from the other coins once a block holds a transaction that is signed for the coin, and the send is let go', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    const spender = spenderOf(r.btc.world, fundedCoin(1))
    r.btc.world.outspends.set(COIN, { spent: true, txid: spender.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(spentBy(await pay(r, executor))).toEqual([key(fundedCoin(2))])
    r.btc.world.coins = [fundedCoin(2), fundedCoin(1)]
    expect(spentBy(await pay(r, executor))).toEqual([key(fundedCoin(2))])
    expect(state.txid).not.toBe(spender.txid)
  })

  it.each([
    ['is signed with another key', (r: Rig) => spenderOf(r.btc.world, fundedCoin(1), { key: Uint8Array.from({ length: 32 }, (_, at) => at + 90) })],
    ['carries a signature that does not verify', (r: Rig) => spenderOf(r.btc.world, fundedCoin(1), { corrupt: true })]
  ])('is refused when the transaction that spends the coin %s', async (_name, make) => {
    const { r, executor } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    const spender = make(r)
    r.btc.world.outspends.set(COIN, { spent: true, txid: spender.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect((await refusal(r, executor))?.message).toBe(UNREADABLE_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is refused when the bytes the node serves for the spender are not the transaction asked for, and when they are not served', async () => {
    const { r, executor } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    const spender = spenderOf(r.btc.world, fundedCoin(1))
    const stranger = spenderOf(r.btc.world, fundedCoin(1), { amount: 77_000n })
    r.btc.world.raws.set(spender.txid, stranger.raw)
    r.btc.world.outspends.set(COIN, { spent: true, txid: spender.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect((await refusal(r, executor))?.message).toBe(UNREADABLE_REFUSAL)
    r.btc.world.raws.delete(spender.txid)
    expect((await refusal(r, executor))?.message).toBe(UNREADABLE_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is made from the other coins when the spender is one of the payments this wallet made, whatever the node serves', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2), fundedCoin(1)]
    // A second payment replaces the first: it spends the same coin, and is sent and mined by the executor that made it.
    const replacement = await pay(r, executor, AMOUNT + 50_000n)
    expect(spentBy(replacement)).toEqual([COIN])
    r.btc.world.confirmations.set(replacement.txid, SUPERSEDED_CONFIRMATIONS)
    expect((await executor.advance(replacement, r.signal)).phase).toBe('done')
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: replacement.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(r.btc.world.raws.has(replacement.txid)).toBe(false)
    expect(spentBy(await pay(r, executor))).toEqual([key(fundedCoin(2))])
    expect(state.txid).not.toBe(replacement.txid)
  })

  it('is not held back by a send from another address', async () => {
    const { r, state } = await mayArrive()
    const restarted = r.executor()
    restarted.adopt({ ...state, from: `${BTC_ADDRESS.slice(0, -4)}aaaa` })
    r.btc.world.coins = [fundedCoin(2)]
    expect(spentBy(await pay(r, restarted))).toEqual([key(fundedCoin(2))])
  })
})

describe('a send that was about to be tried when the browser stopped', () => {
  /** A signed leg whose intent to send was kept on disk before an earlier launch quit, with no stamp of a send. */
  async function intended (): Promise<{ readonly r: Rig, readonly state: LegState }> {
    const r = rig()
    const signed = await pay(r, r.executor())
    r.clock.now = NOW + 10 * REFUSAL_GRACE_MS
    return { r, state: { ...signed, intentAt: NOW - 1_000 } }
  }

  it('holds its coin at the next launch, so that a payment is built against it', async () => {
    const { r, state } = await intended()
    r.btc.world.coins = [fundedCoin(2), fundedCoin(1)]
    const restarted = r.executor()
    restarted.adopt(state)
    expect(spentBy(await pay(r, restarted))).toEqual(spentBy(state))
  })

  it('is not called never sent when the node refuses it and does not know it', async () => {
    const { r, state } = await intended()
    r.btc.world.sendError = new PortError('rejected')
    const restarted = r.executor()
    r.clock.now += 10 * REFUSAL_GRACE_MS
    expect((await restarted.advance(state, r.signal)).phase).toBe('signed')
    expect(await restarted.abandon?.(state, r.signal)).toEqual(state)
  })

  it('is called never sent when no intent and no send was ever recorded for it', async () => {
    const { r, state } = await intended()
    const { intentAt: _none, ...plain } = state
    r.btc.world.sendError = new PortError('rejected')
    const restarted = r.executor()
    r.clock.now += 10 * REFUSAL_GRACE_MS
    expect(await restarted.abandon?.(plain, r.signal)).toMatchObject({ phase: 'failed', failure: NOT_SENT_FAILURE })
  })
})

describe('a payment built while sends are unresolved', () => {
  /** A send of a small coin that may still arrive, the wallet then holding a large coin and another small one. */
  async function small () {
    const r = rig()
    const executor = r.executor()
    const little = coinOf(r.btc.world, 11, 100_000)
    r.btc.world.coins = [little]
    const signed = await pay(r, executor, 50_000n)
    r.btc.world.sendError = new PortError('unknown')
    const tried = await executor.advance(signed, r.signal)
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    const state = await executor.advance(tried, r.signal)
    expect(isUnresolvedSend(state)).toBe(true)
    r.btc.world.sendError = null
    return { r, executor, state, little }
  }

  it('may spend the coin of the send and another coin, when the coin of the send alone cannot pay it', async () => {
    const { r, executor, state, little } = await small()
    const big = coinOf(r.btc.world, 20, 1_000_000)
    r.btc.world.coins = [big, little]
    r.btc.world.pick = pickAll
    const again = await pay(r, executor, 300_000n)
    expect(spentBy(again).sort()).toEqual([key(big), key(little)].sort())
    expect(spentBy(state)).toEqual([key(little)])
  })

  it('is built again without the coins the wallet picked besides the coin of the send, when it picked without it', async () => {
    const { r, executor, little } = await small()
    const big = coinOf(r.btc.world, 20, 1_000_000)
    const bigger = coinOf(r.btc.world, 30, 900_000)
    r.btc.world.coins = [big, bigger, little]
    r.btc.world.pick = pickLargestFirst(r.btc.world)
    // The wallet would pay 300 000 from the largest coin alone; the coin of the send stays out of it, so the payment is refused with the reason.
    const error = await refusal(r, executor, 300_000n)
    expect([NOT_REPLACING_REFUSAL, UNRESOLVED_REFUSAL]).toContain(error?.message)
    expect(r.btc.world.signs).toBe(1)
    // A payment the coin of the send can pay itself is built from it.
    expect(spentBy(await pay(r, executor, 60_000n))).toEqual([key(little)])
  })

  it('does not refuse a payment that spends a coin of each of two sends', async () => {
    const r = rig()
    const one = coinOf(r.btc.world, 41, 400_000)
    const two = coinOf(r.btc.world, 42, 400_000)
    // Each send was made by an earlier launch of its own, and both are adopted at this one.
    const restarted = r.executor()
    for (const coin of [one, two]) {
      const earlier = r.executor()
      r.btc.world.coins = [coin]
      const signed = await pay(r, earlier, 100_000n)
      r.btc.world.sendError = new PortError('unknown')
      restarted.adopt(await earlier.advance(signed, r.signal))
      r.btc.world.sendError = null
    }
    r.btc.world.coins = [one, two]
    r.btc.world.pick = pickAll
    expect(spentBy(await pay(r, restarted, 600_000n)).sort()).toEqual([key(one), key(two)].sort())
    // A wallet that funds the payment from one of them leaves the other free to be mined beside it.
    r.btc.world.pick = (coins) => coins.slice(0, 1)
    expect((await refusal(r, restarted, 100_000n))?.message).toBe(NOT_REPLACING_REFUSAL)
  })
})
