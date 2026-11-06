// A lockup given up after three days is watched, with no limit on the time: the chain is read for it at every start and on a slow interval, and a refund opens only
// when a block holds the lockup, unspent, at the refund height.
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { isWatchedLockup, LOCKUP_REFUNDED_FAILURE, LOCKUP_SPENT_ELSEWHERE_FAILURE, WATCHED_LOCKUP_FAILURE } from '../executor.js'
import type { LegState } from '../executor.js'
import { FRESH_OK, FRESH_PATH, PAYER, PREIMAGE, rig, TIMEOUT } from './boltz-rig.js'
import { claim, givenUp, lockupVout, mine } from './boltz-steps.js'

describe('the watch of a lockup that was given up', () => {
  it('is given up with words that say the swap is watched, and a leg that holds them is a watched lockup', async () => {
    const { gone } = await givenUp()
    expect(gone.failure).toBe(WATCHED_LOCKUP_FAILURE)
    expect(isWatchedLockup(gone)).toBe(true)
    expect(isWatchedLockup({ ...gone, failure: 'the swap lapsed before the coins were locked' })).toBe(false)
  })

  it('leaves the leg as it is, saying why in the log, while the chain is below the refund height', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    r.w.tip = TIMEOUT - 1
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    expect(r.w.logs.at(-1)).toMatch(new RegExp(`watch of swap ${r.w.record.id} .*refund is not due`))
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
    expect(ended).toMatchObject({ phase: 'failed', failure: LOCKUP_SPENT_ELSEWHERE_FAILURE })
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
    expect(await executor.watch?.(gone, r.signal)).toMatchObject({ phase: 'failed', failure: LOCKUP_REFUNDED_FAILURE })
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('does nothing for a swap that is settled, a record that is gone, or a leg that is not a watched lockup', async () => {
    const { r, state, gone, executor } = await givenUp()
    mine(r, state)
    expect(await executor.watch?.({ ...state }, r.signal)).toEqual(state)
    expect(await executor.watch?.({ ...gone, failure: 'the swap lapsed before the coins were locked' }, r.signal)).toMatchObject({ phase: 'failed', failure: 'the swap lapsed before the coins were locked' })
    r.w.kept = { ...r.w.record, settledAt: r.w.now }
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    r.w.kept = undefined
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    expect(lockupVout(r, state)).toBeGreaterThanOrEqual(0)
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
