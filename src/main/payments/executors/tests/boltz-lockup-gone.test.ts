import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { MEMPOOL_GIVE_UP_MS } from '../bitcoin-transfer.js'
import { REFUSAL_GRACE_MS } from '../executor.js'
import { PortError } from '../ports.js'
import { NOW, rig, TIMEOUT } from './boltz-rig.js'
import { mine, sent } from './boltz-steps.js'

/** A lockup that was sent and is at the refund height: neither the node nor the swap address shows it. */
async function forgotten () {
  const r = rig()
  const { state, executor } = await sent(r)
  r.w.confirmations.delete(state.txid)
  r.w.tip = TIMEOUT
  return { r, state, executor }
}

describe('a lockup of which a send was recorded, at the refund height, when neither the node nor the swap address shows it', () => {
  it('sends the same bytes again, inside the grace of the last send too, and goes on to its refund once the node holds them', async () => {
    const { r, state, executor } = await forgotten()
    r.w.now = NOW + 60_000
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'confirming', broadcastAt: NOW + 60_000 })
    expect(r.w.sent.map((raw) => bytesToHex(raw))).toEqual([state.signedHex, state.signedHex])
    r.w.now += 1_000
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'refund-pending', refundAfterBlock: TIMEOUT })
    expect(r.w.settled).toEqual([])
  })

  it('waits while the node refuses the bytes, sending nothing it keeps, and goes on to its refund when a block has the lockup late', async () => {
    const { r, state, executor } = await forgotten()
    r.w.sendError = new PortError('rejected')
    r.w.now = NOW + 2 * REFUSAL_GRACE_MS
    expect(await executor.advance(state, r.signal)).toEqual(state)
    r.w.now = NOW + 24 * 3_600_000
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.w.sent).toHaveLength(1)
    mine(r, state)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'refund-pending', refundAfterBlock: TIMEOUT })
    expect(r.w.settled).toEqual([])
  })

  it('is given up only MEMPOOL_GIVE_UP_MS after the later of the last send and the last time a read found it, and its swap is not settled', async () => {
    const { r, state, executor } = await forgotten()
    r.w.sendError = new PortError('rejected')
    const last = Math.max(state.broadcastAt ?? state.signedAt, state.seenAt ?? 0)
    r.w.now = last + MEMPOOL_GIVE_UP_MS
    expect(await executor.advance(state, r.signal)).toEqual(state)
    r.w.now += 1
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed' })
    expect(r.w.settled).toEqual([])
  })

  it('is not given up in a step whose resend the node took or that timed out, and counts the three days from that resend', async () => {
    const { r, state, executor } = await forgotten()
    const last = Math.max(state.broadcastAt ?? state.signedAt, state.seenAt ?? 0)
    r.w.sendError = new PortError('unknown')
    r.w.now = last + MEMPOOL_GIVE_UP_MS + 1
    const resent = await executor.advance(state, r.signal)
    expect(resent).toMatchObject({ phase: 'confirming', broadcastAt: r.w.now })
    r.w.sendError = new PortError('rejected')
    r.w.now = (resent.broadcastAt ?? 0) + MEMPOOL_GIVE_UP_MS
    expect(await executor.advance(resent, r.signal)).toEqual(resent)
    r.w.now += 1
    expect(await executor.advance(resent, r.signal)).toMatchObject({ phase: 'failed' })
    expect(r.w.settled).toEqual([])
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
