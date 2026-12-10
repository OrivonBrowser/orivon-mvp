import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SECTION_LIMITS, clearReportSections, packageSections } from '../../../../main/diagnostics/package-sections.js'
import type { ReportSection } from '../../../../main/diagnostics/package-sections.js'
import { CHAIN_NAMES, CHAIN_OUTCOMES, keyReportOf, reportsOf } from '../../integration/chain-report.js'
import { feedReportOf } from '../../integration/feed-report.js'
import { REFUSALS } from '../../integration/node-broadcast-gate.js'
import type { BroadcastCounts } from '../../integration/node-broadcast-gate.js'
import type { OwnNodeCountsReading } from '../../integration/own-node-counts.js'
import { CHECK_OUTCOMES } from '../../publisher/own-node/words.js'
import { FEED_OUTCOMES, READ_BACKS, UPLOAD_OUTCOMES, VERDICT_KINDS } from '../../publisher/stats.js'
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

describe('the node the person named and the uploads the Swarm node\'s page counted, in the package\'s section', () => {
  const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>
  const reading = (over: Partial<OwnNodeCountsReading>): OwnNodeCountsReading => ({ lastCheck: 'never', checks: zero(CHECK_OUTCOMES), uploads: zero(UPLOAD_OUTCOMES), ownUploads: zero(UPLOAD_OUTCOMES), readBacks: zero(READ_BACKS), verdicts: zero(VERDICT_KINDS), ...over })

  it('states which node publishes, how the last check ended and what went through the node by how each ended, leaving out what never happened', () => {
    let told: OwnNodeCountsReading | undefined
    const mine = createSwarmSection({ plainLeft: () => false, batch: () => 'usable', counts: () => told, chosen: () => 'own' })
    mine.install('swarm')
    expect(packageSections()['swarm']).toMatchObject({ chosen: 'own' })
    expect(Object.keys(packageSections()['swarm'] ?? {})).not.toContain('uploads')
    told = reading({ lastCheck: 'unreachable', checks: { ...zero(CHECK_OUTCOMES), unreachable: 1 }, uploads: { ...zero(UPLOAD_OUTCOMES), done: 2 }, ownUploads: { ...zero(UPLOAD_OUTCOMES), done: 1 }, readBacks: { ...zero(READ_BACKS), verified: 1 } })
    expect(packageSections()['swarm']).toMatchObject({ chosen: 'own', lastCheck: 'unreachable', checks: { unreachable: 1 }, uploads: { done: 2 }, ownUploads: { done: 1 }, readBacks: { verified: 1 } })
    expect(Object.keys(packageSections()['swarm'] ?? {})).not.toContain('verdicts')
  })

  const every = <K extends string>(keys: readonly K[], count: (at: number) => number = (at) => at + 1): Record<K, number> => Object.fromEntries(keys.map((key, at) => [key, count(at)])) as Record<K, number>
  const keysIn = (value: unknown): number => typeof value === 'object' && value !== null ? Object.values(value).reduce<number>((sum, entry) => sum + 1 + keysIn(entry), 0) : 0
  const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value))
  /** The groups dropped whole, first to last, once the chain's calls are gone. */
  const DROPPED = ['verdicts', 'readBacks', 'checks', 'ownUploads', 'uploads', 'feedCreates', 'feedUpdates']

  /** The section as a report states it, for a page that counted `told` of its node, `calls` of the chain and `feeds` of its feeds, with every refusal counted `refusals` times. */
  const stated = (told: OwnNodeCountsReading, calls: Record<string, Record<string, number>>, feeds: Record<string, number>, refusals: number): ReportSection | undefined => {
    const mine = createSwarmSection({ plainLeft: () => false, batch: () => 'usable', chosen: () => 'builtin', counts: () => told })
    mine.install('swarm')
    mine.take(keyReportOf('kept'))
    for (const report of reportsOf(calls, { allowed: 0, refused: every(REFUSALS, () => refusals) as BroadcastCounts['refused'] })) mine.take(report)
    mine.take(feedReportOf(feeds, feeds, 1))
    return packageSections()['swarm']
  }
  /** What dropping nothing would state: the section's own keys, the calls, the refusals and the groups. */
  const whole = (told: OwnNodeCountsReading, calls: Record<string, Record<string, number>>, feeds: Record<string, number>, refusals: number): Record<string, unknown> => ({
    key: 'kept', plainLeft: false, chainCalls: calls, broadcasts: { allowed: 0, refused: refusals > 0 ? every(REFUSALS, () => refusals) : {} }, storage: { batch: 'usable' }, chosen: 'builtin', lastCheck: told.lastCheck,
    ...Object.fromEntries((['checks', 'uploads', 'ownUploads', 'readBacks', 'verdicts'] as const).filter((group) => Object.values(told[group]).some((count) => count > 0)).map((group) => [group, told[group]])), feedCreates: feeds, feedUpdates: feeds
  })
  const droppedInOrder = (section: Record<string, unknown>): void => {
    const held = DROPPED.map((name) => name in section)
    const first = held.indexOf(true)
    expect(first === -1 || held.slice(first).every(Boolean)).toBe(true)
  }
  const calls = (outcomes: readonly string[], count: (at: number) => number): Record<string, Record<string, number>> => Object.fromEntries(CHAIN_NAMES.map((fn, at) => [fn, every(outcomes, () => count(at))]))

  it('states every outcome of the uploads, the checks and the feeds beside every call and every refusal of the chain within the section\'s keys and bytes, and holds no word the report would leave out', () => {
    const told = reading({ lastCheck: 'ok', checks: every(CHECK_OUTCOMES), uploads: every(UPLOAD_OUTCOMES), ownUploads: every(UPLOAD_OUTCOMES), readBacks: every(READ_BACKS), verdicts: every(VERDICT_KINDS) })
    const feeds = every(FEED_OUTCOMES)
    const section = stated(told, calls(CHAIN_OUTCOMES, (at) => at + 1), feeds, 1)
    expect(section).toBeDefined()
    expect(keysIn(section)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(bytesOf(section)).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
    expect(section).toMatchObject({ key: 'kept', plainLeft: false, storage: { batch: 'usable' }, chosen: 'builtin', lastCheck: 'ok' })
    expect(Object.keys(section?.['chainCalls'] as object)).toEqual(expect.arrayContaining(['sendRawTransaction', 'other']))
    droppedInOrder(section as Record<string, unknown>)
  })

  it('drops whole groups in a fixed order, once the chain\'s calls are gone, when the keys are over the limit', () => {
    const told = reading({ lastCheck: 'ok', checks: every(CHECK_OUTCOMES, () => 1), uploads: every(UPLOAD_OUTCOMES, () => 1), ownUploads: every(UPLOAD_OUTCOMES, () => 1), readBacks: every(READ_BACKS, () => 1), verdicts: every(VERDICT_KINDS, () => 1) })
    const feeds = every(FEED_OUTCOMES, () => 1)
    const all = calls(['ok', 'timeout'], () => 1)
    const full = whole(told, all, feeds, 1)
    expect(keysIn(full)).toBeGreaterThan(SECTION_LIMITS.keys)
    expect(bytesOf(full)).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
    const section = stated(told, all, feeds, 1) as Record<string, unknown>
    expect(section).toBeDefined()
    expect(keysIn(section)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(section).toMatchObject({ key: 'kept', plainLeft: false, storage: { batch: 'usable' }, chosen: 'builtin', lastCheck: 'ok' })
    expect(Object.keys(section['chainCalls'] as object)).toEqual(expect.arrayContaining(['sendRawTransaction', 'other']))
    expect(section).not.toHaveProperty('verdicts')
    droppedInOrder(section)
  })

  it('states what fits within the section\'s keys and bytes with every count at the greatest number the report holds', () => {
    const big = (at: number): number => Number.MAX_SAFE_INTEGER - at
    const told = reading({ lastCheck: 'unreachable', checks: every(CHECK_OUTCOMES, big), uploads: every(UPLOAD_OUTCOMES, big), ownUploads: every(UPLOAD_OUTCOMES, big), readBacks: every(READ_BACKS, big), verdicts: every(VERDICT_KINDS, big) })
    const feeds = every(FEED_OUTCOMES, big)
    const all = calls(CHAIN_OUTCOMES, big)
    expect(bytesOf(whole(told, all, feeds, Number.MAX_SAFE_INTEGER))).toBeGreaterThan(SECTION_LIMITS.bytes)
    const section = stated(told, all, feeds, Number.MAX_SAFE_INTEGER) as Record<string, unknown>
    expect(section).toBeDefined()
    expect(keysIn(section)).toBeLessThanOrEqual(SECTION_LIMITS.keys)
    expect(bytesOf(section)).toBeLessThanOrEqual(SECTION_LIMITS.bytes)
    expect(section).toMatchObject({ key: 'kept', plainLeft: false, storage: { batch: 'usable' }, chosen: 'builtin', lastCheck: 'unreachable', chainCalls: { sendRawTransaction: expect.any(Object), other: expect.any(Object) } })
    droppedInOrder(section)
  })

  it('states the node chosen while it is the person\'s own, and the browser\'s node once the page has counted, and says nothing of it before', () => {
    const named = (chosen: string, told: OwnNodeCountsReading | undefined): unknown => {
      clearReportSections()
      createSwarmSection({ plainLeft: () => false, batch: () => 'usable', chosen: () => chosen, counts: () => told }).install('swarm')
      return packageSections()['swarm']?.['chosen']
    }
    expect(named('builtin', undefined)).toBeUndefined()
    expect(named('own', undefined)).toBe('own')
    expect(named('builtin', reading({}))).toBe('builtin')
    expect(named('other', reading({}))).toBeUndefined()
  })
})
