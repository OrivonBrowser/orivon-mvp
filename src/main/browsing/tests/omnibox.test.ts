import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { ADDRESSES } from '../../../protocols/address.js'
import { claimPackageSchemes } from '../../verifier/tests/package-claims.js'
import { NO_SEARCH_ENGINE, parseOmniboxInput, sanitizeDirectUrl } from '../omnibox.js'
import { fillTemplate } from '../search-engines.js'
import { NAME_FORMS } from '../../../protocols/name-forms.js'

/** The search the caller hands in: an address that carries the query as a search box submits it. */
const searchAt = (query: string): string => fillTemplate('https://search.test/?q=%s', query)

// Security-critical: the four rows under "dangerous schemes never navigate"
// are what stop the address bar from being a script-injection or local-file
// disclosure vector. Everything else is ordinary usability.
describe('parseOmniboxInput', () => {
  describe('a leading question mark', () => {
    const search = (query: string): string => `https://search.test/?q=${encodeURIComponent(query)}`
    const parse = (text: string): ReturnType<typeof parseOmniboxInput> => parseOmniboxInput(text, () => false, search)

    it.each([['? cats', 'cats'], ['?cats', 'cats'], ['  ?  two words ', 'two words'], ['? example.com', 'example.com'], ['?javascript:alert(1)', 'javascript:alert(1)']])(
      'always searches for what follows: %j', (text, query) => {
        expect(parse(text)).toEqual({ kind: 'search', url: search(query) })
      }
    )

    it.each(['?', '?   ', ' ? '])('has nothing to search for in %j', (text) => {
      expect(parse(text)).toEqual({ kind: 'reject', reason: 'empty' })
    })

    it('leaves a question mark inside the text to the ordinary rules', () => {
      expect(parse('example.com/?q=1')).toEqual({ kind: 'url', url: 'https://example.com/?q=1' })
    })
  })

  it('a Web3 address with a space in its path or query is opened, never searched', () => {
    const release = claimPackageSchemes(IPFS_DECLARATION)
    try {
      expect(parseOmniboxInput('ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/My docs/a b.pdf?q=c d'))
        .toEqual({ kind: 'url', url: 'https://ipfs.orivon/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/My%20docs/a%20b.pdf?q=c%20d' })
      expect(parseOmniboxInput('ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG is what', () => false, searchAt).kind).toBe('search')
    } finally {
      release()
    }
  })

  it('a typed ipfs:// or ipns:// address loads from its scheme endpoint, whatever its case, while the package that serves them has its rows in the registry', () => {
    const release = claimPackageSchemes(IPFS_DECLARATION)
    try {
      expect(parseOmniboxInput('  IPFS://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi  ')).toEqual({ kind: 'url', url: 'https://ipfs.orivon/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/' })
      expect(parseOmniboxInput('ipns://k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834/docs#top')).toEqual({ kind: 'url', url: 'https://ipns.orivon/k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834/docs#top' })
    } finally {
      release()
    }
    // With no row claiming them the same text is not an address, so it is searched for.
    expect(parseOmniboxInput('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', () => false, searchAt)).toMatchObject({ kind: 'search' })
  })

  describe('recognised as a URL', () => {
    it('a bare domain gets https:// prepended', () => {
      expect(parseOmniboxInput('example.com')).toEqual({
        kind: 'url',
        url: 'https://example.com/'
      })
    })

    it('a full URL passes through', () => {
      expect(parseOmniboxInput('https://example.com/path?q=1')).toEqual({
        kind: 'url',
        url: 'https://example.com/path?q=1'
      })
    })

    it('an http URL is not upgraded to https', () => {
      expect(parseOmniboxInput('http://example.com')).toEqual({
        kind: 'url',
        url: 'http://example.com/'
      })
    })

    it('localhost with a port is a URL', () => {
      expect(parseOmniboxInput('localhost:3000')).toEqual({
        kind: 'url',
        url: 'http://localhost:3000/'
      })
    })

    it('a bare IPv4 literal is a URL', () => {
      expect(parseOmniboxInput('127.0.0.1')).toEqual({
        kind: 'url',
        url: 'https://127.0.0.1/'
      })
    })

    it('a bracketed IPv6 literal is a URL', () => {
      expect(parseOmniboxInput('[::1]:8080')).toEqual({
        kind: 'url',
        url: 'http://[::1]:8080/'
      })
    })

    it('an internationalised domain typed in its own letters is a URL, in punycode', () => {
      expect(parseOmniboxInput('münchen.de')).toEqual({ kind: 'url', url: 'https://xn--mnchen-3ya.de/' })
      expect(parseOmniboxInput('bücher.de/x')).toEqual({ kind: 'url', url: 'https://xn--bcher-kva.de/x' })
      expect(parseOmniboxInput('пример.рф').kind).toBe('url')
    })

    it('a one-word machine name with a port, a capitalised localhost and a bracketed IPv6 with a path are URLs', () => {
      expect(parseOmniboxInput('nas:5000')).toEqual({ kind: 'url', url: 'http://nas:5000/' })
      expect(parseOmniboxInput('LOCALHOST:3000')).toEqual({ kind: 'url', url: 'http://localhost:3000/' })
      expect(parseOmniboxInput('Localhost')).toEqual({ kind: 'url', url: 'https://localhost/' })
      expect(parseOmniboxInput('[::1]:8080/api')).toEqual({ kind: 'url', url: 'http://[::1]:8080/api' })
    })

    it('a word alone, a dotted word ending in a number and a decimal are searches, never a blank page or an IP address', () => {
      for (const text of ['nas', 'python3.12', 'v1.2', '3.14', '1.5', 'es2015.1']) {
        expect(parseOmniboxInput(text, () => false, (q) => `S:${q}`), text).toEqual({ kind: 'search', url: `S:${text}` })
      }
    })

    it('a punycode/IDN domain is a URL', () => {
      expect(parseOmniboxInput('xn--exmple-cua.com')).toEqual({
        kind: 'url',
        url: 'https://xn--exmple-cua.com/'
      })
    })

    // A `.eth` name is served by the verifier over https; only a
    // developer-mode name from orivon-ports' names file is plain http on
    // loopback, with no certificate to present.
    it('a bare .eth name defaults to https, where the verifier serves it', () => {
      expect(parseOmniboxInput('vitalik.eth')).toEqual({ kind: 'url', url: 'https://vitalik.eth/' })
      expect(parseOmniboxInput('app.ens.eth/path')).toEqual({ kind: 'url', url: 'https://app.ens.eth/path' })
    })

    it('a bare .og name defaults to https, where the verifier serves it', () => {
      expect(parseOmniboxInput('linagee.og')).toEqual({ kind: 'url', url: 'https://linagee.og/' })
      expect(parseOmniboxInput('app.linagee.og/path?a=1')).toEqual({ kind: 'url', url: 'https://app.linagee.og/path?a=1' })
    })

    it('a developer-mode .eth name defaults to http, case-insensitively', () => {
      const dev = (host: string): boolean => host === 'freetube.eth'
      expect(parseOmniboxInput('freetube.eth', dev)).toEqual({ kind: 'url', url: 'http://freetube.eth/' })
      expect(parseOmniboxInput('FreeTube.ETH', dev)).toEqual({ kind: 'url', url: 'http://freetube.eth/' })
      expect(parseOmniboxInput('vitalik.eth', dev)).toEqual({ kind: 'url', url: 'https://vitalik.eth/' })
    })

    it('an explicit https scheme on a .eth name is left alone, not downgraded', () => {
      expect(parseOmniboxInput('https://freetube.eth')).toEqual({
        kind: 'url',
        url: 'https://freetube.eth/'
      })
    })

    // No public certificate can cover a name outside the root zone, so a schemeless name under a domain found for a proxy opens over http.
    const FOUND = 'orivonexamplenameasktotheproxyxxxxxxxxxxxxxxxxxxxxxxx.tunnelled'
    const underFound = (host: string): boolean => host.endsWith('.tunnelled')
    const parseFound = (text: string): ReturnType<typeof parseOmniboxInput> => parseOmniboxInput(text, undefined, undefined, underFound)

    it('a bare name under a found domain defaults to http', () => {
      expect(parseFound(FOUND)).toEqual({ kind: 'url', url: `http://${FOUND}/` })
    })

    it('a name under a found domain with a path, query or fragment defaults to http and keeps them', () => {
      expect(parseFound(`${FOUND}/wiki/Main?x=1#top`)).toEqual({ kind: 'url', url: `http://${FOUND}/wiki/Main?x=1#top` })
    })

    it('a name under a found domain in capitals defaults to http, as the parser spells the host', () => {
      expect(parseFound(FOUND.toUpperCase())).toEqual({ kind: 'url', url: `http://${FOUND}/` })
      expect(parseFound(`${FOUND.toUpperCase()}/Page`)).toEqual({ kind: 'url', url: `http://${FOUND}/Page` })
    })

    it('a name under a found domain that names a port keeps it over http', () => {
      expect(parseFound(`${FOUND}:8080/x`)).toEqual({ kind: 'url', url: `http://${FOUND}:8080/x` })
    })

    it('an explicit https scheme on a name under a found domain is kept, not downgraded', () => {
      expect(parseFound(`https://${FOUND}`)).toEqual({ kind: 'url', url: `https://${FOUND}/` })
    })

    it('the host is what the found domain is asked about, never the path or the port', () => {
      const asked: string[] = []
      parseOmniboxInput(`${FOUND}:8080/x.eth?q=1`, undefined, undefined, (host) => { asked.push(host); return false })
      expect(asked).toEqual([FOUND])
    })

    it('a path ending in a found domain does not affect an ordinary domain\'s https default, nor does one with none found', () => {
      expect(parseFound('example.com/x.tunnelled')).toEqual({ kind: 'url', url: 'https://example.com/x.tunnelled' })
      expect(parseFound('tunnelled.example.com')).toEqual({ kind: 'url', url: 'https://tunnelled.example.com/' })
      expect(parseOmniboxInput(FOUND)).toEqual({ kind: 'url', url: `https://${FOUND}/` })
    })

    // The check is on the HOST portion only -- a path segment that happens
    // to end in .eth must not flip an ordinary domain's default scheme.
    it('a path ending in .eth does not affect an ordinary domain\'s https default', () => {
      expect(parseOmniboxInput('example.com/x.eth')).toEqual({
        kind: 'url',
        url: 'https://example.com/x.eth'
      })
    })

    it('leading/trailing whitespace is trimmed', () => {
      expect(parseOmniboxInput('  example.com  ')).toEqual({
        kind: 'url',
        url: 'https://example.com/'
      })
    })
  })

  describe('recognised as a search', () => {
    it('a phrase with spaces becomes a query to the search handed in', () => {
      expect(parseOmniboxInput('how do torrents work', () => false, searchAt)).toEqual({
        kind: 'search',
        url: 'https://search.test/?q=how+do+torrents+work'
      })
    })

    it('a single word that is not a domain becomes a search', () => {
      expect(parseOmniboxInput('torrents', () => false, searchAt)).toEqual({
        kind: 'search',
        url: 'https://search.test/?q=torrents'
      })
    })

    it('is rejected, not searched, while no engine is open to search with', () => {
      expect(parseOmniboxInput('how do torrents work')).toEqual({ kind: 'reject', reason: NO_SEARCH_ENGINE })
      expect(parseOmniboxInput('? cats', () => false, () => undefined)).toEqual({ kind: 'reject', reason: NO_SEARCH_ENGINE })
    })

    it('whitespace-only input is a search for nothing meaningful -> rejected, not searched', () => {
      // No query worth sending; reject rather than round-trip an empty search.
      expect(parseOmniboxInput('   ')).toEqual({
        kind: 'reject',
        reason: 'empty'
      })
    })

    it('special characters in a search phrase are query-encoded', () => {
      expect(parseOmniboxInput('c++ vs rust?', () => false, searchAt)).toEqual({
        kind: 'search',
        url: 'https://search.test/?q=c%2B%2B+vs+rust%3F'
      })
    })
  })

  describe('dangerous schemes never navigate — always reject', () => {
    it.each([
      'javascript:alert(1)',
      'javascript:void(document.cookie)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'file://C:/Windows/System32',
      'about:blank',
      'about:config'
    ])('rejects %s', (raw) => {
      const result = parseOmniboxInput(raw)
      expect(result.kind).toBe('reject')
    })

    // Case is a classic bypass vector for a naive prefix check -- lock this
    // down explicitly rather than relying on the schemes above happening to
    // be lowercase.
    it.each(['JAVASCRIPT:alert(1)', 'Data:text/html,x', 'FILE:///etc/passwd', 'About:blank'])(
      'rejects %s regardless of scheme case',
      (raw) => {
        expect(parseOmniboxInput(raw).kind).toBe('reject')
      }
    )
  })

  describe('edge cases', () => {
    it('empty string is rejected', () => {
      expect(parseOmniboxInput('')).toEqual({
        kind: 'reject',
        reason: 'empty'
      })
    })
  })
})

