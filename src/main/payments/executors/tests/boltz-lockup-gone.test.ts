import { describe, expect, it } from 'vitest'
import { createBoltzExecutor } from '../boltz.js'
import { MEMPOOL_GIVE_UP_MS } from '../bitcoin-transfer.js'
import { REFUSAL_GRACE_MS } from '../executor.js'
import { NOW, rig, TIMEOUT } from './boltz-rig.js'
import { claim, mine, sent } from './boltz-steps.js'

/** A lockup that was sent and is at the refund height: neither the node nor the swap address shows it. */
async function forgotten () {
  const r = rig()
  const { state, executor } = await sent(r)
  r.w.confirmations.delete(state.txid)
  r.w.tip = TIMEOUT
  return { r, state, executor }
}

describe('a lockup of which a send was recorded, at the refund height, when neither the node nor the swap address shows it', () => {
  it('sends nothing, reads the swap address at every step, and goes on to its refund once a block has the lockup late', async () => {
    const { r, state, executor } = await forgotten()
    r.w.now = NOW + 60_000
    r.w.historyCalls = 0
    expect(await executor.advance(state, r.signal)).toEqual(state)
    r.w.now += 24 * 3_600_000
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.w.historyCalls).toBe(2)
    expect(r.w.sent).toHaveLength(1)
    mine(r, state)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'refund-pending', refundAfterBlock: TIMEOUT })
    expect(r.w.sent).toHaveLength(1)
    expect(r.w.settled).toEqual([])
  })

  it('is given up only MEMPOOL_GIVE_UP_MS after the later of its last send and the last time a read found it, sending nothing, and its swap is not settled', async () => {
    const { r, state, executor } = await forgotten()
    const last = Math.max(state.broadcastAt ?? state.signedAt, state.seenAt ?? 0)
    r.w.now = last + MEMPOOL_GIVE_UP_MS
    expect(await executor.advance(state, r.signal)).toEqual(state)
    r.w.now += 1
    const gone = await executor.advance(state, r.signal)
    expect(gone).toMatchObject({ phase: 'failed' })
    expect(gone.failure).toMatch(/swap is kept, but Orivon no longer watches it/)
    expect(r.w.sent).toHaveLength(1)
    expect(r.w.settled).toEqual([])
  })

  it('counts the three days from the last time a read found the lockup when that is later than its last send', async () => {
    const { r, state, executor } = await forgotten()
    const seenAt = NOW + 48 * 3_600_000
    const seen = { ...state, seenAt }
    r.w.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    expect(r.w.now).toBeLessThan(seenAt + MEMPOOL_GIVE_UP_MS)
    expect(await executor.advance(seen, r.signal)).toEqual(seen)
    r.w.now = seenAt + MEMPOOL_GIVE_UP_MS + 1
    expect(await executor.advance(seen, r.signal)).toMatchObject({ phase: 'failed' })
  })

  it('is not given up while this process is inside the grace of its launch on its own clock, however far the wall clock was set forward', async () => {
    const { r, state } = await forgotten()
    let mono = NOW
    const launched = createBoltzExecutor({ ...r.deps, monotonic: () => mono })
    r.w.now = Math.max(state.broadcastAt ?? state.signedAt, state.seenAt ?? 0) + MEMPOOL_GIVE_UP_MS + 1
    expect(await launched.advance(state, r.signal)).toEqual(state)
    mono += REFUSAL_GRACE_MS + 1
    expect(await launched.advance(state, r.signal)).toMatchObject({ phase: 'failed' })
  })

  it('sends nothing of a lockup that was never sent, and fails it a grace after its signature', async () => {
    const r = rig()
    const executor = r.executor()
    const started = await executor.start(await r.confirm(), r.signal)
    r.w.tip = TIMEOUT
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(started, r.signal)).phase).toBe('failed')
    expect(r.w.sent).toHaveLength(0)
  })
})

describe('a lockup the node holds only in its mempool at the refund height', () => {
  it('stays watched, its refund not due, until a block has it; bytes evicted meanwhile leave it watched too', async () => {
    const { r, state, executor } = await forgotten()
    r.w.confirmations.set(state.txid, 0)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'confirming' })
    r.w.confirmations.delete(state.txid)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'confirming' })
    r.w.confirmations.set(state.txid, 0)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'confirming' })
    mine(r, state)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'refund-pending', refundAfterBlock: TIMEOUT })
    expect(r.w.sent).toHaveLength(1)
    expect(r.w.settled).toEqual([])
  })

  it('counts the three days a node may stay without it from the last time a read found it, which the steps that watch it move', async () => {
    const { r, state, executor } = await forgotten()
    r.w.confirmations.set(state.txid, 0)
    r.w.now = NOW + 48 * 3_600_000
    const watched = await executor.advance(state, r.signal)
    expect(watched).toMatchObject({ phase: 'confirming', seenAt: r.w.now })
    r.w.confirmations.delete(state.txid)
    r.w.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    expect(await executor.advance(watched, r.signal)).toEqual(watched)
    r.w.now = (watched.seenAt ?? 0) + MEMPOOL_GIVE_UP_MS + 1
    expect(await executor.advance(watched, r.signal)).toMatchObject({ phase: 'failed' })
    expect(r.w.settled).toEqual([])
  })

  it('stays watched while the swap address lists it with no height, the node answering nothing for it, and goes on to its refund once a listing has one', async () => {
    const { r, state, executor } = await forgotten()
    r.w.history = [state.txid]
    r.w.unmined = [state.txid]
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'confirming' })
    r.w.confirmations.delete(state.txid)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'confirming' })
    r.w.unmined = []
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'refund-pending', refundAfterBlock: TIMEOUT })
    expect(r.w.settled).toEqual([])
  })

  it('is ended paid when its claim is already on chain', async () => {
    const { r, state, executor } = await forgotten()
    mine(r, state)
    r.w.confirmations.set(state.txid, 0)
    claim(r, state)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'done' })
  })
})
