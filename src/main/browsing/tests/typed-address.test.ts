import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { claimPackageSchemes } from '../../verifier/tests/package-claims.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// What the two tests ask is the tab's own answer, so the fakes stand where the browser's records would: one developer name, and the names under `.alt` outside DNS.
vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: (host: string) => host === 'dev.eth' }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: (host: string) => host.endsWith('.alt') }))

const { typedAddress } = await import('../typed-address.js')
const { useEngineSource } = await import('../search-engines.js')

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const search = (query: string): string => `https://search.example/?q=${encodeURIComponent(query)}`
const gateway = (url: string): string | undefined => (url.startsWith('https://site.eth.limo/') ? url.replace('site.eth.limo', 'site.eth') : undefined)
// A `.eth` name is its own origin while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

describe('typedAddress', () => {
  // The package that serves ipfs:// has its rows in the registry, as in a running browser.
  let release: (() => void) | undefined
  beforeEach(() => { release = claimPackageSchemes(IPFS_DECLARATION) })
  afterEach(() => { release?.() })

  it.each([
    ['vitalik.eth', 'https://vitalik.eth/'],
    ['https://vitalik.eth/x', 'https://vitalik.eth/x'],
    ['example.com', 'https://example.com/'],
    ['http://example.com', 'http://example.com/'],
    ['localhost:3000', 'http://localhost:3000/'],
    [`ipfs://${CID}/a`, `https://ipfs.orivon/${CID}/a`],
    ['ipfs://vitalik.eth/', 'https://vitalik.eth/']
  ])('opens %j at %j', (raw, url) => {
    expect(typedAddress(raw, search)).toEqual({ kind: 'url', url })
  })

  it('opens a developer name over http and a name outside DNS over http, as the tab does', () => {
    expect(typedAddress('dev.eth', search)).toEqual({ kind: 'url', url: 'http://dev.eth/' })
    expect(typedAddress('name.alt', search)).toEqual({ kind: 'url', url: 'http://name.alt/' })
    expect(typedAddress('vitalik.eth', search)).toEqual({ kind: 'url', url: 'https://vitalik.eth/' })
  })

  it('reads a claimed scheme as the browser serves it now, and an unclaimed one as text to search for', () => {
    expect(typedAddress('fixproto://hello/', search).kind).toBe('search')
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'rfixproto', name: 'Fixture' } }])
    try {
      expect(typedAddress('fixproto://hello/', search)).toEqual({ kind: 'url', url: 'https://fixproto.orivon/hello/' })
    } finally {
      BUILTIN_ADDRESSES.claimSchemes([])
    }
  })

  it('is a search for text that is not an address, and for a query behind a question mark', () => {
    expect(typedAddress('two words', search)).toEqual({ kind: 'search', url: search('two words') })
    expect(typedAddress('? example.com', search)).toEqual({ kind: 'search', url: search('example.com') })
  })

  describe('when no search address is handed in', () => {
    let stop: (() => void) | undefined
    afterEach(() => { stop?.() })

    it('searches the first Web2 engine open', () => {
      stop = useEngineSource({ web2: () => [{ id: 'builtin:search-x', label: 'X', template: 'https://x.example/?q=%s' }], web3: () => [] })
      expect(typedAddress('two words', undefined)).toEqual({ kind: 'search', url: 'https://x.example/?q=two+words' })
    })

    it('refuses the text while no engine is open to search with', () => {
      stop = useEngineSource({ web2: () => [], web3: () => [] })
      expect(typedAddress('two words', undefined)).toEqual({ kind: 'reject', reason: 'no-search-engine' })
    })
  })

  it.each([['javascript:alert(1)', 'dangerous-scheme'], ['data:text/html,x', 'dangerous-scheme'], ['file:///etc/passwd', 'dangerous-scheme'], ['about:blank', 'dangerous-scheme'], ['   ', 'empty'], ['?', 'empty']])('rejects %j', (raw, reason) => {
    expect(typedAddress(raw, search, gateway)).toEqual({ kind: 'reject', reason })
  })

  describe('with a gateway target', () => {
    it('opens a gateway address as the name it stands for, and leaves every other address as it is', () => {
      expect(typedAddress('site.eth.limo/page?q=1#f', search, gateway)).toEqual({ kind: 'url', url: 'https://site.eth/page?q=1#f' })
      expect(typedAddress('https://site.eth.limo/', search, gateway)).toEqual({ kind: 'url', url: 'https://site.eth/' })
      expect(typedAddress('example.com', search, gateway)).toEqual({ kind: 'url', url: 'https://example.com/' })
    })

    it('leaves a gateway address alone when it is given none, which is the setting off', () => {
      expect(typedAddress('site.eth.limo/page', search)).toEqual({ kind: 'url', url: 'https://site.eth.limo/page' })
      expect(typedAddress('site.eth.limo/page', search, () => undefined)).toEqual({ kind: 'url', url: 'https://site.eth.limo/page' })
    })

    it('applies to the address a search opens at as well, so a search engine at a gateway address opens as its name', () => {
      const engineAtGateway = (query: string): string => `https://site.eth.limo/?q=${encodeURIComponent(query)}`
      expect(typedAddress('two words', engineAtGateway, gateway)).toEqual({ kind: 'search', url: 'https://site.eth/?q=two%20words' })
    })

    it('is asked nothing for a rejected input', () => {
      const ask = vi.fn(() => 'https://never.example/')
      typedAddress('javascript:alert(1)', search, ask)
      expect(ask).not.toHaveBeenCalled()
    })
  })
})
