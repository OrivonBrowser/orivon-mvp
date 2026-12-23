// The report facts a document states draw on a bucket of their own, apart from the requests it makes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REPORT_BUCKET, REQUEST_BUCKET } from '../channel.js'
import { rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

describe('the report facts of a document', () => {
  it('passes on report facts once the requests a document may make are used up', () => {
    const r = rig()
    for (let message = 0; message < REQUEST_BUCKET.capacity + 50; message++) r.channel.receive({ type: 'condition', id: 'vaults', words: 'down' })
    r.channel.receive({ type: 'report', facts: { 'calls.ok': 1 } })
    expect(r.facts).toEqual([{ facts: { 'calls.ok': 1 }, detail: undefined }])
  })

  it('holds a flood to their own bucket and passes the newest one on as it refills, the ones it replaced never', async () => {
    const r = rig()
    for (let message = 1; message <= REPORT_BUCKET.capacity + 50; message++) r.channel.receive({ type: 'report', facts: { 'calls.ok': message } })
    expect(r.facts).toHaveLength(REPORT_BUCKET.capacity)
    await vi.advanceTimersByTimeAsync(1_000 / REPORT_BUCKET.perSecond)
    expect(r.facts.slice(REPORT_BUCKET.capacity)).toEqual([{ facts: { 'calls.ok': REPORT_BUCKET.capacity + 50 }, detail: undefined }])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(r.facts).toHaveLength(REPORT_BUCKET.capacity + 1)
    expect(r.strikes).toEqual([])
  })

  it('passes on the one it holds when the channel closes', () => {
    const r = rig()
    for (let message = 1; message <= REPORT_BUCKET.capacity + 1; message++) r.channel.receive({ type: 'report', facts: { 'calls.ok': message } })
    r.channel.close()
    expect(r.facts.at(-1)).toEqual({ facts: { 'calls.ok': REPORT_BUCKET.capacity + 1 }, detail: undefined })
  })
})
