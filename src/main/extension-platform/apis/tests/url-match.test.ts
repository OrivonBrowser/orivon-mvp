import { beforeAll, describe, expect, it, vi } from 'vitest'

// The patterns of `tabs.query`: match patterns where one is one, else globs.
vi.mock('electron', () => ({ session: {} }))

const { urlPatternMatches } = await import('../url-match.js')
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
