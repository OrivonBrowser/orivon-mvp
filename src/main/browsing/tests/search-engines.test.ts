import { afterEach, describe, expect, it } from 'vitest'
import { CUSTOM_SEARCH_ENGINE, isEngineChoice, isValidSearchTemplate, searchUrlFor, suggestUrlFor, useEngineSource, web2Engines, web3EngineFor } from '../search-engines.js'
import type { OpenEngine } from '../search-engines.js'
import { NO_SEARCH_ENGINE, parseOmniboxInput } from '../omnibox.js'

const engine = (id: string, template: string, over: Partial<OpenEngine> = {}): OpenEngine => ({ id, label: id.toUpperCase(), template, ...over })
const DEFAULT = engine('builtin:search-one', 'https://one.example/?q=%s', { suggestUrl: 'https://one.example/suggest?q=%s' })
const OTHER = engine('builtin:search-two', 'https://two.example/search?q=%s')
const EXPLORE = engine('builtin:search-web3-one', 'ipfs://one.example.eth/#/search?q=%s')

describe('searchUrlFor', () => {
  let stop: (() => void) | undefined
  afterEach(() => { stop?.(); stop = undefined })
  const open = (web2: readonly OpenEngine[], web3: readonly OpenEngine[] = []): void => { stop = useEngineSource({ web2: () => web2, web3: () => web3 }) }

  it('sends the engine the choice names exactly the URL its template makes', () => {
    open([DEFAULT, OTHER])
    expect(searchUrlFor(OTHER.id, '', 'hello world')).toBe('https://two.example/search?q=hello+world')
  })

  it('encodes what would change the URL\'s shape', () => {
    open([DEFAULT])
    expect(searchUrlFor(DEFAULT.id, '', 'a&b=c#d+e')).toBe('https://one.example/?q=a%26b%3Dc%23d%2Be')
  })

  it('reads an empty choice, and an engine it does not know, as the first engine open', () => {
    open([DEFAULT, OTHER])
    expect(searchUrlFor('', '', 'x')).toBe('https://one.example/?q=x')
    expect(searchUrlFor('nonesuch', '', 'x')).toBe('https://one.example/?q=x')
  })

  it('uses a person\'s own template for the custom engine', () => {
    open([DEFAULT])
    expect(searchUrlFor(CUSTOM_SEARCH_ENGINE, 'https://search.example/find?text=%s&safe=1', 'a b')).toBe('https://search.example/find?text=a+b&safe=1')
  })

  it('falls back to the first engine open when the custom template is unusable', () => {
    open([DEFAULT])
    expect(searchUrlFor(CUSTOM_SEARCH_ENGINE, '', 'x')).toBe('https://one.example/?q=x')
    expect(searchUrlFor(CUSTOM_SEARCH_ENGINE, 'http://insecure.example/?q=%s', 'x')).toBe('https://one.example/?q=x')
  })

  it('searches nothing while no engine is open, never a shipped one by name', () => {
    expect(searchUrlFor('', '', 'x')).toBeUndefined()
    open([], [])
    expect(searchUrlFor('', '', 'x')).toBeUndefined()
    expect(searchUrlFor(CUSTOM_SEARCH_ENGINE, 'https://search.example/find?text=%s', 'x')).toBe('https://search.example/find?text=x')
    expect(web3EngineFor('')).toBeUndefined()
  })

  it('searches nothing for an engine whose address is not one the person typed, once the person\'s own is unusable and none is open', () => {
    open([])
    expect(searchUrlFor(CUSTOM_SEARCH_ENGINE, 'ftp://x.example/?q=%s', 'x')).toBeUndefined()
  })
})

describe('isValidSearchTemplate', () => {
  it.each([
    ['https://search.example/?q=%s', true],
    ['https://search.example/%s', true],
    ['https://search.example/?q=%s&also=%s', true],
    ['http://localhost:8080/search?q=%s', true],
    ['http://127.0.0.1/?q=%s', true],
    ['http://search.example/?q=%s', false],
    ['https://search.example/?q=', false],
    ['https://%s.example/', false],
    ['https://search.example%s/', false],
    ['https://user:pass@search.example/?q=%s', false],
    ['javascript:alert(%s)', false],
    ['ftp://search.example/?q=%s', false],
    ['search.example/?q=%s', false],
    ['https:///?q=%s', false],
    ['https:///%s.example/', false],
    ['https:////search.%s.example/', false],
    [`https://search.example/?q=%s${'a'.repeat(2100)}`, false]
  ])('%s -> %s', (template, expected) => {
    expect(isValidSearchTemplate(template)).toBe(expected)
  })
})

