import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { callerWord, createFetchRecord } from '../fetch-record.js'
import type { RecordedRead } from '../fetch-record.js'
import { MAX_RECORDED_READS } from '../limits.js'

const SITE = 'https://agent.example'
const AGENT = integrationPrincipal(SITE, 'ai-agent') ?? ''
const OTHER = integrationPrincipal('https://other.example', 'helper') ?? ''
const read = (extra: Partial<RecordedRead> = {}): RecordedRead => ({ at: 1000, caller: AGENT, origin: 'https://pages.example', outcome: 'read', status: 200, bytes: 100, ...extra })

describe('the record of pages read', () => {
  it('groups the reads of a caller by website, the most recent first, with outcomes and bytes', () => {
    const record = createFetchRecord()
    record.add(read({ at: 1 }))
    record.add(read({ at: 2, origin: 'https://news.example', bytes: 40 }))
    record.add(read({ at: 3, outcome: 'timeout', status: undefined, bytes: 0 }))
    expect(record.summary()).toEqual([
      { caller: 'integration:ai-agent', origin: 'https://pages.example', reads: 2, outcomes: { timeout: 1, read: 1 }, bytes: 100 },
      { caller: 'integration:ai-agent', origin: 'https://news.example', reads: 1, outcomes: { read: 1 }, bytes: 40 }
    ])
  })

  it('names a caller without the origin of the site that offered it, and a read with no website as none', () => {
    expect(callerWord(AGENT)).toBe('integration:ai-agent')
    expect(callerWord('https://some.example')).toBe('site')
    expect(callerWord('internal:browser')).toBe('internal:browser')
    const record = createFetchRecord()
    record.add(read({ origin: undefined, outcome: 'bad-address', bytes: 0 }))
    expect(JSON.stringify(record.summary())).not.toContain('agent.example')
    expect(record.summary()[0]?.origin).toBe('-')
  })

  it('keeps the newest reads when it is full', () => {
    const record = createFetchRecord()
    for (let at = 0; at < MAX_RECORDED_READS + 10; at++) record.add(read({ at }))
    expect(record.entries()).toHaveLength(MAX_RECORDED_READS)
    expect(record.entries()[0]?.at).toBe(10)
  })

  it('forgets the reads of a site, the integrations it offers, and the website it read', () => {
    const record = createFetchRecord()
    record.add(read({ at: 1 }))
    record.add(read({ at: 2, caller: OTHER }))
    record.add(read({ at: 3, caller: OTHER, origin: SITE }))
    record.add(read({ at: 4, caller: 'https://page.example' }))
    record.forgetSite(SITE)
    expect(record.entries().map((entry) => entry.at)).toEqual([2, 4])
  })

  it('forgets the reads of a span of time, both ends included', () => {
    const record = createFetchRecord()
    for (const at of [1, 2, 3, 4]) record.add(read({ at }))
    record.forgetBetween(2, 3)
    expect(record.entries().map((entry) => entry.at)).toEqual([1, 4])
    record.clear()
    expect(record.entries()).toEqual([])
  })
})
