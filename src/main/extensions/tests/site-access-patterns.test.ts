import { describe, expect, it } from 'vitest'
import { normalizePrefs } from '../extension-prefs.js'
import { intersectPatterns, limitPatterns, MAX_SITES, normalizeSite, siteLimitOf } from '../site-access-patterns.js'

describe('intersectPatterns', () => {
  const table: ReadonlyArray<readonly [string, string, string | undefined]> = [
    // schemes
    ['https://a.example/*', 'https://a.example/*', 'https://a.example/*'],
    ['*://a.example/*', 'https://a.example/*', 'https://a.example/*'],
    ['https://a.example/*', '*://a.example/*', 'https://a.example/*'],
    ['http://a.example/*', 'https://a.example/*', undefined],
    ['*://a.example/*', '*://a.example/*', '*://a.example/*'],
    ['ftp://a.example/*', '*://a.example/*', undefined],
    ['file:///*', '*://a.example/*', undefined],
    // all_urls
    ['<all_urls>', 'https://a.example/*', 'https://a.example/*'],
    ['https://a.example/*', '<all_urls>', 'https://a.example/*'],
    ['<all_urls>', '*://a.example/*', '*://a.example/*'],
    ['<all_urls>', '<all_urls>', '<all_urls>'],
    ['<all_urls>', 'file:///*', undefined],
    ['<all_urls>', 'ftp://a.example/*', 'ftp://a.example/*'],
    // hosts
    ['*://*/*', '*://a.example/*', '*://a.example/*'],
    ['*://*.example/*', '*://a.example/*', '*://a.example/*'],
    ['*://*.example/*', '*://example/*', '*://example/*'],
    ['*://*.example/*', '*://b.a.example/*', '*://b.a.example/*'],
    ['*://*.example/*', '*://other/*', undefined],
    ['*://*.example/*', '*://notexample/*', undefined],
    ['*://a.example/*', '*://b.example/*', undefined],
    ['*://A.Example/*', '*://a.example/*', '*://a.example/*'],
    ['*://*.example/*', '*://*.a.example/*', '*://*.a.example/*'],
    ['*://*.a.example/*', '*://*.example/*', '*://*.a.example/*'],
    ['*://*.a.example/*', '*://*.b.example/*', undefined],
    ['*://localhost:3000/*', '*://localhost/*', undefined],
    // paths
    ['https://a.example/*', 'https://a.example/app/*', 'https://a.example/app/*'],
    ['https://a.example/app/*', 'https://a.example/*', 'https://a.example/app/*'],
    ['https://a.example/app/*', 'https://a.example/app/v1/*', 'https://a.example/app/v1/*'],
    ['https://a.example/app/*', 'https://a.example/other/*', undefined],
    ['https://a.example/app', 'https://a.example/app', 'https://a.example/app'],
    ['https://a.example/app', 'https://a.example/app*', 'https://a.example/app'],
    ['https://a.example/app', 'https://a.example/other*', undefined],
    ['https://a.example/api/*', 'https://a.example/api/v1/*/x', 'https://a.example/api/v1/*/x'],
    // two path globs with inner wildcards and no cover between them: nothing, never a guess
    ['https://a.example/a*b', 'https://a.example/*c', undefined],
    // a pattern that does not parse
    ['not a pattern', 'https://a.example/*', undefined],
    ['https://a.example/*', '', undefined]
  ]
  it.each(table)('%s with %s -> %s', (a, b, expected) => {
    expect(intersectPatterns(a, b)).toBe(expected)
  })

  it('is symmetric in what it leaves', () => {
    for (const [a, b, expected] of table) expect(intersectPatterns(b, a) === undefined).toBe(expected === undefined)
  })
})

describe('limitPatterns', () => {
  it('keeps the part of each pattern a listed site covers, once', () => {
    expect(limitPatterns(['<all_urls>'], ['*://a.example/*', '*://b.example/*'])).toEqual(['*://a.example/*', '*://b.example/*'])
    expect(limitPatterns(['*://*.example/*', 'https://a.example/*'], ['*://a.example/*'])).toEqual(['*://a.example/*', 'https://a.example/*'])
    expect(limitPatterns(['https://a.example/x/*'], ['*://a.example/*'])).toEqual(['https://a.example/x/*'])
  })

  it('leaves nothing for a pattern outside every listed site, and for an empty list', () => {
    expect(limitPatterns(['https://c.example/*'], ['*://a.example/*'])).toEqual([])
    expect(limitPatterns(['<all_urls>'], [])).toEqual([])
  })
})

describe('normalizeSite', () => {
  it.each([
    ['example.com', '*://example.com/*'],
    ['  Example.COM  ', '*://example.com/*'],
    ['*.example.com', '*://*.example.com/*'],
    ['[*.]example.com', '*://*.example.com/*'],
    ['example.com/', '*://example.com/*'],
    ['https://example.com', 'https://example.com/*'],
    ['https://example.com/', 'https://example.com/*'],
    ['http://example.com/some/page?x=1', 'http://example.com/*'],
    ['https://example.com/app/*', 'https://example.com/app/*'],
    ['*://example.com/*', '*://example.com/*'],
    ['https://*.example.com/*', 'https://*.example.com/*'],
    ['localhost', '*://localhost/*'],
    ['127.0.0.1', '*://127.0.0.1/*']
  ])('%s -> %s', (input, expected) => {
    expect(normalizeSite(input)).toBe(expected)
  })

  it.each([
    '', '   ', '*', '*.com', '*.eth', '*.co.uk', 'https://*.org/*', '*.localhost', '<all_urls>', '*://*/*', '*.', 'https://', 'ftp://example.com/*', 'file:///etc/passwd',
    'chrome-extension://abc/*', 'example.com:8080', 'https://example.com:8080/*', 'exa mple.com', 'a*b.example.com',
    '[::1]', 'https://[::1]/*', 'example.com/a b', '*.*.example.com', '..example.com', `${'a'.repeat(300)}.com`
  ])('refuses %j', (input) => {
    expect(normalizeSite(input)).toBeUndefined()
  })

  it('keeps the limit on how many sites one extension can list', () => {
    expect(MAX_SITES).toBeGreaterThan(0)
  })
})

describe('siteLimitOf', () => {
  it('is no limit for all sites', () => {
    expect(siteLimitOf(normalizePrefs({}).siteAccess)).toBeUndefined()
    expect(siteLimitOf(normalizePrefs({ siteAccess: { mode: 'all', sites: ['*://a.example/*'] } }).siteAccess)).toBeUndefined()
  })

  it('is the listed sites for "sites", and for a stored "click", which nothing here can grant', () => {
    expect(siteLimitOf(normalizePrefs({ siteAccess: { mode: 'sites', sites: ['*://a.example/*'] } }).siteAccess)).toEqual(['*://a.example/*'])
    expect(siteLimitOf(normalizePrefs({ siteAccess: { mode: 'click', sites: ['*://a.example/*'] } }).siteAccess)).toEqual(['*://a.example/*'])
  })

  it('drops a stored entry that is not a site, so a hand-edited file cannot widen the limit', () => {
    expect(siteLimitOf(normalizePrefs({ siteAccess: { mode: 'sites', sites: ['<all_urls>', '*://*/*', 'not a site', '*://a.example/*'] } }).siteAccess)).toEqual(['*://a.example/*'])
  })
})
