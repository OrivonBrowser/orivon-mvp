import { describe, expect, it } from 'vitest'
import { MAX_REPORT_KEYS, MAX_REPORT_TEXT } from '../../../../integrations/host-offer-wire.js'
import { SwarmPublishStats, READ_BACKS, UPLOAD_OUTCOMES } from '../../publisher/stats.js'
import { CHECK_OUTCOMES } from '../../publisher/own-node/words.js'
import { createOwnNodeCounts } from '../own-node-counts.js'
import { countsOfReport, countsReportOf } from '../own-node-wire.js'

describe('what the page counts of the node the person named', () => {
  it('counts each check, upload and read-back by how it ended, and the last check', () => {
    let told = 0
    const counts = createOwnNodeCounts(() => { told += 1 })
    expect(counts.reading()).toMatchObject({ lastCheck: 'never', checks: { ok: 0 }, uploads: { done: 0 }, ownUploads: { done: 0 }, readBacks: { verified: 0 } })
    counts.checked('not-a-node')
    counts.checked('ok')
    counts.uploaded('done', 'own')
    counts.uploaded('failed', 'builtin')
    counts.readBack('mismatch')
    expect(counts.reading()).toMatchObject({ lastCheck: 'ok', checks: { ok: 1, 'not-a-node': 1 }, uploads: { done: 1, failed: 1 }, ownUploads: { done: 1, failed: 0 }, readBacks: { mismatch: 1 } })
    expect(told).toBe(5)
  })

  it('tells the browser the counts as flat numbers that fit the report door, whatever they are, and reads back the same', () => {
    const counts = createOwnNodeCounts()
    for (const outcome of CHECK_OUTCOMES) counts.checked(outcome)
    for (const outcome of UPLOAD_OUTCOMES) counts.uploaded(outcome, 'own')
    for (const outcome of READ_BACKS) counts.readBack(outcome)
    const report = countsReportOf(counts.reading())
    expect(Object.keys(report).length).toBeLessThanOrEqual(MAX_REPORT_KEYS)
    expect(Object.values(report).every((value) => typeof value === 'number' || (typeof value === 'string' && value.length <= MAX_REPORT_TEXT))).toBe(true)
    expect(countsOfReport(report)).toEqual(counts.reading())
  })

  it('reads a report that is not the counts\' as none, and leaves out a key that names no outcome or holds no whole number', () => {
    expect(countsOfReport({ uploads: 1 })).toBeUndefined()
    expect(countsOfReport({ 'count.lastCheck': 'somehow' })).toBeUndefined()
    const read = countsOfReport({ 'count.lastCheck': 'ok', 'count.check.ok': 2, 'count.check.nonsense': 9, 'count.upload.done': 1.5, 'count.read-back.verified': -1 })
    expect(read).toMatchObject({ lastCheck: 'ok', checks: { ok: 2 }, uploads: { done: 0 }, readBacks: { verified: 0 } })
  })

  it('is added to what the browser counts in the report, keeping its shape, and holds no address, token or reference', () => {
    const counts = createOwnNodeCounts()
    counts.checked('ok')
    counts.checked('token')
    counts.uploaded('done', 'own')
    counts.uploaded('done', 'builtin')
    counts.readBack('verified')
    const stats = new SwarmPublishStats(() => {}, () => 'own', () => counts.reading())
    stats.sheetAnswer('publish')
    const reading = stats.reading()
    expect(Object.keys(reading.ownNode)).toEqual(['chosen', 'lastCheck', 'checks', 'uploads', 'feedCreates', 'feedUpdates', 'readBacks', 'cancelled'])
    expect(reading.ownNode).toMatchObject({ chosen: 'own', lastCheck: 'token', checks: { ok: 1, token: 1, unreachable: 0 }, uploads: { done: 1 }, readBacks: { verified: 1 }, cancelled: { 'connected-inside': 0 } })
    expect(reading.uploads).toMatchObject({ done: 2 })
    expect(reading.sheet).toMatchObject({ publish: 1 })
    expect(JSON.stringify(reading)).not.toMatch(/127\.0\.0\.1|tok-|bafy|[0-9a-f]{64}/)
    expect(new SwarmPublishStats().reading().ownNode).toMatchObject({ lastCheck: 'never', checks: { ok: 0 } })
  })
})
