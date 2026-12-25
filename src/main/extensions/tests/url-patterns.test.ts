import { describe, expect, it, vi } from 'vitest'

// The address patterns of chrome.tabs.query and of context menu items are read as match patterns.
vi.mock('electron', () => ({ BaseWindow: {}, BrowserWindow: {}, nativeImage: {} }))

const { matchesPattern, setUrlPatternMatcher } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/common.js')
const { matchesExtensionUrlPattern } = await import('../url-pattern.js')

setUrlPatternMatcher(matchesExtensionUrlPattern)

describe('matchesPattern', () => {
  it.each([
    ['*://*.github.com/*', 'https://github.com/a'],
    ['*://*.github.com/*', 'https://gist.github.com/a'],
    ['http://localhost:3000/*', 'http://localhost:3000/'],
    ['http://localhost/*', 'http://localhost:3000/'],
    ['https://example.com/page', 'https://example.com/page#part'],
    ['<all_urls>', 'chrome-extension://abc/page.html'],
    ['about:blank', 'about:blank'],
    ['https://example.com*', 'https://example.com/']
  ])('%s covers %s', (pattern, url) => {
    expect(matchesPattern(pattern, url)).toBe(true)
  })

  it.each([
    ['*://*.example.com/*', 'https://other.test/?u=www.example.com/'],
    ['*://*.example.com/*', 'https://notexample.com/'],
    ['http://localhost:3000/*', 'http://localhost:4000/']
  ])('%s does not cover %s', (pattern, url) => {
    expect(matchesPattern(pattern, url)).toBe(false)
  })
})
