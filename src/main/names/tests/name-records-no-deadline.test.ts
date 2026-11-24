// A name change is a function of an Account that declares no deadline: the wallet takes the time the person needs, and the browser waits for the transaction to be seen only so long after it sent it.
import { describe, expect, it } from 'vitest'
import { NEW_ADDRESS, NAME, rig } from './name-records-rig.js'

const WHOLE_DAY = 24 * 60 * 60_000

describe('a change of a name\'s record with no deadline', () => {
  it('answers sent for a transaction that is in no block, once the time to wait for it has passed, and not before', async () => {
    const r = rig({ receipt: 'never' }, { deadlineMs: Number.POSITIVE_INFINITY })
    const started = r.clock.now
    const answer = await r.records.setRecord(r.call, NAME, 'contenthash', NEW_ADDRESS)
    expect(answer.status).toBe('sent')
    const waited = r.clock.now - started
    expect(waited).toBeGreaterThanOrEqual(50_000)
    expect(waited).toBeLessThanOrEqual(60_000)
    expect(waited).toBeLessThan(WHOLE_DAY)
  })

  it('still sees a transaction that is mined, as with any deadline', async () => {
    const r = rig({ contenthashAfter: undefined }, { deadlineMs: Number.POSITIVE_INFINITY })
    expect((await r.records.setRecord(r.call, NAME, 'contenthash', NEW_ADDRESS)).status).toMatch(/^(seen|sent)$/)
  })

  it('asks the light client with a time it can keep for every read, whatever the call has', async () => {
    const r = rig({ receipt: 'never' }, { deadlineMs: Number.POSITIVE_INFINITY })
    await r.records.setRecord(r.call, NAME, 'contenthash', NEW_ADDRESS)
    expect(r.reads.length).toBeGreaterThan(0)
    for (const read of r.reads) expect(Number.isFinite(read.options.deadlineMs)).toBe(true)
  })

  it('makes the browser\'s own calls inside it with no deadline of theirs, so each keeps its own function\'s', async () => {
    const r = rig({ receipt: 'never' }, { deadlineMs: Number.POSITIVE_INFINITY })
    await r.records.setRecord(r.call, NAME, 'contenthash', NEW_ADDRESS)
    const parents = r.routed.map((one) => (one.options['parent'] as { deadlineAt: number }).deadlineAt)
    expect(parents.length).toBeGreaterThan(0)
    expect(new Set(parents)).toEqual(new Set([Number.POSITIVE_INFINITY]))
  })
})