// sanitizeDirectUrl is for URL ARGUMENTS, not typed address-bar text --
// setWindowOpenHandler's `details.url` (a page asking to open a popup) and
// "open link in new tab" both hand over something that is already meant to
// be an absolute URL, never free text a user typed. It must NOT have
// parseOmniboxInput's search-fallback behaviour: plain text here is not a
// query to run, it is a caller (possibly a hostile page) that failed to
// supply a real URL, and the safe response is to reject, not guess.
describe('sanitizeDirectUrl', () => {
  it("an ipfs:// or ipns:// link becomes its scheme's https endpoint while the package that serves them has its rows in the registry, never an unknown scheme", () => {
    const release = claimPackageSchemes(IPFS_DECLARATION)
    try {
      expect(sanitizeDirectUrl('ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/a?b')).toBe('https://ipfs.orivon/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/a?b')
      expect(sanitizeDirectUrl('ipns://en.wikipedia-on-ipfs.org')).toBe('https://ipns.orivon/en.wikipedia-on-ipfs.org/')
      expect(sanitizeDirectUrl('magnet:?xt=urn:btih:abc')).toBeNull()
    } finally {
      release()
    }
    expect(sanitizeDirectUrl('ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/a?b')).toBeNull()
  })

  it('an absolute https URL passes through', () => {
    expect(sanitizeDirectUrl('https://example.com/path')).toBe('https://example.com/path')
  })

  it('an absolute http URL passes through', () => {
    expect(sanitizeDirectUrl('http://example.com/')).toBe('http://example.com/')
  })

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'about:blank'
  ])('rejects dangerous scheme %s -> null', (raw) => {
    expect(sanitizeDirectUrl(raw)).toBeNull()
  })

  it('plain text is rejected, NOT sent to search (unlike parseOmniboxInput)', () => {
    expect(sanitizeDirectUrl('some plain text, not a url')).toBeNull()
  })

  it('a bare domain with no scheme is rejected -- this function does not guess', () => {
    expect(sanitizeDirectUrl('example.com')).toBeNull()
  })

  it('empty string is rejected', () => {
    expect(sanitizeDirectUrl('')).toBeNull()
  })
})

