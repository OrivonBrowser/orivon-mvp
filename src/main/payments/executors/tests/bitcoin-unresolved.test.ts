// A Bitcoin send that may still mine is never called unsent: it ends as unsent only when a coin it spends is spent by another transaction a block holds,
// and after the three days it says it may still arrive.
import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET } from '../../../../payments/assets.js'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { advanceTransfer, MEMPOOL_GIVE_UP_MS } from '../chain-transfer.js'
import { createCoinsPort, startBitcoin } from '../coins-transfer.js'
import { createPlaceLedger } from '../place-ledger.js'
import { createGraces, isUnresolvedSend, MAY_ARRIVE_FAILURE, REFUSAL_GRACE_MS, SPEND_READ_STEP_MS, SUPERSEDED_CONFIRMATIONS, SUPERSEDED_FAILURE } from '../executor.js'
import type { LegState } from '../executor.js'
import { PortError } from '../ports.js'
import { NOT_REPLACING_REFUSAL, UNRESOLVED_REFUSAL } from '../unresolved-sends.js'
import { ask, BTC_PAYEE, fundedCoin, NOW, rig, spenderOf } from './rig.js'

const AMOUNT = 250_000n

/** A leg signed, whose first send timed out: stamped, still `signed`. */
async function timedOut (): Promise<{ readonly r: ReturnType<typeof rig>, readonly executor: ReturnType<ReturnType<typeof rig>['executor']>, readonly state: LegState }> {
  const r = rig()
  const executor = r.executor()
  const started = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
  r.btc.world.sendError = new PortError('unknown')
  const state = await executor.advance(started, r.signal)
  expect(state).toMatchObject({ phase: 'signed', broadcastAt: NOW })
  return { r, executor, state }
}

describe('a Bitcoin send that was tried and is not shown by the node', () => {
  it('is not ended as unsent when its resend is refused and the node does not know it for two graces, its coin unspent', async () => {
    const { r, executor, state } = await timedOut()
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + 2 * REFUSAL_GRACE_MS
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    r.clock.now = NOW + 3 * REFUSAL_GRACE_MS
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    expect(MEMPOOL_GIVE_UP_MS).toBeGreaterThan(3 * REFUSAL_GRACE_MS)
  })
})

/** The coin a signed Bitcoin leg spends, as `<txid>:<index>`. */
const spentBy = (state: LegState): string[] => (readSpendingTransaction(hexToBytes(state.signedHex))?.inputs ?? []).map((input) => `${input.txid}:${String(input.index)}`)

const COIN = `${fundedCoin(1).txid}:0`
const OTHER = 'aa'.repeat(32)

