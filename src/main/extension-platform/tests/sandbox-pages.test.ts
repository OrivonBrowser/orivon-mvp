// Which addresses a manifest's `sandbox.pages` covers.
import { describe, expect, it } from 'vitest'
import { isSandboxPageUrl } from '../sandbox-pages.js'

const EXT_ID = 'a'.repeat(32)

describe('isSandboxPageUrl', () => {
  it('matches an exact page name', () => {
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}/sandbox.html`)).toBe(true)
  })

  it('matches a glob pattern the way Chrome\'s own sandbox.pages grammar does', () => {
    expect(isSandboxPageUrl(['sandbox/*.html'], `chrome-extension://${EXT_ID}/sandbox/one.html`)).toBe(true)
    expect(isSandboxPageUrl(['sandbox/*.html'], `chrome-extension://${EXT_ID}/other/one.html`)).toBe(false)
  })

  it('does not match a page not declared', () => {
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}/popup.html`)).toBe(false)
  })

  it('is false for an undefined or empty pages list', () => {
    expect(isSandboxPageUrl(undefined, `chrome-extension://${EXT_ID}/sandbox.html`)).toBe(false)
    expect(isSandboxPageUrl([], `chrome-extension://${EXT_ID}/sandbox.html`)).toBe(false)
  })

  it('is false for a malformed URL, rather than throwing', () => {
    expect(isSandboxPageUrl(['sandbox.html'], 'not a url')).toBe(false)
  })

  it('strips a leading slash from a manifest entry, the way Chrome treats "/sandbox.html" and "sandbox.html" as the same page', () => {
    expect(isSandboxPageUrl(['/sandbox.html'], `chrome-extension://${EXT_ID}/sandbox.html`)).toBe(true)
  })

  it('percent-decodes the URL pathname before matching', () => {
    expect(isSandboxPageUrl(['sandbox page.html'], `chrome-extension://${EXT_ID}/sandbox%20page.html`)).toBe(true)
  })

  it('is false for a pathname with a malformed percent-sequence, rather than comparing it encoded', () => {
    expect(isSandboxPageUrl(['sandbox.html%'], `chrome-extension://${EXT_ID}/sandbox.html%`)).toBe(false)
  })

  it('matches a many-star pattern against a long near-miss string in linear time, not exponential (ReDoS)', () => {
    // The classic catastrophic-backtracking shape for the OLD
    // regex-based matcher this replaces: `^a.*a.*a.*a.*a.*a.*a.*a.*b$`
    // against a long run of 'a's with no trailing 'b' forces a regex
    // engine to try every possible split point for every star before
    // giving up. 8 stars, at MAX_STARS_PER_PATTERN -- exercises the real
    // linear matcher, not the cap's own short-circuit above it.
    const pattern = 'a*'.repeat(8) + 'b'
    const pathname = 'a'.repeat(5000)
    const url = `chrome-extension://${EXT_ID}/${pathname}`

    const started = Date.now()
    const result = isSandboxPageUrl([pattern], url)
    const elapsed = Date.now() - started

    expect(result).toBe(false)
    expect(elapsed).toBeLessThan(200)
  })

  it('matches a pattern with many stars just fine -- the matcher is linear, so there is no star cap', () => {
    const manyStars = 'a*'.repeat(20) + 'b'
    expect(isSandboxPageUrl([manyStars], `chrome-extension://${EXT_ID}/${'a'.repeat(50)}b`)).toBe(true)
  })

  it('never silently skips a declared page past some count, however long the pages list', () => {
    const pages = Array.from({ length: 250 }, (_, i) => `page-${String(i)}.html`)
    pages.push('sandbox.html') // entry 250 -- would have been past the old 200-entry cap
    expect(isSandboxPageUrl(pages, `chrome-extension://${EXT_ID}/sandbox.html`)).toBe(true)
    expect(isSandboxPageUrl(pages, `chrome-extension://${EXT_ID}/page-0.html`)).toBe(true)
  })

  it('strips ALL leading slashes and backslashes, the way Chromium\'s ExtensionURLToRelativeFilePath does before serving the file, not just the first', () => {
    // chrome-extension://<id>//sandbox.html and .../\sandbox.html: Electron
    // (like Chromium) still serves the real sandbox.html for either --
    // stripping only one leading separator left the pathname here as
    // "/sandbox.html", which never equals the manifest's "sandbox.html"
    // pattern, so the real sandboxed page silently got no CSP and no
    // router refusal at all.
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}//sandbox.html`)).toBe(true)
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}///sandbox.html`)).toBe(true)
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}/\\sandbox.html`)).toBe(true)
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}/\\/\\sandbox.html`)).toBe(true)
  })

  it('reads a doubled separator inside the path as one, in the address and in the manifest entry', () => {
    expect(isSandboxPageUrl(['sandbox/page.html'], `chrome-extension://${EXT_ID}/sandbox//page.html`)).toBe(true)
    expect(isSandboxPageUrl(['sandbox//page.html'], `chrome-extension://${EXT_ID}/sandbox/page.html`)).toBe(true)
    expect(isSandboxPageUrl(['sandbox/page.html'], `chrome-extension://${EXT_ID}/sandbox%2F%2Fpage.html`)).toBe(true)
    expect(isSandboxPageUrl(['sandbox/page.html'], `chrome-extension://${EXT_ID}/sandboxpage.html`)).toBe(false)
  })

  it('a manifest entry with its own extra leading slashes/backslashes still matches (symmetrical stripping)', () => {
    expect(isSandboxPageUrl(['//sandbox.html'], `chrome-extension://${EXT_ID}/sandbox.html`)).toBe(true)
  })

  it('a dot-segment in the URL still matches -- the URL parser itself already collapses "/./" before this function ever sees it', () => {
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}/./sandbox.html`)).toBe(true)
  })

  it('matches case-insensitively on win32 and darwin, whose filesystems would still serve the real file for a differently-cased request', () => {
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}/SANDBOX.html`, 'win32')).toBe(true)
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}/SANDBOX.html`, 'darwin')).toBe(true)
  })

  it('stays case-sensitive on linux, whose filesystem would 404 a differently-cased request rather than serve the real file', () => {
    expect(isSandboxPageUrl(['sandbox.html'], `chrome-extension://${EXT_ID}/SANDBOX.html`, 'linux')).toBe(false)
  })
})

describe('the pieces between stars', () => {
  it('must not overlap, and must come in order', () => {
    const at = (path: string): string => `chrome-extension://${EXT_ID}/${path}`
    expect(isSandboxPageUrl(['ab*ba'], at('aba'))).toBe(false)
    expect(isSandboxPageUrl(['ab*ba'], at('abba'))).toBe(true)
    expect(isSandboxPageUrl(['*x*y*'], at('yx'))).toBe(false)
    expect(isSandboxPageUrl(['*x*y*'], at('axbyc'))).toBe(true)
    expect(isSandboxPageUrl(['*'], at('any/page.html'))).toBe(true)
  })
})
