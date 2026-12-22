import { afterEach, describe, expect, it } from 'vitest'
import { buildDiagnostics } from '../../diagnostics/diagnostics-facts.js'
import { buildPayload } from '../../diagnostics/report-payload.js'
import { reportMarkdown } from '../../diagnostics/report-text.js'
import { FACTS, sources } from '../../diagnostics/tests/report-fixtures.js'
import { REPORTED_WORKERS, bareWorkersReading, currentBareWorkers, setBareReportSource } from '../bare-report.js'
import type { BareReportSources } from '../bare-report.js'

afterEach(() => { setBareReportSource(undefined) })

const SOURCES: BareReportSources = {
  handles: { held: 2, exitedAwaitingPage: 1 },
  consent: { off: ['https://k51qzi5uqu5doff.ipns.orivon'], offError: 'it could not be read', sessionGrants: ['http://127.0.0.1:5173'], asking: ['http://localhost:3000'] },
  running: [
    { kind: 'listed', key: 'k51qzi5uqu5dlisted', entry: 'workers/main.js', pid: 4242, startedAt: Date.UTC(2026, 11, 21, 10) },
    { kind: 'loopback', key: null, entry: 'dev.js', pid: undefined, startedAt: Date.UTC(2026, 11, 21, 11) }
  ],
  refusals: [{ at: Date.UTC(2026, 11, 21, 9), kind: 'other', gate: 'consent', code: 'denied' }],
  runtime: { state: 'mismatch', version: '1.40.2', detail: 'the file differs from its pin' },
  allowList: { state: 'stale', readAt: Date.UTC(2026, 11, 21, 8), keys: 3, lastError: 'the list did not answer' }
}

describe('what the report says of the Bare workers', () => {
  it('is "not started" until the host registers where it reads from', async () => {
    expect((await currentBareWorkers()).state).toBe('not-started')
  })

  it('states the running workers, the runtime, the list and the last refusals, each by name', async () => {
    setBareReportSource(async () => SOURCES)
    expect(await currentBareWorkers()).toEqual({
      state: 'running',
      workers: [
        { kind: 'listed', key: 'k51qzi5uqu5dlisted', entry: 'workers/main.js', pid: 4242, startedAt: '2026-12-21T10:00:00.000Z' },
        { kind: 'loopback', key: null, entry: 'dev.js', pid: null, startedAt: '2026-12-21T11:00:00.000Z' }
      ],
      runtime: { state: 'mismatch', version: '1.40.2', detail: 'the file differs from its pin' },
      allowList: { state: 'stale', readAt: '2026-12-21T08:00:00.000Z', keys: 3, lastError: 'the list did not answer' },
      handles: { held: 2, exitedAwaitingPage: 1 },
      consent: { off: ['k51qzi5uqu5doff'], offError: 'it could not be read', sessionGrants: 1, asking: 1 },
      refusals: [{ at: '2026-12-21T09:00:00.000Z', kind: 'other', gate: 'consent', code: 'denied' }]
    })
  })

  it('cuts every text to one short printable line, and every list to its limit', () => {
    const many = Array.from({ length: 40 }, (_, index) => ({ kind: 'loopback' as const, key: null, entry: `e${String(index)}.js`, pid: index, startedAt: 0 }))
    const reading = bareWorkersReading({ ...SOURCES, running: [{ ...many[0]!, entry: `a\nb\u0000${'x'.repeat(500)}` }, ...many.slice(1)] })
    expect(reading.workers).toHaveLength(REPORTED_WORKERS)
    expect(reading.workers[0]?.entry).toMatch(/^a\?b\?x+$/)
    expect(reading.workers[0]?.entry.length).toBe(160)
  })

  it('is still a report when the runtime cannot be read', async () => {
    setBareReportSource(async () => { throw new Error('the pin file is gone') })
    expect(await currentBareWorkers()).toMatchObject({ state: 'not-started', runtime: { detail: 'the pin file is gone' } })
  })

  it('reaches the report a person sends and the text they copy, and never names a page', () => {
    const bareWorkers = bareWorkersReading(SOURCES)
    const payload = buildPayload(sources({ diagnostics: buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, bareWorkers } }) }))
    const text = reportMarkdown(payload)
    const sent = JSON.stringify(payload)
    for (const out of [text, sent]) {
      expect(out).toContain('k51qzi5uqu5dlisted')
      expect(out).toContain('workers/main.js')
      expect(out).toContain('mismatch')
      expect(out).not.toContain('ipns.orivon')
      expect(out).not.toContain('127.0.0.1')
    }
  })
})
