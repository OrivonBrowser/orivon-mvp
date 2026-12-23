// The report facts a document states draw on a bucket of their own, apart from the requests it makes.
import { describe, expect, it } from 'vitest'
import { REPORT_BUCKET, REQUEST_BUCKET } from '../channel.js'
import { rig } from './channel-fakes.js'

describe('the report facts of a document', () => {
  it('passes on report facts once the requests a document may make are used up, and holds a flood of facts to their own bucket', () => {
    const r = rig()
    for (let message = 0; message < REQUEST_BUCKET.capacity + 50; message++) r.channel.receive({ type: 'condition', id: 'vaults', words: 'down' })
    r.channel.receive({ type: 'report', facts: { 'calls.ok': 1 } })
    expect(r.facts).toHaveLength(1)
    for (let message = 0; message < REPORT_BUCKET.capacity + 50; message++) r.channel.receive({ type: 'report', facts: { 'calls.ok': 2 } })
    expect(r.facts.length).toBeLessThan(REPORT_BUCKET.capacity + 10)
    expect(r.logged.filter((line) => line.includes('report') && line.includes('dropped'))).not.toEqual([])
    expect(r.strikes).toEqual([])
  })
})