describe('an address in a scheme an integration claims', () => {
  beforeEach(() => { ADDRESSES.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row: 'pmynet', name: 'My network' } }]) })
  afterEach(() => { ADDRESSES.claimSchemes([]) })

  it('typed in the address bar loads from its scheme endpoint, whatever its case, a qualifier of digits kept', () => {
    expect(parseOmniboxInput('  MyNet://0xAbC/page?x=1#top ')).toEqual({ kind: 'url', url: 'https://mynet.orivon/0xAbC/page?x=1#top' })
    expect(parseOmniboxInput('mynet://0xabc:1/page')).toEqual({ kind: 'url', url: 'https://mynet.orivon/0xabc:1/page' })
  })

  it('searches for the same text once nothing claims the scheme, and for a scheme nobody claims', () => {
    ADDRESSES.claimSchemes([])
    expect(parseOmniboxInput('mynet://hello/', () => false, searchAt)).toMatchObject({ kind: 'search' })
    expect(parseOmniboxInput('othernet://hello/', () => false, searchAt)).toMatchObject({ kind: 'search' })
  })

  it('is a link a page or a menu hands over as the URL it is served at, and never a scheme Chromium would take', () => {
    expect(sanitizeDirectUrl('mynet://hello/a?b')).toBe('https://mynet.orivon/hello/a?b')
    ADDRESSES.claimSchemes([])
    expect(sanitizeDirectUrl('mynet://hello/a?b')).toBeNull()
  })

  it('keeps a scheme the browser or the internet keeps for itself as it was', () => {
    ADDRESSES.claimSchemes([{ scheme: 'javascript', followsNames: false, by: { row: 'pjs', name: 'Script' } }, { scheme: 'https', followsNames: false, by: { row: 'phttps', name: 'Web' } }])
    expect(parseOmniboxInput('javascript:alert(1)')).toEqual({ kind: 'reject', reason: 'dangerous-scheme' })
    expect(parseOmniboxInput('https://example.com/')).toEqual({ kind: 'url', url: 'https://example.com/' })
  })
})

describe('a typed host that stands for a written name', () => {
  beforeEach(() => { NAME_FORMS.set([{ namespace: '.ox', sign: '@', places: ['between', 'before'], row: 'r', by: 'b' }]) })
  afterEach(() => { NAME_FORMS.set([]) })

  it.each(['alice--place.ox', 'ALICE--Place.ox/a?b', 'place.ox'])('opens %s over plain http', (typed) => {
    expect(parseOmniboxInput(typed)).toMatchObject({ kind: 'url', url: expect.stringMatching(/^http:\/\//) })
  })

  it.each(['alice@place', '@place', 'alice@place/x'])('searches for %s, which holds a sign', (typed) => {
    expect(parseOmniboxInput(typed, undefined, searchAt)).toEqual({ kind: 'search', url: searchAt(typed) })
  })

  it('leaves an address typed with https, and another host, as they were', () => {
    expect(parseOmniboxInput('https://alice--place.ox')).toEqual({ kind: 'url', url: 'https://alice--place.ox/' })
    expect(parseOmniboxInput('example.com')).toEqual({ kind: 'url', url: 'https://example.com/' })
  })
})
