import { describe, expect, it } from 'vitest'
import { acceptLanguages, chromeBrands, chromeUserAgent, clientHintHeaders, withClientHints } from '../user-agent.js'

describe('chromeUserAgent -- what every tab reports itself as', () => {
  it('is the plain Chrome string for Linux, with the reduced x.0.0.0 version Chrome itself sends', () => {
    expect(chromeUserAgent('152.0.7977.54', 'linux')).toBe(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
    )
  })

  it('uses the frozen platform tokens Chrome reports on Windows and macOS', () => {
    expect(chromeUserAgent('152.0.7977.54', 'win32')).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
    )
    expect(chromeUserAgent('152.0.7977.54', 'darwin')).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
    )
  })

  it('carries no Electron or orivon token, which is what is-electron checks and sign-in pages look for', () => {
    for (const platform of ['linux', 'win32', 'darwin', 'freebsd'] as const) {
      const ua = chromeUserAgent('152.0.7977.54', platform)
      expect(ua).not.toMatch(/electron/i)
      expect(ua).not.toMatch(/orivon/i)
    }
  })

  it('follows the Chromium it runs on, so it can never claim a Chrome older or newer than the engine', () => {
    expect(chromeUserAgent('160.1.2.3', 'linux')).toContain(' Chrome/160.0.0.0 ')
  })
})

describe('chromeBrands -- the list Chromium builds from its major version', () => {
  it('puts the made-up brand first on an even major, as 152 does', () => {
    expect(chromeBrands('152.0.7977.54')).toEqual([{ brand: 'Not?A_Brand', version: '24' }, { brand: 'Chromium', version: '152' }])
  })

  it('puts Chromium first on an odd one, with the punctuation and version that major picks', () => {
    expect(chromeBrands('159.0.1.2')).toEqual([{ brand: 'Chromium', version: '159' }, { brand: 'Not/A)Brand', version: '8' }])
  })
})

describe('the client hints of a document request', () => {
  const hints = clientHintHeaders('152.0.7977.54', 'linux')
  const sent = (url: string, headers: Record<string, string> = { Accept: 'text/html' }): Record<string, string> => withClientHints(headers, url, hints)

  it('names the brands, a desktop and the system Chromium names', () => {
    expect(hints).toEqual({ 'sec-ch-ua': '"Not?A_Brand";v="24", "Chromium";v="152"', 'sec-ch-ua-mobile': '?0', 'sec-ch-ua-platform': '"Linux"' })
    expect(clientHintHeaders('152.0.0.0', 'win32')['sec-ch-ua-platform']).toBe('"Windows"')
    expect(clientHintHeaders('152.0.0.0', 'darwin')['sec-ch-ua-platform']).toBe('"macOS"')
  })

  it('goes ahead of the other headers, where Chromium sends it', () => {
    expect(Object.keys(sent('https://a.test/'))).toEqual(['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'Accept'])
  })

  it('goes to https and to this computer', () => {
    for (const url of ['https://example.com/', 'http://localhost:8080/', 'http://app.localhost/', 'http://127.0.0.1/a', 'http://[::1]:3000/']) {
      expect(sent(url), url).toEqual({ Accept: 'text/html', ...hints })
    }
  })

  it('goes to no plain http address elsewhere, and leaves the headers object as it was', () => {
    const headers = { Accept: 'text/html' }
    for (const url of ['http://example.com/', 'http://192.168.1.1/', 'http://localhost.example.com/', 'not a url']) expect(sent(url, headers), url).toBe(headers)
  })

  it('is taken off a request a redirect sent on to plain http, whatever the spelling', () => {
    expect(sent('http://example.com/', { Accept: 'text/html', 'Sec-CH-UA': 'x', 'sec-ch-ua-mobile': '?0', 'sec-ch-ua-platform': '"Linux"' })).toEqual({ Accept: 'text/html' })
  })

  it('replaces a value already there rather than sending two', () => {
    expect(sent('https://example.com/', { 'Sec-CH-UA': 'old' })).toEqual(hints)
  })
})

describe('acceptLanguages -- the list navigator.languages reads, each once', () => {
  it('drops the repeats of the system list, the locale first', () => {
    expect(acceptLanguages('en-GB', ['en-GB', 'en', 'en'])).toBe('en-GB,en')
    expect(acceptLanguages('en-US', ['en-US', 'en-US', 'en', 'en'])).toBe('en-US,en')
    expect(acceptLanguages('it', ['it-IT', 'it'])).toBe('it,it-IT')
  })

  it('leaves out an empty entry', () => {
    expect(acceptLanguages('', ['fr', ''])).toBe('fr')
  })
})