describe('a Bitcoin send that was tried, when a block holds another transaction that spends its coin', () => {
  it('is ended with words that say it can no longer be mined, when the spender is proved to be the person\'s', async () => {
    const { r, executor, state } = await timedOut()
    r.btc.world.sendError = new PortError('rejected')
    r.btc.world.outspends.set(COIN, { spent: true, txid: spenderOf(r.btc.world, fundedCoin(1)).txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    const ended = await executor.advance(state, r.signal)
    expect(ended).toMatchObject({ phase: 'failed', failure: SUPERSEDED_FAILURE })
    expect(ended.failure).toMatch(/can no longer be mined/)
    expect(ended.ending).toBe('superseded')
    expect(isUnresolvedSend(ended)).toBe(false)
  })

  it.each([
    ['nothing proves the spender: it is not a payment of this wallet and its bytes carry no signature for the coin', () => ({ txid: OTHER }), SUPERSEDED_CONFIRMATIONS],
    ['the spender is signed with another key', (r: ReturnType<typeof rig>) => spenderOf(r.btc.world, fundedCoin(1), { key: Uint8Array.from({ length: 32 }, (_, at) => at + 90) }), SUPERSEDED_CONFIRMATIONS],
    ['the signature of the spender does not verify', (r: ReturnType<typeof rig>) => spenderOf(r.btc.world, fundedCoin(1), { corrupt: true }), SUPERSEDED_CONFIRMATIONS],
    ['the spender is the person\'s and fewer blocks than SUPERSEDED_CONFIRMATIONS hold it', (r: ReturnType<typeof rig>) => spenderOf(r.btc.world, fundedCoin(1)), SUPERSEDED_CONFIRMATIONS - 1]
  ])('waits, and is never ended, when %s', async (_name, make, confirmations) => {
    const { r, executor, state } = await timedOut()
    r.btc.world.sendError = new PortError('rejected')
    r.btc.world.outspends.set(COIN, { spent: true, txid: make(r).txid, confirmations })
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    // It goes on being waited on until the three days are over, and then it says it may still arrive.
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed', ending: 'may-arrive' })
  })

  it.each([
    ['too few blocks lie on it', { spent: true as const, txid: OTHER, confirmations: SUPERSEDED_CONFIRMATIONS - 1 }],
    ['it is only in a mempool', { spent: true as const, txid: OTHER, confirmations: 0 }]
  ])('waits when %s', async (_name, spend) => {
    const { r, executor, state } = await timedOut()
    r.btc.world.sendError = new PortError('rejected')
    r.btc.world.outspends.set(COIN, spend)
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
  })

  it('does not take the answer of a node that does not know the transaction the coin is in for an unspent coin: it waits, and ends once the node knows what spends it', async () => {
    const { r, executor, state } = await timedOut()
    r.btc.world.sendError = new PortError('rejected')
    r.btc.world.outspends.set(COIN, null)
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    expect(r.btc.world.outspendReads).toBe(1)
    // The node learns the transaction the coin is in and what spent it: the read made while it knew nothing settled nothing.
    r.btc.world.outspends.set(COIN, { spent: true, txid: spenderOf(r.btc.world, fundedCoin(1)).txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.clock.now += SPEND_READ_STEP_MS
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed', ending: 'superseded' })
  })

  it('is ended by a coin it spends even when the node knows nothing of another coin it spends', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.btc.world.sendError = new PortError('unknown')
    const tried = await executor.advance(state, r.signal)
    r.btc.world.sendError = new PortError('rejected')
    r.btc.world.outspends.set(COIN, { spent: true, txid: spenderOf(r.btc.world, fundedCoin(1)).txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(tried, r.signal)).ending).toBe('superseded')
  })

  it('waits when the node cannot say what spends the coin, and when it says the coin is spent by this very transaction', async () => {
    const { r, executor, state } = await timedOut()
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    r.btc.world.outspendDown = true
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    r.btc.world.outspendDown = false
    r.clock.now += SPEND_READ_STEP_MS
    r.btc.world.outspends.set(COIN, { spent: true, txid: state.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
  })

  it('does not read what spends the coin inside the grace of the send, and reads it at most once in SPEND_READ_STEP_MS afterwards', async () => {
    const { r, executor, state } = await timedOut()
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + 60_000
    await executor.advance(state, r.signal)
    expect(r.btc.world.outspendReads).toBe(0)
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    await executor.advance(state, r.signal)
    r.clock.now += 60_000
    await executor.advance(state, r.signal)
    expect(r.btc.world.outspendReads).toBe(1)
    r.clock.now += SPEND_READ_STEP_MS
    await executor.advance(state, r.signal)
    expect(r.btc.world.outspendReads).toBe(2)
  })

  it('is ended by an abandon too, and only then', async () => {
    const { r, executor, state } = await timedOut()
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await executor.abandon?.(state, r.signal)).toEqual(state)
    r.clock.now += SPEND_READ_STEP_MS
    r.btc.world.outspends.set(COIN, { spent: true, txid: spenderOf(r.btc.world, fundedCoin(1)).txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    expect(await executor.abandon?.(state, r.signal)).toMatchObject({ phase: 'failed', failure: SUPERSEDED_FAILURE })
  })

  it('forgets the read of what spends its coins once it is shown, so that the record of a send that is over does not stay for the life of the process', async () => {
    const r = rig()
    const graces = createGraces(() => r.clock.now, () => r.clock.now)
    const deps = { now: () => r.clock.now, graces, btc: r.btc.port, sign: { ...r.eth.sign, ...r.btc.sign } }
    const sender = { now: deps.now, graces, places: createPlaceLedger(deps.now), port: createCoinsPort(deps) }
    const signed = await startBitcoin(deps, await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.btc.world.sendError = new PortError('unknown')
    const tried = await advanceTransfer(sender, signed, r.signal)
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await advanceTransfer(sender, tried, r.signal)).phase).toBe('signed')
    expect(graces.spendReads.has(tried.txid)).toBe(true)
    r.btc.world.confirmations.set(tried.txid, 0)
    expect((await advanceTransfer(sender, tried, r.signal)).phase).toBe('confirming')
    expect(graces.spendReads.has(tried.txid)).toBe(false)
  })
})

describe('a Bitcoin send the network did not show for three days', () => {
  it('is given up with words that say it may still arrive and that it is this payment if it does', async () => {
    const { r, executor, state } = await timedOut()
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    const given = await executor.advance(state, r.signal)
    expect(given).toMatchObject({ phase: 'failed', failure: MAY_ARRIVE_FAILURE, ending: 'may-arrive' })
    expect(given.failure).toMatch(/may still arrive, and if it does it is this payment/)
    expect(isUnresolvedSend(given)).toBe(true)
  })
})

describe('a payment begun while an earlier send from the same address is unresolved', () => {
  /** A send of the first coin that timed out, with a second coin the wallet would spend first if nothing held it back. */
  async function held () {
    const { r, executor, state } = await timedOut()
    r.btc.world.coins = [fundedCoin(2), fundedCoin(1)]
    return { r, executor, state }
  }
  const second = async (r: ReturnType<typeof rig>, executor: ReturnType<ReturnType<typeof rig>['executor']>, amount = AMOUNT): Promise<LegState> => await executor.start(await r.confirm(ask(BITCOIN_ASSET, amount), BTC_PAYEE), r.signal)

  it('spends the coin the first one spends, so that at most one of the two can be mined', async () => {
    const { r, executor, state } = await held()
    const again = await second(r, executor, AMOUNT + 50_000n)
    expect(spentBy(again)).toEqual(spentBy(state))
    expect(again.txid).not.toBe(state.txid)
  })

  it('spends whatever the wallet picks once the first one is shown by a node, and once the person lets it go', async () => {
    const { r, executor, state } = await held()
    r.btc.world.confirmations.set(state.txid, 0)
    await executor.advance(state, r.signal)
    expect(spentBy(await second(r, executor))).toEqual([`${fundedCoin(2).txid}:0`])
    r.btc.world.confirmations.delete(state.txid)
    r.btc.world.sendError = new PortError('unknown')
    const again = await executor.advance({ ...state, phase: 'signed' }, r.signal)
    expect(again.phase).toBe('signed')
    expect(spentBy(await second(r, executor))).toEqual(spentBy(state))
    executor.release?.(state, true)
    expect(spentBy(await second(r, executor))).toEqual([`${fundedCoin(2).txid}:0`])
  })

  it('keeps the coin of a send that was tried when the runner lets it go for a reason other than a dismissal, and lets it go when the person dismissed it', async () => {
    const { r, executor, state } = await held()
    executor.release?.(state)
    expect(spentBy(await second(r, executor))).toEqual(spentBy(state))
    executor.release?.(state, true)
    expect(spentBy(await second(r, executor))).toEqual([`${fundedCoin(2).txid}:0`])
  })

  it('is refused, with words that say why, when the coin of the first one cannot pay it', async () => {
    const { r, executor } = await held()
    // A wallet that spends the first coin of the pool alone: it is the coin of the first send that cannot pay, so the payment is built from another and does not replace the first.
    r.btc.world.pick = (coins) => coins.slice(0, 1)
    const error: unknown = await second(r, executor, 1_100_000n).then(() => undefined, (caught: unknown) => caught)
    expect((error as Error).message).toBe(UNRESOLVED_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is refused when what the wallet built does not spend the coin of the first one', async () => {
    const { r, executor } = await held()
    r.btc.world.salts.set(fundedCoin(1).txid, 2)
    const error: unknown = await second(r, executor).then(() => undefined, (caught: unknown) => caught)
    expect((error as Error).message).toBe(NOT_REPLACING_REFUSAL)
    expect(r.btc.world.signs).toBe(1)
  })

  it('is held back too by a send that was given up as one that may still arrive, until the person dismisses it', async () => {
    const { r, executor, state } = await held()
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    const given = await executor.advance(state, r.signal)
    expect(isUnresolvedSend(given)).toBe(true)
    r.btc.world.sendError = null
    expect(spentBy(await second(r, executor))).toEqual(spentBy(state))
    const restarted = r.executor()
    expect(spentBy(await second(r, restarted))).toEqual([`${fundedCoin(2).txid}:0`])
    restarted.adopt(given)
    expect(spentBy(await second(r, restarted))).toEqual(spentBy(state))
    restarted.release?.(given, true)
    expect(spentBy(await second(r, restarted))).toEqual([`${fundedCoin(2).txid}:0`])
  })
})