describe('parseOmniboxInput with a search function', () => {
  it('sends non-address input through it', () => {
    const result = parseOmniboxInput('what is a light client', () => false, (query) => `https://search.example/?q=${encodeURIComponent(query)}`)

    expect(result).toEqual({ kind: 'search', url: 'https://search.example/?q=what%20is%20a%20light%20client' })
  })

  it('still treats an address as an address', () => {
    const result = parseOmniboxInput('example.com', () => false, () => 'https://never.example/')

    expect(result).toEqual({ kind: 'url', url: 'https://example.com/' })
  })
})

describe('parseOmniboxInput when no engine is open', () => {
  it('rejects input that is not an address, and a forced search, instead of searching with an engine it names itself', () => {
    expect(parseOmniboxInput('what is a light client', () => false, () => undefined)).toEqual({ kind: 'reject', reason: NO_SEARCH_ENGINE })
    expect(parseOmniboxInput('? cats', () => false, () => undefined)).toEqual({ kind: 'reject', reason: NO_SEARCH_ENGINE })
    expect(parseOmniboxInput('example.com', () => false, () => undefined)).toEqual({ kind: 'url', url: 'https://example.com/' })
  })

  it('rejects with the default search too, which has no engine to ask', () => {
    expect(parseOmniboxInput('cats')).toEqual({ kind: 'reject', reason: NO_SEARCH_ENGINE })
  })
})

describe('the engines open in the registry', () => {
  let stop: (() => void) | undefined
  afterEach(() => { stop?.(); stop = undefined })
  const open = (web2: readonly OpenEngine[], web3: readonly OpenEngine[] = []): void => { stop = useEngineSource({ web2: () => web2, web3: () => web3 }) }
  const SITE: OpenEngine = engine('https://site.eth#search', 'https://search.example/?q=%s', { suggestUrl: 'https://search.example/suggest?q=%s', origin: 'https://site.eth' })

  it('are none until the registry hands in its own', () => {
    expect(web2Engines()).toEqual([])
    expect(web3EngineFor('anything')).toBeUndefined()
  })

  it('send a search to an engine a site added, and offer its suggestions, as for the browser\'s own', () => {
    open([DEFAULT, SITE])
    expect(searchUrlFor(SITE.id, '', 'a b')).toBe('https://search.example/?q=a+b')
    expect(suggestUrlFor(SITE.id)).toBe('https://search.example/suggest?q=%s')
    expect(suggestUrlFor(DEFAULT.id)).toBe('https://one.example/suggest?q=%s')
    expect(suggestUrlFor(OTHER.id)).toBeUndefined()
  })

  it('read an engine that is gone, or turned off, as the first one open', () => {
    open([SITE])
    expect(searchUrlFor(DEFAULT.id, '', 'x')).toBe('https://search.example/?q=x')
    expect(searchUrlFor('https://other.eth#gone', '', 'x')).toBe('https://search.example/?q=x')
    expect(suggestUrlFor(DEFAULT.id)).toBeUndefined()
  })

  it('pick the Web3 engine the id names, else the first one open', () => {
    open([], [EXPLORE, engine('builtin:search-web3-two', 'ipfs://two.eth/?q=%s')])
    expect(web3EngineFor('builtin:search-web3-two')?.id).toBe('builtin:search-web3-two')
    expect(web3EngineFor('')?.id).toBe(EXPLORE.id)
    expect(web3EngineFor('gone')?.id).toBe(EXPLORE.id)
  })
})

describe('the choices a setting may hold', () => {
  let stop: (() => void) | undefined
  afterEach(() => { stop?.(); stop = undefined })

  it('are a row\'s id, the person\'s own address, or nothing, once the registry is up, and an engine that is off keeps being the choice', () => {
    stop = useEngineSource({ web2: () => [DEFAULT], web3: () => [EXPLORE] })
    for (const value of ['', DEFAULT.id, OTHER.id, 'https://site.eth#search']) expect(isEngineChoice('web2', value), value).toBe(true)
    expect(isEngineChoice('web2', CUSTOM_SEARCH_ENGINE)).toBe(true)
    expect(isEngineChoice('web3', CUSTOM_SEARCH_ENGINE)).toBe(false)
    expect(isEngineChoice('web3', EXPLORE.id)).toBe(true)
    // The short ids of a profile written before engines were rows are rewritten at the start, and no longer accepted once the registry is up.
    expect(isEngineChoice('web2', 'duckduckgo')).toBe(false)
  })

  it('also pass the short id an older profile kept before the registry is up, so nothing is dropped at the start', () => {
    expect(isEngineChoice('web2', 'duckduckgo')).toBe(true)
    expect(isEngineChoice('web3', 'explore')).toBe(true)
    expect(isEngineChoice('web2', 'https://site.eth#search')).toBe(true)
    for (const bad of ['Nope', 'https://site.eth', 'https://site.eth#', 'integration:https://site.eth#search', 'site.eth#search', 'https://site.eth#Bad Id']) expect(isEngineChoice('web2', bad), bad).toBe(false)
  })
})
