import { describe, expect, it } from 'vitest'
import { MAX_REPORT_KEYS, MAX_REPORT_TEXT } from '../../../../integrations/host-offer-wire.js'
import { SwarmPublishStats, READ_BACKS, UPLOAD_OUTCOMES, VERDICT_KINDS } from '../../publisher/stats.js'
import { CHECK_OUTCOMES } from '../../publisher/own-node/words.js'
import { createOwnNodeCounts } from '../own-node-counts.js'
import { countsOfReport, countsReportOf, countsReportsOf, tellCounts, verdictsReportOf } from '../own-node-wire.js'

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
    counts.verdicted('exclude')
    counts.verdicted('ok')
    counts.verdicted('exclude')
    expect(counts.reading()).toMatchObject({ lastCheck: 'ok', checks: { ok: 1, 'not-a-node': 1 }, uploads: { done: 1, failed: 1 }, ownUploads: { done: 1, failed: 0 }, readBacks: { mismatch: 1 }, verdicts: { ok: 1, exclude: 2, unscanned: 0 } })
    expect(told).toBe(8)
  })

  it('tells the browser the counts as flat numbers that fit the report door, whatever they are, and reads back the same', () => {
    const counts = createOwnNodeCounts()
    for (const outcome of CHECK_OUTCOMES) counts.checked(outcome)
    for (const outcome of UPLOAD_OUTCOMES) counts.uploaded(outcome, 'own')
    for (const outcome of READ_BACKS) counts.readBack(outcome)
    for (const verdict of VERDICT_KINDS) counts.verdicted(verdict)
    const reports = countsReportsOf(counts.reading())
    expect(reports).toHaveLength(2)
    for (const report of reports) {
      expect(Object.keys(report).length).toBeLessThanOrEqual(MAX_REPORT_KEYS)
      expect(Object.values(report).every((value) => typeof value === 'number' || (typeof value === 'string' && value.length <= MAX_REPORT_TEXT))).toBe(true)
    }
    // Each report is read over what the earlier ones said, in either order, and the two together are the whole.
    expect(countsOfReport(reports[1] as Record<string, number>, countsOfReport(reports[0] as Record<string, number>))).toEqual(counts.reading())
    expect(countsOfReport(reports[0] as Record<string, number>, countsOfReport(reports[1] as Record<string, number>))).toEqual(counts.reading())
  })

  it('keeps what the package\'s check found apart from the counts, and counts a refusal for lack of room as its own outcome', () => {
    const counts = createOwnNodeCounts()
    counts.verdicted('unscanned')
    counts.uploaded('no-batch', 'builtin')
    counts.uploaded('check-refused', 'own')
    expect(verdictsReportOf(counts.reading())).toEqual({ 'count.verdicts': 1, 'count.verdict.unscanned': 1 })
    expect(countsReportOf(counts.reading())).toMatchObject({ 'count.upload.no-batch': 1, 'count.upload.check-refused': 1, 'count.own-upload.check-refused': 1 })
    expect(Object.keys(countsReportOf(counts.reading())).some((key) => key.includes('verdict'))).toBe(false)
    expect(UPLOAD_OUTCOMES).not.toContain('gate-refused')
    expect(CHECK_OUTCOMES).toEqual(['ok', 'unreachable', 'not-a-node', 'token', 'address'])
  })

  it('posts each of the reports to the report door and never throws into the page', async () => {
    const posted: unknown[] = []
    const counts = createOwnNodeCounts()
    counts.verdicted('exclude')
    tellCounts(counts.reading(), (async (_url: unknown, init?: RequestInit) => { posted.push(JSON.parse(String(init?.body))); return new Response(null, { status: 204 }) }) as unknown as typeof fetch)
    expect(posted).toEqual([{ report: countsReportOf(counts.reading()) }, { report: verdictsReportOf(counts.reading()) }])
    expect(() => { tellCounts(counts.reading(), (async () => { throw new Error('gone') }) as unknown as typeof fetch) }).not.toThrow()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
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
    expect(Object.keys(reading.ownNode)).toEqual(['chosen', 'lastCheck', 'checks', 'uploads', 'feedCreates', 'feedUpdates', 'readBacks'])
    expect(reading.ownNode).toMatchObject({ chosen: 'own', lastCheck: 'token', checks: { ok: 1, token: 1, unreachable: 0 }, uploads: { done: 1 }, readBacks: { verified: 1 } })
    expect(reading.uploads).toMatchObject({ done: 2 })
    expect(reading.sheet).toMatchObject({ publish: 1 })
    expect(JSON.stringify(reading)).not.toMatch(/127\.0\.0\.1|tok-|bafy|[0-9a-f]{64}/)
    expect(new SwarmPublishStats().reading().ownNode).toMatchObject({ lastCheck: 'never', checks: { ok: 0 } })
  })
})
