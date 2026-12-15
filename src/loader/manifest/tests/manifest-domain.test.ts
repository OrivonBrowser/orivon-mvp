import { describe, expect, it } from 'vitest'
import { parseManifest, type ManifestResult } from '../manifest.js'

// `Manifest.domain` (src/contracts/manifest.ts): the one ENS name or DNS host
// an app names as its home. The parser holds it to the exact spelling a URL
// gives a host, so the shell's origin comparison is a plain string compare.

function minimal (overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    orivonApiVersion: 0,
    id: 'app.orivon.test',
    name: 'Test App',
    version: '1.0.0',
    entry: 'index.html',
    capabilities: {},
    ...overrides
  }
}

function reason (result: ManifestResult): string {
  if (result.ok) throw new Error('expected a rejection, got ok:true')
  return result.reason
}

describe('domain', () => {
  it.each(['thelounge.orivonstack.eth', 'app.example.com', 'xn--bcher-kva.com', 'a.b', `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`])('accepts %s', (domain) => {
    const result = parseManifest(minimal({ domain }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.domain).toBe(domain)
    expect(result.ignoredFields).toEqual([])
  })

  it('accepts absence and carries no key for it', () => {
    const result = parseManifest(minimal())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.hasOwn(result.manifest, 'domain')).toBe(false)
  })

  it.each([
    ['a scheme', 'https://x.eth'],
    ['upper case', 'X.ETH'],
    ['a trailing dot', 'x.eth.'],
    ['a port', 'x.eth:443'],
    ['a path', 'x.eth/a'],
    ['an IPv4 address', '1.2.3.4'],
    ['an IPv6 literal', '[::1]'],
    ['localhost', 'localhost'],
    ['a name under localhost', 'app.localhost'],
    ['one label', 'eth'],
    ['a content-address host', 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon'],
    ['the orivon pseudo-TLD', 'x.orivon'],
    ['a top-level domain kept for special use', 'x.example'],
    ['a home-network top-level domain', 'x.local'],
    ['a top-level domain that starts with a digit', 'x.1a'],
    ['a label a URL parser refuses (invalid punycode)', 'xn--a.eth'],
    ['ten labels', 'a.b.c.d.e.f.g.h.i.eth'],
    ['an empty label', 'a..eth'],
    ['a leading hyphen', '-a.eth'],
    ['a trailing hyphen', 'a-.eth'],
    ['userinfo', 'u@x.eth'],
    ['whitespace', 'x .eth'],
    ['a non-ASCII spelling', 'bücher.example'],
    ['254 characters', `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(62)}`],
    ['a 64-character label', `${'a'.repeat(64)}.eth`],
    ['the empty string', '']
  ])('rejects %s', (_label, domain) => {
    expect(reason(parseManifest(minimal({ domain })))).toMatch(/^domain /)
  })

  it.each([[42], [null], [true], [['x.eth']], [{}]])('rejects the non-string %j', (domain) => {
    expect(reason(parseManifest(minimal({ domain })))).toMatch(/^domain /)
  })
})

describe('otherDomains', () => {
  const home = 'share.orivonstack.eth'
  const other = 'share.orivon.eth'

  it('accepts other names beside the domain and carries them through in order', () => {
    const result = parseManifest(minimal({ domain: home, otherDomains: [other, 'share.example.com'] }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.otherDomains).toEqual([other, 'share.example.com'])
    expect(result.ignoredFields).toEqual([])
  })

  it('accepts an empty list', () => {
    const result = parseManifest(minimal({ domain: home, otherDomains: [] }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.otherDomains).toEqual([])
  })

  it('accepts 15 entries', () => {
    const otherDomains = Array.from({ length: 15 }, (_, index) => `n${index}.example.com`)
    const result = parseManifest(minimal({ domain: home, otherDomains }))
    expect(result.ok).toBe(true)
  })

  it('accepts absence and carries no key for it', () => {
    const result = parseManifest(minimal({ domain: home }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.hasOwn(result.manifest, 'otherDomains')).toBe(false)
  })

  it('rejects 16 entries', () => {
    const otherDomains = Array.from({ length: 16 }, (_, index) => `n${index}.example.com`)
    expect(reason(parseManifest(minimal({ domain: home, otherDomains })))).toMatch(/^otherDomains .*15/)
  })

  it.each([['a string', 'share.orivon.eth'], ['a number', 42], ['null', null], ['an object', {}], ['true', true]])('rejects %s in place of an array', (_label, otherDomains) => {
    expect(reason(parseManifest(minimal({ domain: home, otherDomains })))).toMatch(/^otherDomains must be an array/)
  })

  it.each([[42], [null], [true], [['x.eth']], [{}]])('rejects the non-string entry %j', (entry) => {
    expect(reason(parseManifest(minimal({ domain: home, otherDomains: [entry] })))).toMatch(/^otherDomains\[0\] must be a string/)
  })

  it.each([
    ['a scheme', 'https://x.eth'],
    ['upper case', 'X.ETH'],
    ['a trailing dot', 'x.eth.'],
    ['a port', 'x.eth:443'],
    ['an IPv4 address', '1.2.3.4'],
    ['localhost', 'localhost'],
    ['one label', 'eth'],
    ['the orivon pseudo-TLD', 'x.orivon'],
    ['a top-level domain kept for special use', 'x.test'],
    ['a label a URL parser refuses (invalid punycode)', 'xn--a.eth'],
    ['the empty string', '']
  ])('holds an entry to the same host rule as domain: rejects %s', (_label, entry) => {
    expect(reason(parseManifest(minimal({ domain: home, otherDomains: ['ok.example.com', entry] })))).toMatch(/^otherDomains\[1\] /)
  })

  it('rejects an entry listed twice', () => {
    expect(reason(parseManifest(minimal({ domain: home, otherDomains: [other, 'a.example.com', other] })))).toMatch(/^otherDomains\[2\] repeats otherDomains\[0\]/)
  })

  it('rejects an entry that repeats domain', () => {
    expect(reason(parseManifest(minimal({ domain: home, otherDomains: [home] })))).toMatch(/^otherDomains\[0\] repeats domain/)
  })

  it('rejects otherDomains with no domain', () => {
    expect(reason(parseManifest(minimal({ otherDomains: [other] })))).toMatch(/^otherDomains needs domain/)
  })

  it('rejects an empty otherDomains with no domain too, since the field is only allowed beside domain', () => {
    expect(reason(parseManifest(minimal({ otherDomains: [] })))).toMatch(/^otherDomains needs domain/)
  })

  it('reads an inherited otherDomains as absent', () => {
    const inherited = Object.create({ otherDomains: [other] }) as Record<string, unknown>
    Object.assign(inherited, minimal({ domain: home }))
    const result = parseManifest(inherited)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.hasOwn(result.manifest, 'otherDomains')).toBe(false)
  })
})
