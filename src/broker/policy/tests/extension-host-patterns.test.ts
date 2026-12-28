import { describe, expect, it } from 'vitest'
import { matchesAnyHostPattern, matchesHostPattern } from '../extension-host-patterns.js'

describe('matchesHostPattern', () => {
  it('matches <all_urls> against any http(s)/ftp URL, never a file:// one', () => {
    expect(matchesHostPattern('<all_urls>', 'https://a.example/path')).toBe(true)
    expect(matchesHostPattern('<all_urls>', 'http://a.example/')).toBe(true)
    expect(matchesHostPattern('<all_urls>', 'ftp://a.example/')).toBe(true)
    expect(matchesHostPattern('<all_urls>', 'file:///etc/passwd')).toBe(false)
  })

  it('a * scheme matches http and https only', () => {
    expect(matchesHostPattern('*://a.example/*', 'https://a.example/x')).toBe(true)
    expect(matchesHostPattern('*://a.example/*', 'http://a.example/x')).toBe(true)
    expect(matchesHostPattern('*://a.example/*', 'ftp://a.example/x')).toBe(false)
  })

  it('a literal scheme matches only that scheme', () => {
    expect(matchesHostPattern('https://a.example/*', 'http://a.example/x')).toBe(false)
    expect(matchesHostPattern('https://a.example/*', 'https://a.example/x')).toBe(true)
  })

  it('a *. host wildcard matches the host itself and every subdomain, never a different host', () => {
    expect(matchesHostPattern('https://*.example.com/*', 'https://example.com/x')).toBe(true)
    expect(matchesHostPattern('https://*.example.com/*', 'https://mail.example.com/x')).toBe(true)
    expect(matchesHostPattern('https://*.example.com/*', 'https://a.b.example.com/x')).toBe(true)
    expect(matchesHostPattern('https://*.example.com/*', 'https://evilexample.com/x')).toBe(false)
    expect(matchesHostPattern('https://*.example.com/*', 'https://example.com.evil.test/x')).toBe(false)
  })

  it('a bare * host matches every host', () => {
    expect(matchesHostPattern('https://*/*', 'https://anything.example/x')).toBe(true)
  })

  it('an exact host matches only that host, case-insensitively', () => {
    expect(matchesHostPattern('https://a.example/*', 'https://a.example/x')).toBe(true)
    expect(matchesHostPattern('https://a.example/*', 'https://A.EXAMPLE/x')).toBe(true)
    expect(matchesHostPattern('https://a.example/*', 'https://b.example/x')).toBe(false)
  })

  it('a path glob matches a prefix, never a different path when the pattern has no trailing *', () => {
    expect(matchesHostPattern('https://a.example/foo/*', 'https://a.example/foo/bar')).toBe(true)
    expect(matchesHostPattern('https://a.example/foo', 'https://a.example/foo')).toBe(true)
    expect(matchesHostPattern('https://a.example/foo', 'https://a.example/foobar')).toBe(false)
  })

  it('refuses an unparsable pattern or URL rather than guessing', () => {
    expect(matchesHostPattern('not-a-pattern', 'https://a.example/x')).toBe(false)
    expect(matchesHostPattern('https://a.example/*', 'not-a-url')).toBe(false)
  })

  it('a literal ? in the path matches the query-string separator literally, never as a regex quantifier', () => {
    expect(matchesHostPattern('https://a.example/api?*', 'https://a.example/api?foo=bar')).toBe(true)
    expect(matchesHostPattern('https://a.example/api?*', 'https://a.example/api')).toBe(false)
    expect(matchesHostPattern('https://a.example/api?*', 'https://a.example/apfoo')).toBe(false)
    expect(matchesHostPattern('https://a.example/api?*', 'https://a.example/apiXfoo')).toBe(false)
  })

  it('matches a many-`*` path pattern against a long path in a few milliseconds, not seconds', () => {
    const pattern = '/*a*a*a*a*a*a*b'
    const path = `/${'a'.repeat(99)}c` // never ends in "b": the worst case, no early exit on a match
    const startedAt = performance.now()
    expect(matchesHostPattern(`https://a.example${pattern}`, `https://a.example${path}`)).toBe(false)
    expect(performance.now() - startedAt).toBeLessThan(200)
  })
})

