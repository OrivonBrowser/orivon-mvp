import { describe, expect, it } from 'vitest'
import { filterMatcher, parseFilters } from '../../../trust/score-filters.js'
import { blockedByLists, createBlockCounts } from '../score-filter-enforcer.js'
import type { FilterRequest } from '../score-filter-enforcer.js'

const read = parseFilters({ standard: 'orivon-web3-score/1', subject: 'filters', updated: '2026-10-20', rules: [
  { match: 'host-suffix', value: 'tracker.example', kind: 'tracker' },
  { match: 'url-prefix', value: 'https://cdn.example/ads/', kind: 'ad' }
] })
const matcher = filterMatcher(read.kind === 'ok' ? [read.filters] : [])

const request = (over: Partial<FilterRequest> = {}): FilterRequest => ({ url: 'https://pixel.tracker.example/p.gif', resourceType: 'image', fromPage: true, ...over })

describe('blockedByLists: which requests a block list cancels', () => {
  it('cancels a subresource a rule matches, whatever its kind', () => {
    for (const resourceType of ['script', 'image', 'stylesheet', 'font', 'xhr', 'ping', 'media', 'subFrame', 'webSocket', 'other']) {
      expect(blockedByLists(request({ resourceType }), matcher), resourceType).toBe(true)
    }
    expect(blockedByLists(request({ url: 'https://cdn.example/ads/banner.js', resourceType: 'script' }), matcher)).toBe(true)
    expect(blockedByLists(request({ url: 'wss://live.tracker.example/socket', resourceType: 'webSocket' }), matcher)).toBe(true)
  })

  it('never cancels a main frame, so a site a list names still opens', () => {
    expect(blockedByLists(request({ url: 'https://tracker.example/', resourceType: 'mainFrame' }), matcher)).toBe(false)
    expect(blockedByLists(request({ url: 'https://cdn.example/ads/', resourceType: 'mainFrame' }), matcher)).toBe(false)
  })

  it('leaves a request no rule matches', () => {
    expect(blockedByLists(request({ url: 'https://static.example/lib.js', resourceType: 'script' }), matcher)).toBe(false)
    expect(blockedByLists(request({ url: 'https://cdn.example/lib.js', resourceType: 'script' }), matcher)).toBe(false)
  })

  it('leaves a request the browser made for itself, which no page started', () => {
    expect(blockedByLists(request({ fromPage: false, resourceType: 'other' }), matcher)).toBe(false)
  })

  it('cancels what a website asked for with no tab behind it, as its service worker does', () => {
    expect(blockedByLists(request({ fromPage: false, initiatorOrigin: 'https://news.example' }), matcher)).toBe(true)
    expect(blockedByLists(request({ fromPage: false, initiatorOrigin: 'http://127.0.0.1:8080' }), matcher)).toBe(true)
  })

  it('leaves a request with no tab whose initiator is no website', () => {
    for (const initiatorOrigin of ['null', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', 'orivon://settings', '']) {
      expect(blockedByLists(request({ fromPage: false, initiatorOrigin }), matcher), initiatorOrigin).toBe(false)
    }
  })

  it('leaves a request an extension made, and cancels the same request a page made', () => {
    expect(blockedByLists(request({ initiatorOrigin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' }), matcher)).toBe(false)
    expect(blockedByLists(request({ initiatorOrigin: 'https://news.example' }), matcher)).toBe(true)
  })

  it('leaves an address that is not the web\'s', () => {
    expect(blockedByLists(request({ url: 'data:text/plain,tracker.example' }), matcher)).toBe(false)
    expect(blockedByLists(request({ url: 'orivon://tracker.example/x' }), matcher)).toBe(false)
  })
})

describe('createBlockCounts: what was cancelled for each page', () => {
  it('counts for the page it was cancelled for and no other, and starts again with a new document', () => {
    const counts = createBlockCounts()
    const [a, b] = [{}, {}]
    counts.add(a)
    counts.add(a)
    counts.add(b)
    expect(counts.of(a)).toBe(2)
    expect(counts.of(b)).toBe(1)
    counts.reset(a)
    expect(counts.of(a)).toBe(0)
    expect(counts.of(b)).toBe(1)
  })

  it('counts nothing for a page it does not know, or none', () => {
    const counts = createBlockCounts()
    expect(counts.of({})).toBe(0)
    expect(counts.of(undefined)).toBe(0)
  })
})
