// A search declaration's keyword, mode and address: what a manifest may say about the engine it adds to the
// address bar. The members are read and kept; a keyword or mode outside the grammar skips the entry, and an
// address that breaks the rule refuses the manifest, as the other members of a known type do.

import { describe, expect, it } from 'vitest'
import { INTEGRATION_LIMITS, SEARCH_KEYWORD_PATTERN } from '../../../contracts/index.js'
import type { Integration } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'

const SEARCH = { type: 'search', id: 'engine', name: 'Engine', url: 'https://search.example/?q=%s' } as const
const DASHBOARD = { type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' } as const

const manifestWith = (integrations: unknown, pinned = false): ReturnType<typeof parseManifest> => parseManifest(JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, integrations
}), pinned ? { pinned: true } : undefined)

function read (integrations: unknown): { integrations: readonly Integration[] | undefined, ignored: readonly string[] } {
  const result = manifestWith(integrations)
  if (!result.ok) throw new Error(result.reason)
  return { integrations: result.manifest.integrations, ignored: result.ignoredIntegrations }
}

function rejection (integrations: unknown): string {
  const result = manifestWith(integrations)
  if (result.ok) throw new Error('expected the manifest to be rejected, and it parsed instead')
  return result.reason
}

describe('manifest.integrations: a search declaration reads its keyword and mode', () => {
  it('keeps a keyword and a mode as written', () => {
    const sample = { ...SEARCH, suggest: 'https://search.example/suggest?q=', keyword: 'ex', mode: 'web3' }
    expect(read([sample])).toEqual({ integrations: [sample], ignored: [] })
    expect(read([{ ...SEARCH, mode: 'web2' }]).integrations).toEqual([{ ...SEARCH, mode: 'web2' }])
  })

  it('leaves a keyword and a mode out of a declaration that has none', () => {
    const entry = read([SEARCH]).integrations?.[0]
    expect(entry).toEqual(SEARCH)
    expect(entry).not.toHaveProperty('keyword')
    expect(entry).not.toHaveProperty('mode')
  })

  it.each(['a', 'g', 'Bing', 'a.b', 'a_b', 'a-b', 'a1', '0', 'x'.repeat(INTEGRATION_LIMITS.keywordLength)])('reads the keyword %j', (keyword) => {
    expect(read([{ ...SEARCH, keyword }]).integrations).toEqual([{ ...SEARCH, keyword }])
  })

  it('holds the keyword grammar of the contract and the limit beside it', () => {
    expect(INTEGRATION_LIMITS.keywordLength).toBe(20)
    expect(SEARCH_KEYWORD_PATTERN.test('a:b')).toBe(false)
    expect(SEARCH_KEYWORD_PATTERN.test('a b')).toBe(false)
  })

  it.each([
    ['a keyword past the limit', 'x'.repeat(INTEGRATION_LIMITS.keywordLength + 1)],
    ['an empty keyword', ''],
    ['a keyword with a space', 'a b'],
    ['a keyword with a colon', 'ipfs:'],
    ['a keyword with a slash', 'a/b'],
    ['a keyword with a letter outside the grammar', 'café'],
    ['a keyword that is not text', 5]
  ])('skips the entry for %s, listing it, and loads the rest', (_label, keyword) => {
    const result = read([{ ...SEARCH, keyword }, DASHBOARD])
    expect(result.integrations).toEqual([DASHBOARD])
    expect(result.ignored).toEqual([expect.stringContaining('integrations[0].keyword must be 1-20 letters, digits, dots, underscores or hyphens')])
    expect(result.ignored[0]).toMatch(/: skipped$/)
  })

  it.each([['an unknown mode', 'web4'], ['a mode in the wrong case', 'Web3'], ['an empty mode', ''], ['a mode that is not text', true]])('skips the entry for %s, listing it, and loads the rest', (_label, mode) => {
    const result = read([{ ...SEARCH, mode }, DASHBOARD])
    expect(result.integrations).toEqual([DASHBOARD])
    expect(result.ignored).toEqual([expect.stringContaining('integrations[0].mode must be "web2" or "web3"')])
    expect(result.ignored[0]).toMatch(/: skipped$/)
  })

  it('drops the same entry, never the manifest, when an earlier build pinned it', () => {
    const pinned = manifestWith([{ ...SEARCH, keyword: 'a b' }, DASHBOARD], true)
    if (!pinned.ok) throw new Error(pinned.reason)
    expect(pinned.manifest.integrations).toEqual([DASHBOARD])
  })

  it('skips a keyword or a mode on a type that does not carry it', () => {
    expect(read([{ ...DASHBOARD, keyword: 'a' }]).ignored).toEqual([expect.stringContaining('has an unrecognised field: "keyword"')])
    expect(read([{ ...DASHBOARD, mode: 'web3' }]).ignored).toEqual([expect.stringContaining('has an unrecognised field: "mode"')])
  })
})

