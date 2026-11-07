import { describe, expect, it } from 'vitest'
import { REFUSAL_GRACE_MS } from '../executor.js'
import { PortError } from '../ports.js'
import { NOW, rig, TIMEOUT } from './boltz-rig.js'

/** A lockup signed, whose send timed out: the network may yet take it and a block may yet have it. */
async function timedOut () {
  const r = rig()
  const executor = r.executor()
  const started = await executor.start(await r.confirm(), r.signal)
  r.w.now = NOW + 60_000
  r.w.sendError = new PortError('unknown')
  const tried = await executor.advance(started, r.signal)
  expect(tried).toMatchObject({ phase: 'signed', broadcastAt: NOW + 60_000 })
  r.w.sendError = null
  return { r, executor, started, tried }
}

describe('a lockup the site stopped accepting', () => {
  it('is given up with its swap a grace after signing when nothing of it was ever sent, and not before', async () => {
    const r = rig()
    const executor = r.executor()
    const started = await executor.start(await r.confirm(), r.signal)
    r.w.now = NOW + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(started, r.signal)).toBeUndefined()
    r.w.now += 1
    expect(await executor.abandon?.(started, r.signal)).toMatchObject({ phase: 'failed' })
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('is not given up, and its swap is not settled, once a send of it was recorded, a grace after it and for as long as the node does not know it', async () => {
    const { r, executor, tried } = await timedOut()
    r.w.now = NOW + 60_000 + REFUSAL_GRACE_MS + 1
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    r.w.now += 72 * 3_600_000
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    expect(r.w.sent).toHaveLength(0)
    expect(r.w.settled).toEqual([])
  })

  it('is not given up when the send is known only to this process, the stamp having been lost with the quit that cut the save', async () => {
    const { r, executor, started } = await timedOut()
    r.w.now = NOW + 60_000 + REFUSAL_GRACE_MS + 1
    expect(started.broadcastAt).toBeUndefined()
    expect(await executor.abandon?.(started, r.signal)).toBeUndefined()
    expect(r.w.settled).toEqual([])
  })

  it('is left as it is for the steps that decide when the node holds it', async () => {
    const { r, executor, tried } = await timedOut()
    r.w.now = NOW + 60_000 + REFUSAL_GRACE_MS + 1
    r.w.confirmations.set(tried.txid, 0)
    expect(await executor.abandon?.(tried, r.signal)).toEqual(tried)
    expect(r.w.settled).toEqual([])
  })

  it('waits when the node cannot be read', async () => {
    const { r, executor, tried } = await timedOut()
    r.w.now = NOW + 60_000 + REFUSAL_GRACE_MS + 1
    r.w.confirmationsDown = true
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    expect(r.w.settled).toEqual([])
  })

  it('is left for the steps that decide at the refund height, which send nothing and keep its swap', async () => {
    const { r, executor, tried } = await timedOut()
    r.w.tip = TIMEOUT
    r.w.now = NOW + 60_000 + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(tried, r.signal)).toEqual(tried)
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    expect(r.w.sent).toHaveLength(0)
    expect(r.w.settled).toEqual([])
  })

  it('is not ended by a resend the node refuses a grace later, the send of it that timed out being recorded', async () => {
    const { r, executor, tried } = await timedOut()
    r.w.sendError = new PortError('rejected')
    r.w.now = NOW + 60_000 + REFUSAL_GRACE_MS + 1
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    r.w.now += 24 * 3_600_000
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    expect(r.w.settled).toEqual([])
  })

  it('is stamped by the first send the node refuses, and then waited on, its swap kept, like a lockup of which a send was recorded', async () => {
    const r = rig()
    const executor = r.executor()
    const started = await executor.start(await r.confirm(), r.signal)
    r.w.sendError = new PortError('rejected')
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    const stamped = await executor.advance(started, r.signal)
    expect(stamped).toMatchObject({ phase: 'signed', broadcastAt: NOW + REFUSAL_GRACE_MS + 1 })
    r.w.now += REFUSAL_GRACE_MS + 1
    expect(await executor.advance(stamped, r.signal)).toEqual(stamped)
    expect(r.w.settled).toEqual([])
  })

  it('goes on to its refund at the height when a block had the lockup after all', async () => {
    const { r, executor, tried } = await timedOut()
    r.w.now = NOW + 60_000 + REFUSAL_GRACE_MS + 1
    r.w.tip = TIMEOUT
    r.w.history = [tried.txid]
    expect(await executor.abandon?.(tried, r.signal)).toEqual(tried)
    expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'refund-pending', refundAfterBlock: TIMEOUT })
    expect(r.w.settled).toEqual([])
  })
})
