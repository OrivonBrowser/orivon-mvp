// The coins of a Bitcoin send that was tried and that no node shows stay protected when they leave the list of coins (a node shows the send, or an address cannot be read),
// a spender ends a send only when it is verified, a send an earlier launch may have made counts as tried, and a payment is built from the coins of the sends it must replace.
import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it, vi } from 'vitest'
import { BITCOIN_ASSET } from '../../../../payments/assets.js'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { MEMPOOL_GIVE_UP_MS } from '../chain-transfer.js'
import type { LegExecutor, LegState } from '../executor.js'
import { isUnresolvedSend, NOT_SENT_FAILURE, REFUSAL_GRACE_MS, SPEND_READ_STEP_MS, SUPERSEDED_CONFIRMATIONS, UnresolvedSendError } from '../executor.js'
import { forPayment } from '../payment-scope.js'
import { PortError } from '../ports.js'
import { ARRIVED_REFUSAL, createUnresolvedSends, NOT_REPLACING_REFUSAL, UNRESOLVED_REFUSAL } from '../unresolved-sends.js'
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

/** A signed leg whose first send timed out and that no node showed for three days: given up as one that may still arrive. */
async function giveUp (r: Rig, executor: LegExecutor, signed: LegState): Promise<LegState> {
  r.btc.world.sendError = new PortError('unknown')
  const tried = await executor.advance(signed, r.signal)
  r.btc.world.sendError = new PortError('rejected')
  r.clock.now = Math.max(r.clock.now, NOW) + MEMPOOL_GIVE_UP_MS + 1
  const state = await executor.advance(tried, r.signal)
  expect(isUnresolvedSend(state)).toBe(true)
  r.btc.world.sendError = null
  return state
}

