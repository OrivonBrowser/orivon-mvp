import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SECTION_LIMITS, clearReportSections, packageSections } from '../../../../main/diagnostics/package-sections.js'
import { CHAIN_NAMES, CHAIN_OUTCOMES, keyReportOf, reportsOf } from '../../integration/chain-report.js'
import { feedReportOf } from '../../integration/feed-report.js'
import { REFUSALS } from '../../integration/node-broadcast-gate.js'
import type { BroadcastCounts } from '../../integration/node-broadcast-gate.js'
import { FEED_OUTCOMES } from '../../publisher/stats.js'
import { createSwarmSection } from '../report-section.js'

const installed = (): ReturnType<typeof createSwarmSection> => {
  const mine = createSwarmSection({ plainLeft: () => false, batch: () => 'usable' })
  mine.install('swarm')
  return mine
}

beforeEach(() => {
  clearReportSections()
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

describe('the feeds the Swarm node\'s page counted, in the package\'s section of the bug report', () => {
  it('states how the feed makings and updates ended, and leaves the keys out while none was counted', () => {
    const mine = installed()
    expect(Object.keys(packageSections()['swarm'] ?? {})).not.toContain('feedCreates')
    mine.take(feedReportOf({ done: 2, 'no-batch': 1 }, { done: 3, failed: 1, bounded: 4 }, 100))
    expect(packageSections()['swarm']).toMatchObject({ feedCreates: { done: 2, 'no-batch': 1 }, feedUpdates: { done: 3, failed: 1, bounded: 4 } })
  })

  it('takes a count again whole and adds up the loads of the page, which each count from none', () => {
    const mine = installed()
    mine.take(feedReportOf({ done: 1 }, { done: 1 }, 100))
    mine.take(feedReportOf({ done: 2 }, { failed: 1 }, 100))
    mine.take(feedReportOf({ done: 5, again: 1 }, {}, 200))
    expect(packageSections()['swarm']).toMatchObject({ feedCreates: { done: 7, again: 1 }, feedUpdates: { failed: 1 } })
  })

  it('holds only the closed words: an outcome the page does not have, a key of another shape and what a wider report adds are not in it', () => {
    const mine = installed()
    mine.take({ ...feedReportOf({ done: 1 }, {}, 100), 'feed.create.bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi': 3, 'feed.update.site.example': 2, 'feed.owner': 'a'.repeat(40), 'feed.create.done.extra': 9 })
    const stated = packageSections()['swarm']
    expect(stated).toMatchObject({ feedCreates: { done: 1 } })
    expect(JSON.stringify(stated)).not.toMatch(/bafy|site\.example|aaaa|extra/)
    mine.take({ 'feed.counts': 1, 'feed.create.done': 'many', 'feed.update.failed': -2, 'feed.update.stopped': 1.5 })
    expect(Object.keys(packageSections()['swarm']?.['feedUpdates'] ?? {})).toEqual([])
  })

  it('stays within the section\'s limit of keys beside every call and every refusal of the chain, dropping the calls asked least', () => {
    const mine = installed()
    mine.take(keyReportOf('kept'))
    const everything = Object.fromEntries(CHAIN_NAMES.map((fn, at) => [fn, Object.fromEntries(CHAIN_OUTCOMES.map((outcome) => [outcome, at + 1]))]))
    for (const report of reportsOf(everything, { allowed: 0, refused: Object.fromEntries(REFUSALS.map((reason) => [reason, 1])) as BroadcastCounts['refused'] })) mine.take(report)
    const every = Object.fromEntries(FEED_OUTCOMES.map((outcome, at) => [outcome, at + 1]))
    mine.take(feedReportOf(every, every, 100))
    const stated = packageSections()['swarm']
    expect(stated).toBeDefined()
    expect(stated?.['feedCreates']).toEqual(every)
    expect(stated?.['feedUpdates']).toEqual(every)
    const keys = (value: unknown): number => typeof value === 'object' && value !== null ? Object.entries(value).reduce((sum, [, entry]) => sum + 1 + keys(entry), 0) : 0
    expect(keys(stated)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(Object.keys(stated?.['chainCalls'] as object).length).toBeLessThan(CHAIN_NAMES.length)
  })
})