describe('explicit schemes', () => {
  it('never reach the shell\'s own pages, however they are spelled', () => {
    const dashboard = 'orivon-shell://renderer/newtab/index.html'
    for (const pattern of ['orivon-shell://*/*', 'orivon-shell://renderer/*', '<all_urls>', '*://*/*']) {
      expect(matchesHostPattern(pattern, dashboard)).toBe(false)
    }
    for (const pattern of ['orivon://*/*', 'orivon://settings/*']) {
      expect(matchesHostPattern(pattern, 'orivon://settings/')).toBe(false)
    }
  })

  it('name only the schemes of Chrome\'s grammar and an extension\'s own pages', () => {
    expect(matchesHostPattern('chrome-extension://abc/*', 'chrome-extension://abc/x')).toBe(true)
    for (const [pattern, url] of [['data:///*', 'data:text/html,a'], ['blob://*/*', 'blob:https://a.example/1'], ['chrome://*/*', 'chrome://gpu/'], ['devtools://*/*', 'devtools://devtools/x']]) {
      expect(matchesHostPattern(pattern as string, url as string), pattern).toBe(false)
    }
  })

  it('still name ws, wss, ftp, http and https', () => {
    expect(matchesHostPattern('ws://a.example/*', 'ws://a.example/x')).toBe(true)
    expect(matchesHostPattern('wss://a.example/*', 'wss://a.example/x')).toBe(true)
    expect(matchesHostPattern('ftp://a.example/*', 'ftp://a.example/x')).toBe(true)
    expect(matchesHostPattern('http://a.example/*', 'http://a.example/x')).toBe(true)
    expect(matchesHostPattern('https://a.example/*', 'https://a.example/x')).toBe(true)
  })
})

describe('matchesAnyHostPattern', () => {
  it('is true when any one pattern in the set matches', () => {
    expect(matchesAnyHostPattern(['https://b.example/*', 'https://a.example/*'], 'https://a.example/x')).toBe(true)
  })

  it('is false when the set is empty or none match', () => {
    expect(matchesAnyHostPattern([], 'https://a.example/x')).toBe(false)
    expect(matchesAnyHostPattern(['https://b.example/*'], 'https://a.example/x')).toBe(false)
  })
})

describe('matchesHostPattern -- a port in the pattern', () => {
  it('reads a bare wildcard host with any port as every host', () => {
    expect(matchesHostPattern('https://*:443/*', 'https://a.example/x')).toBe(true)
    expect(matchesHostPattern('*://*:*/*', 'http://a.example:8080/')).toBe(true)
  })

  it('matches the named port, counting the scheme default, and no other', () => {
    expect(matchesHostPattern('http://localhost:3000/*', 'http://localhost:3000/app')).toBe(true)
    expect(matchesHostPattern('http://localhost:3000/*', 'http://localhost:3001/app')).toBe(false)
    expect(matchesHostPattern('https://*:443/*', 'https://a.example:8443/')).toBe(false)
    expect(matchesHostPattern('https://a.example:443/*', 'https://a.example/')).toBe(true)
    expect(matchesHostPattern('http://[::1]:8080/*', 'http://[::1]:8080/')).toBe(true)
    expect(matchesHostPattern('http://a.example/*', 'http://a.example:8080/')).toBe(true)
    expect(matchesHostPattern('http://localhost:*/*', 'http://localhost:3000/')).toBe(true)
    expect(matchesHostPattern('https://*.example.com:443/*', 'https://a.example.com/')).toBe(true)
  })
})