/** A send of the first coin whose first send timed out and that no node showed for three days: given up as one that may still arrive. */
async function mayArrive (): Promise<{ readonly r: Rig, readonly executor: LegExecutor, readonly state: LegState }> {
  const r = rig()
  const executor = r.executor()
  const state = await giveUp(r, executor, await pay(r, executor))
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

  it('signs nothing from the other coins once the node has said the send spent its own coin, however often it is asked', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2), coinOf(r.btc.world, 7, 3_000_000)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: state.txid, confirmations: 0 })
    for (const amount of [AMOUNT, 60_000n, 2_000_000n]) {
      const error = await refusal(r, executor, amount)
      expect(error).toMatchObject({ message: ARRIVED_REFUSAL, arrived: true })
    }
    expect(r.btc.world.signs).toBe(1)
  })

  it('is refused, with words that offer the dismissal, when nothing can be read about the send', async () => {
    const { r, executor } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.readDown = true
    r.btc.world.outspendDown = true
    const error = await refusal(r, executor)
    expect(error?.message).toBe(UNRESOLVED_REFUSAL)
    expect(error?.arrived).toBe(false)
    expect(UNRESOLVED_REFUSAL).toMatch(/Dismiss/)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is refused when the node does not know the send and the coin is spent by a transaction nothing proves', async () => {
    const { r, executor } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: 'aa'.repeat(32), confirmations: SUPERSEDED_CONFIRMATIONS })
    expect((await refusal(r, executor))?.message).toBe(UNRESOLVED_REFUSAL)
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
    expect((await refusal(r, executor))?.message).toBe(UNRESOLVED_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is refused when the bytes the node serves for the spender are not the transaction asked for, and when they are not served', async () => {
    const { r, executor } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    const spender = spenderOf(r.btc.world, fundedCoin(1))
    const stranger = spenderOf(r.btc.world, fundedCoin(1), { amount: 77_000n })
    r.btc.world.raws.set(spender.txid, stranger.raw)
    r.btc.world.outspends.set(COIN, { spent: true, txid: spender.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect((await refusal(r, executor))?.message).toBe(UNRESOLVED_REFUSAL)
    r.btc.world.raws.delete(spender.txid)
    expect((await refusal(r, executor))?.message).toBe(UNRESOLVED_REFUSAL)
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

  it('is built from the coin of the send and another when that coin covers the amount but not the fee the rate asks, and from the coin of the send alone when it covers both', async () => {
    const { r, executor, state, little } = await small()
    const big = coinOf(r.btc.world, 20, 1_000_000)
    r.btc.world.coins = [big, little]
    r.btc.world.pick = pickAll
    expect(spentBy(await pay(r, executor, BigInt(little.sats))).sort()).toEqual([key(big), key(little)].sort())
    expect(spentBy(await pay(r, executor, BigInt(little.sats) - 5_000n))).toEqual([key(little)])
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
    // The refusal is the kind the runner keeps a record of, with the reason, so the person can see why and dismiss the earlier payment.
    expect(error).toBeInstanceOf(UnresolvedSendError)
    expect(error?.arrived).toBe(false)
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
    const refused = await refusal(r, restarted, 100_000n)
    expect(refused?.message).toBe(NOT_REPLACING_REFUSAL)
    expect(refused).toBeInstanceOf(UnresolvedSendError)
  })
})

describe('a send that was given up and that a node shows afterwards', () => {
  /** A send of the first coin given up as one that may still arrive; a node then shows it and its coin leaves the list, and one read of it reopens the leg. */
  async function reopened () {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.confirmations.set(state.txid, 0)
    const open = await executor.watch?.(state, r.signal) as LegState
    expect(open).toMatchObject({ phase: 'confirming', arrivedLate: true })
    return { r, executor, state, open }
  }

  it('keeps its coins held through its next step, so that a second payment is refused as arrived and nothing is built from other coins', async () => {
    const { r, executor, open } = await reopened()
    expect(await executor.advance(open, r.signal)).toMatchObject({ phase: 'confirming', arrivedLate: true })
    const error = await refusal(r, executor)
    expect(error?.message).toBe(ARRIVED_REFUSAL)
    expect(error?.arrived).toBe(true)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is still held at the next launch, which adopts the reopened leg', async () => {
    const { r, open } = await reopened()
    const restarted = r.executor()
    restarted.adopt(open)
    expect((await refusal(r, restarted))?.message).toBe(ARRIVED_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('lets its coins go once it is done', async () => {
    const { r, executor, open } = await reopened()
    r.btc.world.confirmations.set(open.txid, 1)
    expect(await executor.advance(open, r.signal)).toMatchObject({ phase: 'done', arrivedLate: true })
    expect(spentBy(await pay(r, executor))).toEqual([key(fundedCoin(2))])
  })
})

describe('an earlier transaction of this wallet that a node names as the spender of the coin of a send', () => {
  const COIN_2 = key(fundedCoin(2))

  /** A payment from the second coin that is sent and mined: it spends nothing of the first coin. */
  async function mined (r: Rig, executor: LegExecutor): Promise<LegState> {
    r.btc.world.coins = [fundedCoin(2)]
    const other = await pay(r, executor, 100_000n)
    r.btc.world.confirmations.set(other.txid, 1)
    const done = await executor.advance(other, r.signal)
    expect(done.phase).toBe('done')
    expect(spentBy(done)).toEqual([COIN_2])
    return done
  }

  it('does not end the send, and nothing is built from other coins, when it does not spend that coin', async () => {
    const r = rig()
    const executor = r.executor()
    const other = await mined(r, executor)
    r.btc.world.coins = [fundedCoin(1)]
    const state = await giveUp(r, executor, await pay(r, executor))
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: other.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect((await refusal(r, executor))?.message).toBe(UNRESOLVED_REFUSAL)
    expect(r.btc.world.signs).toBe(2)
    r.clock.now += SPEND_READ_STEP_MS
    expect(await executor.watch?.(state, r.signal)).toEqual(state)
  })

  it('does not end the send when the spender is a payment of this wallet whose own leg is unresolved', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(1), fundedCoin(2)]
    const replacement = await pay(r, executor, AMOUNT + 50_000n)
    expect(spentBy(replacement)).toEqual([COIN])
    const stalled = await giveUp(r, executor, replacement)
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: stalled.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.clock.now += SPEND_READ_STEP_MS
    expect(await executor.watch?.(state, r.signal)).toEqual(state)
    // The spender is held too, and the node says it spent its own coin: it is taken as arrived, and nothing more is signed.
    expect((await refusal(r, executor))?.message).toBe(ARRIVED_REFUSAL)
    expect(r.btc.world.signs).toBe(2)
  })

  it('does not end the send when the spender is a payment of this wallet that was tried and that no node shows', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(1), fundedCoin(2)]
    const replacement = await pay(r, executor, AMOUNT + 50_000n)
    expect(spentBy(replacement)).toEqual([COIN])
    r.btc.world.sendError = new PortError('unknown')
    const tried = await executor.advance(replacement, r.signal)
    expect(tried.phase).toBe('signed')
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: tried.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.clock.now += SPEND_READ_STEP_MS
    // The provider's word that a payment no node has shown was mined ends nothing: the send stays held, and a payment from other coins is refused.
    expect(await executor.watch?.(state, r.signal)).toEqual(state)
    expect((await refusal(r, executor))?.message).toBe(ARRIVED_REFUSAL)
    expect(r.btc.world.signs).toBe(2)
  })

  it('ends only one of two sends of the same coin that each name the other as the spender', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(1), fundedCoin(2)]
    const replacement = await pay(r, executor, AMOUNT + 50_000n)
    expect(spentBy(replacement)).toEqual([COIN])
    r.btc.world.confirmations.set(replacement.txid, 0)
    const shown = await executor.advance(replacement, r.signal)
    expect(shown.phase).toBe('confirming')
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: shown.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.clock.now += SPEND_READ_STEP_MS
    expect(await executor.watch?.(state, r.signal)).toMatchObject({ phase: 'failed', ending: 'superseded' })
    // The node now names the send it just ended as the spender of the same coin, and serves its bytes, which carry the person's signature, while it has dropped the replacement.
    r.btc.world.confirmations.delete(shown.txid)
    r.btc.world.sendError = new PortError('rejected')
    r.btc.world.outspends.set(COIN, { spent: true, txid: state.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.btc.world.raws.set(state.txid, hexToBytes(state.signedHex))
    r.clock.now += REFUSAL_GRACE_MS + SPEND_READ_STEP_MS
    expect((await executor.advance(shown, r.signal)).phase).toBe('confirming')
  })

  it('keeps that refusal at the next launch, which is told of the send that ended and of the replacement it ended for', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(1), fundedCoin(2)]
    const replacement = await pay(r, executor, AMOUNT + 50_000n)
    r.btc.world.confirmations.set(replacement.txid, 0)
    const shown = await executor.advance(replacement, r.signal)
    r.btc.world.coins = [fundedCoin(2)]
    r.btc.world.outspends.set(COIN, { spent: true, txid: shown.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.clock.now += SPEND_READ_STEP_MS
    const ended = await executor.watch?.(state, r.signal) as LegState
    expect(ended).toMatchObject({ phase: 'failed', ending: 'superseded' })
    const restarted = r.executor()
    restarted.adopt(ended)
    restarted.adopt(shown)
    r.btc.world.confirmations.delete(shown.txid)
    r.btc.world.sendError = new PortError('rejected')
    r.btc.world.outspends.set(COIN, { spent: true, txid: state.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.btc.world.raws.set(state.txid, hexToBytes(state.signedHex))
    r.clock.now += REFUSAL_GRACE_MS + SPEND_READ_STEP_MS
    expect((await restarted.advance(shown, r.signal)).phase).toBe('confirming')
  })

  it('does not believe a send the person dismissed in this launch as the spender of the coin of one that is still held', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(1), fundedCoin(2)]
    const replacement = await pay(r, executor, AMOUNT + 50_000n)
    r.btc.world.confirmations.set(replacement.txid, 0)
    const shown = await executor.advance(replacement, r.signal)
    executor.release?.(state, true)
    r.btc.world.confirmations.delete(shown.txid)
    r.btc.world.sendError = new PortError('rejected')
    r.btc.world.outspends.set(COIN, { spent: true, txid: state.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.btc.world.raws.set(state.txid, hexToBytes(state.signedHex))
    r.clock.now += REFUSAL_GRACE_MS + SPEND_READ_STEP_MS
    expect((await executor.advance(shown, r.signal)).phase).toBe('confirming')
  })
})

describe('two sends that hold the same coin', () => {
  it('bind a payment that spends that coin alone, which replaces both', async () => {
    const { r, executor, state } = await mayArrive()
    r.btc.world.coins = [fundedCoin(1), fundedCoin(2)]
    const second = await giveUp(r, executor, await pay(r, executor, AMOUNT + 50_000n))
    expect(spentBy(second)).toEqual(spentBy(state))
    expect(spentBy(await pay(r, executor, AMOUNT + 100_000n))).toEqual([COIN])
  })
})

describe('a first send that the network answered as refused', () => {
  it('holds its coins and is not called unsent, since a service that answers so may still relay the bytes', async () => {
    const r = rig()
    const executor = r.executor()
    const signed = await pay(r, executor)
    r.btc.world.sendError = new PortError('rejected')
    const stamped = await executor.advance(signed, r.signal)
    expect(stamped).toMatchObject({ phase: 'signed', broadcastAt: NOW })
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(stamped, r.signal)).phase).toBe('signed')
    r.btc.world.coins = [fundedCoin(2)]
    expect((await refusal(r, executor))?.message).toBe(UNRESOLVED_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is stamped by its first answer only, so that three days after it the leg is given up as one that may still arrive', async () => {
    const r = rig()
    const executor = r.executor()
    const signed = await pay(r, executor)
    r.btc.world.sendError = new PortError('rejected')
    const stamped = await executor.advance(signed, r.signal)
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS
    expect(await executor.advance(stamped, r.signal)).toEqual(stamped)
    r.clock.now += 1
    expect(await executor.advance(stamped, r.signal)).toMatchObject({ phase: 'failed', ending: 'may-arrive' })
  })
})

describe('a send that stops holding back the coins of a new payment', () => {
  it('is logged once, by a label of this launch, with the reason and without its id or its coin', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await pay(r, executor)
    const lines: string[] = []
    const ledger = createUnresolvedSends((line) => { lines.push(line) })
    ledger.track(state, true)
    ledger.forget(state.txid)
    expect(lines).toEqual([])
    ledger.track(state, true)
    ledger.forget(state.txid, 'a block holds a payment of yours that spends its coin')
    ledger.forget(state.txid, 'a block holds a payment of yours that spends its coin')
    expect(lines).toEqual(['[payments] send #1 no longer holds back the coins of a new payment: a block holds a payment of yours that spends its coin'])
    expect(lines.join('\n')).not.toContain(state.txid)
    expect(lines.join('\n')).not.toContain(COIN)
  })

  it('is logged when a payment of this wallet proves its coin spent, and the log carries no id, coin or amount', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { r, executor, state } = await mayArrive()
      r.btc.world.coins = [fundedCoin(2), fundedCoin(1)]
      const replacement = await pay(r, executor, AMOUNT + 50_000n)
      r.btc.world.confirmations.set(replacement.txid, SUPERSEDED_CONFIRMATIONS)
      await executor.advance(replacement, r.signal)
      r.btc.world.coins = [fundedCoin(2)]
      r.btc.world.outspends.set(COIN, { spent: true, txid: replacement.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
      await pay(r, executor)
      const lines = warn.mock.calls.map((call) => String(call[0]))
      expect(lines.filter((line) => /send #\d+ no longer holds back/.test(line))).toHaveLength(1)
      for (const line of lines) {
        for (const secret of [state.txid, replacement.txid, COIN, BTC_ADDRESS, BTC_PAYEE, String(AMOUNT)]) expect(line).not.toContain(secret)
      }
    } finally {
      warn.mockRestore()
    }
  })

  it('names the payment the send belongs to, also when the step of another payment lets it go', async () => {
    const r = rig()
    const state = await pay(r, r.executor())
    const lines: string[] = []
    const ledger = createUnresolvedSends((line) => { lines.push(line) })
    const inPayment = (id: string, run: () => void): void => { forPayment({ id: 'stub', start: async () => await Promise.reject(new Error('unused')), advance: async (each) => each, adopt: run }, id).adopt(state) }
    inPayment('a1a1a1a1a1a1a1a1', () => { ledger.track(state, true) })
    inPayment('b2b2b2b2b2b2b2b2', () => { ledger.forget(state.txid, 'a block holds a payment of yours that spends its coin') })
    expect(lines).toEqual(['[payments] payment a1a1a1a1a1a1a1a1: send #1 no longer holds back the coins of a new payment: a block holds a payment of yours that spends its coin'])
  })

  it('keeps the payment that first noted a send as its owner, whichever payment\'s step notes it again', async () => {
    const r = rig()
    const state = await pay(r, r.executor())
    const lines: string[] = []
    const ledger = createUnresolvedSends((line) => { lines.push(line) })
    const inPayment = (id: string, run: () => void): void => { forPayment({ id: 'stub', start: async () => await Promise.reject(new Error('unused')), advance: async (each) => each, adopt: run }, id).adopt(state) }
    inPayment('a1a1a1a1a1a1a1a1', () => { ledger.track(state, true) })
    inPayment('b2b2b2b2b2b2b2b2', () => { ledger.track(state, true); ledger.track({ ...state, phase: 'done' }, true) })
    expect(lines).toEqual(['[payments] payment a1a1a1a1a1a1a1a1: send #1 no longer holds back the coins of a new payment: it is done'])
  })

  it.each([
    ['done', { phase: 'done' as const }, 'it is done'],
    ['ended', { phase: 'failed' as const, ending: 'superseded' as const }, 'it ended as superseded'],
    ['shown by a node', { phase: 'confirming' as const }, 'a node shows it']
  ])('is logged when a held send is %s, and a send that was never held says nothing', async (_name, change, why) => {
    const r = rig()
    const state = await pay(r, r.executor())
    const lines: string[] = []
    const ledger = createUnresolvedSends((line) => { lines.push(line) })
    ledger.track({ ...state, ...change }, true)
    expect(lines).toEqual([])
    ledger.track(state, true)
    ledger.track({ ...state, ...change }, true)
    ledger.track({ ...state, ...change }, true)
    expect(lines).toEqual([`[payments] send #1 no longer holds back the coins of a new payment: ${why}`])
  })

  it('is logged when a send that is only tried is ended because a payment that a node shows spends its coin', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const r = rig()
      const executor = forPayment(r.executor(), 'a1b2c3d4e5f60718')
      r.btc.world.coins = [fundedCoin(1), fundedCoin(2)]
      const first = await pay(r, executor)
      r.btc.world.sendError = new PortError('unknown')
      const tried = await executor.advance(first, r.signal)
      r.btc.world.sendError = null
      const replacement = await pay(r, executor, AMOUNT + 50_000n)
      expect(spentBy(replacement)).toEqual([COIN])
      r.btc.world.confirmations.set(replacement.txid, 0)
      expect((await executor.advance(replacement, r.signal)).phase).toBe('confirming')
      r.btc.world.sendError = new PortError('rejected')
      r.btc.world.outspends.set(COIN, { spent: true, txid: replacement.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
      r.clock.now += REFUSAL_GRACE_MS + SPEND_READ_STEP_MS
      expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'failed', ending: 'superseded' })
      const lines = warn.mock.calls.map((call) => String(call[0])).filter((line) => /no longer holds back/.test(line))
      expect(lines).toEqual(['[payments] payment a1b2c3d4e5f60718: send #1 no longer holds back the coins of a new payment: it ended as superseded'])
    } finally {
      warn.mockRestore()
    }
  })
})