describe('manifest.integrations: the address a search declaration goes to', () => {
  // `%s` once, never in the authority, no credentials, 2048 characters at most, and https or an address scheme the browser keeps for no purpose of its own.
  it.each([
    ['an https address', 'https://search.example/?q=%s'],
    ['the query in the path', 'https://search.example/find/%s/results'],
    ['the query in a fragment', 'https://search.example/#/search?q=%s'],
    ['a port', 'https://search.example:8443/?q=%s'],
    ['an ipfs address', 'ipfs://explore.example.eth/#/search?q=%s'],
    ['an ipfs address by content identifier', 'ipfs://bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi/?q=%s'],
    ['a scheme of an integration', 'web3://search.example/?q=%s'],
    ['exactly 2048 characters', `https://search.example/?q=%s&${'a'.repeat(2048 - 'https://search.example/?q=%s&'.length)}`]
  ])('reads %s', (_label, url) => {
    expect(read([{ ...SEARCH, url }]).integrations).toEqual([{ ...SEARCH, url }])
  })

  it.each([
    ['the query in the host', 'https://%s.search.example/', 'must not carry the query in the host'],
    ['the query as the whole host', 'https://%s/', 'must not carry the query in the host'],
    ['the query in the host after a third slash', 'https:///%s.search.example/', 'must not carry the query in the host'],
    ['the query in the host of an ipfs address', 'ipfs://%s/?q=1', 'must not carry the query in the host'],
    ['the query twice', 'https://search.example/?q=%s&r=%s', 'must carry the query exactly once, as %s'],
    ['no query', 'https://search.example/', 'must carry the query exactly once, as %s'],
    ['a user name', 'https://user@search.example/?q=%s', 'must not carry a user name or password'],
    ['a user name and password', 'https://user:secret@search.example/?q=%s', 'must not carry a user name or password'],
    ['credentials on an ipfs address', 'ipfs://user@search.example/?q=%s', 'must not carry a user name or password'],
    ['an address past 2048 characters', `https://search.example/?q=%s&${'a'.repeat(2048 - 'https://search.example/?q=%s&'.length + 1)}`, 'must be 1 to 2048 characters'],
    ['http', 'http://search.example/?q=%s', 'must start with https://'],
    ['http on this computer', 'http://127.0.0.1:8080/?q=%s', 'must start with https://'],
    ['a reserved scheme of the browser', 'orivon://settings/?q=%s', 'must start with https://'],
    ['a reserved scheme of the chromium engine', 'chrome://search/?q=%s', 'must start with https://'],
    ['a reserved scheme of a file', 'file:///search/?q=%s', 'must start with https://'],
    ['a scheme the browser hands to another program', 'magnet://search/?q=%s', 'must start with https://'],
    ['a scheme in capitals', 'HTTPS://search.example/?q=%s', 'must start with https://'],
    ['no scheme', 'search.example/?q=%s', 'must start with https://'],
    ['a scheme with no slashes', 'mailto:a@search.example?q=%s', 'must start with https://'],
    ['a space', 'https://search.example/?q=%s&a b', 'must not contain whitespace'],
    ['a control code', 'https://search.example/?q=%s&a\u0001b', 'must not contain whitespace or an unsafe character'],
    ['an ipfs address with no host', 'ipfs:///?q=%s', 'must name a host']
  ])('refuses %s', (_label, url, reason) => {
    expect(rejection([{ ...SEARCH, url }])).toContain(`integrations[0].url ${reason}`)
  })

  it('refuses an address that is missing or not text', () => {
    expect(rejection([{ type: 'search', id: 'engine', name: 'Engine' }])).toContain('integrations[0].url is required')
    expect(rejection([{ ...SEARCH, url: 5 }])).toContain('integrations[0].url must be a string')
  })

  it('still holds the suggestion address to https', () => {
    expect(rejection([{ ...SEARCH, suggest: 'ipfs://search.example/?q=' }])).toContain('integrations[0].suggest must be an https: URL')
  })
})
