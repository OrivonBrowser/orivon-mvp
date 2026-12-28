import { describe, expect, it, vi } from 'vitest'
import { MAX_REPORT_KEYS } from '../../../../integrations/host-offer-wire.js'
import { FEED_OUTCOMES } from '../../publisher/stats.js'
import { SwarmPublishStats } from '../../publisher/stats.js'
import { feedCountsOfReport, feedReportOf, tellFeedCounts } from '../feed-report.js'

describe('the feeds\' counts the page tells for the report', () => {
  it('is flat scalars of the closed words, none counts left out, and within the report door\'s keys even when every outcome was counted', () => {
    const every = Object.fromEntries(FEED_OUTCOMES.map((outcome) => [outcome, 3]))
    const report = feedReportOf(every, every, 7)
    expect(Object.keys(report).length).toBeLessThanOrEqual(MAX_REPORT_KEYS)
    expect(Object.values(report).every((value) => typeof value === 'number')).toBe(true)
    expect(feedReportOf({ done: 1, failed: 0 }, {}, 7)).toEqual({ 'feed.counts': 1, 'feed.page': 7, 'feed.create.done': 1 })
  })

  it('is read back by kind and outcome with the load that counted, and is none of the counts\' reports when it is not marked', () => {
    expect(feedCountsOfReport(feedReportOf({ done: 2 }, { bounded: 1 }, 9))).toEqual({ counts: { create: { done: 2 }, update: { bounded: 1 } }, page: 9 })
    expect(feedCountsOfReport({ 'feed.create.done': 2 })).toBeUndefined()
    expect(feedCountsOfReport({ 'feed.counts': 1, 'feed.create.done': 2 })).toEqual({ counts: { create: { done: 2 }, update: {} }, page: undefined })
  })

  it('is told after each feed making and update the page counts, carrying no owner, topic, reference or label', async () => {
    const post = vi.fn(async () => new Response('{}'))
    const stats = new SwarmPublishStats(() => {}, () => 'builtin', () => undefined, () => { const { feedCreates, feedUpdates } = stats.reading(); tellFeedCounts(feedCreates, feedUpdates, post as unknown as typeof fetch) })
    stats.feedMade('done')
    stats.feedUpdated('bounded')
    expect(post).toHaveBeenCalledTimes(2)
    const last = JSON.parse((post.mock.calls[1] as unknown as [string, { body: string }])[1].body) as { report: Record<string, unknown> }
    expect(last.report).toMatchObject({ 'feed.counts': 1, 'feed.create.done': 1, 'feed.update.bounded': 1 })
    expect(Object.keys(last.report).every((key) => /^feed\.(counts|page|create\.[a-z-]+|update\.[a-z-]+)$/.test(key))).toBe(true)
  })
})
