// A lockup given up after three days is watched, with no limit on the time: the chain is read for it at every start and on a slow interval, and a refund opens only
// when a block holds the lockup, unspent, at the refund height.
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { isWatchedLockup, LOCKUP_REFUNDED_FAILURE, LOCKUP_SPENT_ELSEWHERE_FAILURE, SPEND_READ_STEP_MS, SUPERSEDED_FAILURE, SWAP_SETTLED_FAILURE, WATCH_ENDED_FAILURE, WATCHED_LOCKUP_FAILURE } from '../executor.js'
import type { LegState } from '../executor.js'
import { forPayment } from '../payment-scope.js'
import { FRESH_OK, FRESH_PATH, FUNDING_COIN, PAYER, PREIMAGE, rig, spenderOf, TIMEOUT } from './boltz-rig.js'
import { claim, givenUp, lockupVout, mine } from './boltz-steps.js'

describe('the watch of a lockup that was given up', () => {
  it('is given up with words that say the swap is watched, and a leg that holds them is a watched lockup', async () => {
    const { gone } = await givenUp()
    expect(gone.failure).toBe(WATCHED_LOCKUP_FAILURE)
    expect(gone.ending).toBe('watched-lockup')
    expect(isWatchedLockup(gone)).toBe(true)
    // What makes a leg a watched lockup is the code it ended with, not the words it shows.
    const { ending: _code, ...uncoded } = gone
    expect(isWatchedLockup(uncoded)).toBe(false)
    expect(isWatchedLockup({ ...gone, ending: 'may-arrive' })).toBe(false)
  })

  it('leaves the leg as it is, saying why in the log, while the chain is below the refund height', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    r.w.tip = TIMEOUT - 1
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    expect(r.w.logs.at(-1)).toBe('[payments] watch of swap #1: the refund height has not been reached')
    // The report carries the log: no swap id, swap address or transaction id is in it.
    expect(r.w.logs.join('\n')).not.toContain(r.w.record.id)
    expect(r.w.logs.join('\n')).not.toContain(r.w.record.address)
    expect(r.w.logs.join('\n')).not.toContain(state.txid)
  })

  it('names a swap by one label in every line of its watch, and names the payment when the step is one of a payment', async () => {
    const { r, state, gone, executor } = await givenUp()
    const paying = forPayment(executor, 'a1b2c3d4e5f60718')
    mine(r, state)
    r.w.tip = TIMEOUT - 1
    await paying.watch?.(gone, r.signal)
    r.w.kept = undefined
    await paying.watch?.(gone, r.signal)
    expect(r.w.logs).toEqual([
      '[payments] payment a1b2c3d4e5f60718: watch of swap #1: the refund height has not been reached',
      '[payments] payment a1b2c3d4e5f60718: watch of swap #1: the swap is not kept or its record does not match the lockup, so the watch ends'
    ])
  })

  it('says the same thing in the log once, however many times the chain is read and finds the same', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    r.w.tip = TIMEOUT - 1
    for (let read = 0; read < 5; read += 1) await executor.watch?.(gone, r.signal)
    expect(r.w.logs.filter((line) => line.includes('the refund height has not been reached'))).toHaveLength(1)
    r.w.tip = undefined
    await executor.watch?.(gone, r.signal)
    r.w.tip = TIMEOUT - 1
    await executor.watch?.(gone, r.signal)
    expect(r.w.logs.filter((line) => line.includes('the refund height has not been reached'))).toHaveLength(2)
  })

  it('opens the refund, asking for no signature, when a block holds the lockup unspent at the refund height', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    const opened = await executor.watch?.(gone, r.signal)
    expect(opened).toMatchObject({ phase: 'refund-pending', refundAfterBlock: TIMEOUT })
    expect(opened?.failure).toBeUndefined()
    expect(r.w.refundSigns).toBe(0)
    expect(r.w.settled).toEqual([])
    expect(r.w.logs.at(-1)).toMatch(/a block holds the lockup and it is unspent: its refund is due/)
  })

  it('opens the refund when only the swap address lists the lockup with a height and the node counts nothing for it', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    r.w.confirmations.set(state.txid, 0)
    expect((await executor.watch?.(gone, r.signal))?.phase).toBe('refund-pending')
  })

  it.each([
    ['the node counts no confirmation and the swap address lists it with no height', (r: ReturnType<typeof rig>, state: LegState) => { mine(r, state); r.w.confirmations.set(state.txid, 0); r.w.unmined = [state.txid] }],
    ['the swap address does not list it as unspent', (r: ReturnType<typeof rig>) => { r.w.utxos = [] }],
    ['the coins at the swap address cannot be read', (r: ReturnType<typeof rig>) => { r.w.tip = undefined }]
  ])('leaves the leg as it is when %s', async (_name, arrange) => {
    const { r, state, gone, executor } = await givenUp()
    arrange(r, state)
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    expect(r.w.settled).toEqual([])
  })

  it('ends the leg paid, with the preimage and no signature, when the service claimed the lockup, and lets the swap go', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    claim(r, state)
    const ended = await executor.watch?.(gone, r.signal)
    expect(ended).toMatchObject({ phase: 'done', preimage: bytesToHex(PREIMAGE), delivered: String(r.w.record.invoiceSats) })
    expect(ended?.failure).toBeUndefined()
    expect(r.w.refundSigns).toBe(0)
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('ends the watch, with words that say the coins were taken some other way, when a spend shows a preimage that is not the invoice\'s', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    claim(r, state, new Uint8Array(32).fill(3))
    const ended = await executor.watch?.(gone, r.signal)
    expect(ended).toMatchObject({ phase: 'failed', failure: LOCKUP_SPENT_ELSEWHERE_FAILURE, ending: 'lockup-spent-elsewhere' })
    expect(isWatchedLockup(ended as LegState)).toBe(false)
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('ends the watch when a block holds a refund of this wallet\'s, and not before one does', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    const pending = { ...gone, phase: 'refund-pending', refundAfterBlock: TIMEOUT } as LegState
    delete (pending as { failure?: string }).failure
    r.w.refundConfirmations = 0
    await executor.refund?.(pending, PAYER, r.signal)
    const signed = r.w.signedRefund ?? new Uint8Array()
    const id = readSpendingTransaction(signed)?.txid ?? ''
    r.w.history = [state.txid, id]
    r.w.raws.set(id, signed)
    r.w.utxos = []
    r.w.confirmations.set(id, 0)
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    expect(r.w.settled).toEqual([])
    r.w.confirmations.set(id, 1)
    expect(await executor.watch?.(gone, r.signal)).toMatchObject({ phase: 'failed', failure: LOCKUP_REFUNDED_FAILURE, ending: 'lockup-refunded' })
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('says, for a lockup spent some other way, what happened and what the person can do', () => {
    expect(LOCKUP_SPENT_ELSEWHERE_FAILURE).toMatch(/neither the invoice's preimage nor this wallet's refund/)
    expect(LOCKUP_SPENT_ELSEWHERE_FAILURE).toMatch(/look in your wallet's activity/)
    expect(LOCKUP_SPENT_ELSEWHERE_FAILURE).toMatch(/ask the swap service/)
    expect(LOCKUP_SPENT_ELSEWHERE_FAILURE.length).toBeLessThanOrEqual(300)
  })

  it('does nothing for a leg that is not a watched lockup', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    expect(await executor.watch?.({ ...state }, r.signal)).toEqual(state)
    const { ending: _code, ...lapsed } = { ...gone, failure: 'the swap lapsed before the coins were locked' }
    expect(await executor.watch?.(lapsed, r.signal)).toEqual(lapsed)
    expect(lockupVout(r, state)).toBeGreaterThanOrEqual(0)
  })

  it.each([
    ['a record that is gone', (r: ReturnType<typeof rig>) => { r.w.kept = undefined }, WATCH_ENDED_FAILURE, 'watch-ended', /dismiss this payment/],
    ['a swap that is settled', (r: ReturnType<typeof rig>) => { r.w.kept = { ...r.w.record, settledAt: r.w.now } }, SWAP_SETTLED_FAILURE, 'swap-settled', /settled in Orivon's records/]
  ])('ends the watch, with words of its own that say what happened and what the person can do, for %s', async (_name, arrange, failure, ending, words) => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    arrange(r)
    const ended = await executor.watch?.(gone, r.signal)
    expect(ended).toMatchObject({ phase: 'failed', failure, ending })
    expect(failure).toMatch(words)
    expect(failure).not.toBe(ending === 'watch-ended' ? SWAP_SETTLED_FAILURE : WATCH_ENDED_FAILURE)
    expect(isWatchedLockup(ended as LegState)).toBe(false)
    expect(r.w.logs.join('\n')).not.toMatch(/keeps watching/)
  })

  it('ends the watch, and lets the swap go, when a block holds a transaction the person\'s key signed that spends a coin of the lockup, which the chain never had', async () => {
    const { r, gone, executor } = await givenUp()
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    r.w.now += SPEND_READ_STEP_MS
    r.w.outspends.set(FUNDING_COIN, { spent: true, txid: spenderOf(r.w).txid, confirmations: 6 })
    expect(await executor.watch?.(gone, r.signal)).toMatchObject({ phase: 'failed', failure: SUPERSEDED_FAILURE, ending: 'superseded' })
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('keeps the watch while the spender of a coin of the lockup is not proved to be the person\'s', async () => {
    const { r, gone, executor } = await givenUp()
    r.w.outspends.set(FUNDING_COIN, { spent: true, txid: 'aa'.repeat(32), confirmations: 6 })
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    r.w.now += SPEND_READ_STEP_MS
    r.w.outspends.set(FUNDING_COIN, { spent: true, txid: spenderOf(r.w, { key: Uint8Array.from({ length: 32 }, (_, at) => at + 90) }).txid, confirmations: 6 })
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    expect(r.w.settled).toEqual([])
  })

  it('signs a refund to a fresh address of the person\'s own, once, when the opened leg is refunded', async () => {
    const r = rig({ fresh: FRESH_OK })
    const executor = r.executor()
    const started = await executor.start(await r.confirm(), r.signal)
    const state = await executor.advance(started, r.signal)
    r.w.confirmations.delete(state.txid)
    r.w.tip = TIMEOUT
    r.w.now = Math.max(state.broadcastAt ?? state.signedAt, state.seenAt ?? 0) + 3 * 24 * 3_600_000 + 1
    const gone = await executor.advance(state, r.signal)
    expect(gone.failure).toBe(WATCHED_LOCKUP_FAILURE)
    mine(r, state)
    const opened = await executor.watch?.(gone, r.signal)
    expect(opened?.phase).toBe('refund-pending')
    expect((await executor.refund?.(opened as LegState, PAYER, r.signal))?.phase).toBe('refunded')
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.refundPayeePaths).toEqual([FRESH_PATH])
    expect(r.w.taken).toBe(1)
  })
})
