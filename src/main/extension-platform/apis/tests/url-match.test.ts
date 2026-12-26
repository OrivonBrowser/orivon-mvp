import { beforeAll, describe, expect, it, vi } from 'vitest'

// The patterns of `tabs.query`: match patterns where one is one, else globs.
vi.mock('electron', () => ({ session: {} }))

const { globMatches, urlPatternMatches } = await import('../url-match.js')
const { setExtensionPolicy } = await import('../../policy.js')
const { matchesExtensionUrlPattern } = await import('../../../extensions/url-pattern.js')

beforeAll(() => { setExtensionPolicy({ matchesPattern: matchesExtensionUrlPattern }) })

describe('urlPatternMatches', () => {
  it.each([
    ['*://*.github.com/*', 'https://github.com/a'],
    ['*://*.github.com/*', 'https://gist.github.com/a'],
    ['http://localhost:3000/*', 'http://localhost:3000/'],
    ['http://localhost/*', 'http://localhost:3000/'],
    ['https://example.com/page', 'https://example.com/page#part'],
    ['<all_urls>', 'chrome-extension://abc/page.html'],
    ['about:blank', 'about:blank'],
    ['https://example.com*', 'https://example.com/'],
    ['https://example.com/(x)+[y]', 'https://example.com/(x)+[y]']
  ])('%s covers %s', (pattern, url) => {
    expect(urlPatternMatches(pattern, url)).toBe(true)
  })

  it.each([
    ['*://*.example.com/*', 'https://other.test/?u=www.example.com/'],
    ['*://*.example.com/*', 'https://notexample.com/'],
    ['http://localhost:3000/*', 'http://localhost:4000/']
  ])('%s does not cover %s', (pattern, url) => {
    expect(urlPatternMatches(pattern, url)).toBe(false)
  })
})

describe('globMatches', () => {
  it('reads * as any run, the rest as written, over the whole text', () => {
    expect(globMatches('*Inbox*', 'Inbox (3) - Mail')).toBe(true)
    expect(globMatches('Inbox', 'Inbox (3) - Mail')).toBe(false)
    expect(globMatches('a.b', 'aXb')).toBe(false)
    expect(globMatches('a*b', 'a\nb')).toBe(true)
    expect(globMatches('ab*ab', 'ab')).toBe(false)
    expect(globMatches('a*b*c', 'abbc')).toBe(true)
    expect(globMatches('*b*b', 'ab')).toBe(false)
    expect(globMatches('**', '')).toBe(true)
  })

  it('answers a pattern built to backtrack at once', () => {
    const started = performance.now()
    expect(globMatches('*a'.repeat(10) + '*b', 'https://example.com/' + 'a'.repeat(5000))).toBe(false)
    expect(performance.now() - started).toBeLessThan(50)
  })
})
