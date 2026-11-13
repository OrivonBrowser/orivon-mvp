import { describe, expect, it, vi } from 'vitest'
import { ProtocolAddresses } from '../address.js'
import { BUILTIN_PROTOCOLS } from '../builtin.js'
import { acceptedClaims } from '../scheme-claims.js'
import type { SchemeClaim } from '../scheme-claims.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

function claim (scheme: string, extra: Partial<SchemeClaim> = {}): SchemeClaim {
  return { scheme, followsNames: false, by: { row: `r${scheme}`, name: `${scheme} integration` }, ...extra }
}

function table (...claims: SchemeClaim[]): ProtocolAddresses {
  const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
  addresses.claimSchemes(claims)
  return addresses
}

describe('the scheme set of the address table', () => {
  it('reads the schemes the descriptors serve and the schemes claimed as one set, in every method', () => {
    const addresses = table(claim('fixproto'))
    expect(addresses.servesScheme('fixproto')).toBe(true)
    expect(addresses.servesScheme('ipfs')).toBe(true)
    expect(addresses.servesScheme('other')).toBe(false)
    expect(addresses.schemeEndpoint('fixproto.orivon')).toBe('fixproto')
    expect(addresses.servedName('hello.fixproto.orivon')).toEqual({ namespace: 'fixproto:', name: 'hello' })
    expect(addresses.originFor('fixproto', 'hello')).toBe('https://hello.fixproto.orivon')
    expect(addresses.servedUrl('fixproto://Hello/Page?x=1#top')).toBe('https://fixproto.orivon/Hello/Page?x=1#top')
    expect(addresses.displayUrl('https://hello.fixproto.orivon/Page?x=1#top')).toBe('fixproto://hello/Page?x=1#top')
    expect(addresses.displayUrl('https://fixproto.orivon/Hello/Page')).toBe('fixproto://Hello/Page')
    expect(addresses.displayOrigin('https://hello.fixproto.orivon')).toBe('fixproto://hello')
    expect(addresses.servedUrl(`ipfs://${CID}/a`)).toBe(`https://ipfs.orivon/${CID}/a`)
  })

  it('knows nothing of a scheme no descriptor serves and no claim names, and a claim never replaces a descriptor scheme', () => {
    const addresses = table(claim('ipfs', { followsNames: true, by: { row: 'rbad', name: 'Intruder' } }))
    expect(addresses.claimedSchemes()).toEqual([])
    expect(table().servedUrl('fixproto://hello/')).toBeUndefined()
    expect(table().servedName('hello.fixproto.orivon')).toBeUndefined()
    expect(table().schemeEndpoint('fixproto.orivon')).toBeUndefined()
    expect(addresses.loadingScreenFor(`https://${CID}.ipfs.orivon/`)?.by).toBeUndefined()
  })

  it('replaces the claimed set at each call, so a scheme given back is unknown again', () => {
    const addresses = table(claim('one'), claim('two'))
    addresses.claimSchemes([claim('two')])
    expect(addresses.servesScheme('one')).toBe(false)
    expect(addresses.servesScheme('two')).toBe(true)
    addresses.claimSchemes([])
    expect(addresses.servesScheme('two')).toBe(false)
    expect(addresses.servedUrl('two://x/')).toBeUndefined()
  })

  it('tells a listener after each call that changed the claimed set, and after a change of namespaces too', () => {
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    const listener = vi.fn()
    const stop = addresses.onClaimsChanged(listener)
    addresses.claimSchemes([claim('one')])
    expect(listener).toHaveBeenCalledTimes(1)
    addresses.claimSchemes([claim('one')])
    expect(listener).toHaveBeenCalledTimes(1)
    addresses.claimSchemes([claim('one', { followsNames: true })])
    expect(listener).toHaveBeenCalledTimes(2)
    addresses.claimSchemes([])
    expect(listener).toHaveBeenCalledTimes(3)
    stop()
    addresses.claimSchemes([claim('one')])
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('keeps an authority that ends in a qualifier of digits as written, for a claimed scheme only', () => {
    const addresses = table(claim('fixproto'))
    expect(addresses.servedUrl('fixproto://0xabc:1/x')).toBe('https://fixproto.orivon/0xabc:1/x')
    expect(addresses.displayUrl('https://fixproto.orivon/0xabc:1/x')).toBe('fixproto://0xabc:1/x')
    for (const bad of ['fixproto://0xabc:/x', 'fixproto://0xabc:a/x', 'fixproto://0xabc:1:2/x', 'fixproto://:1/x', `fixproto://0xabc:${'1'.repeat(11)}/x`, `fixproto://${'a'.repeat(254)}:1/x`]) {
      expect(addresses.servedUrl(bad), bad).toBeUndefined()
    }
    expect(addresses.servedUrl(`ipfs://${CID}:1/x`)).toBeUndefined()
  })

  it('sends a name under a top-level domain to its own origin only for a claim that follows names', () => {
    expect(table(claim('fixproto')).servedUrl('fixproto://vitalik.eth/a')).toBe('https://fixproto.orivon/vitalik.eth/a')
    expect(table(claim('fixproto', { followsNames: true })).servedUrl('fixproto://vitalik.eth/a')).toBe('https://vitalik.eth/a')
  })

  it('words the loading screen of a claimed scheme under the name of the integration, for every claim alike', () => {
    const words = table(claim('fixproto', { loadingScreen: { title: 'Reading a contract', detail: 'Asking the chain' } }))
    expect(words.loadingScreenFor('https://hello.fixproto.orivon/')).toEqual({ title: 'Reading a contract', detail: 'Asking the chain', by: 'fixproto integration' })
    expect(words.loadingScreenFor('https://fixproto.orivon/Hello/')).toEqual({ title: 'Reading a contract', detail: 'Asking the chain', by: 'fixproto integration' })
    const bare = table(claim('fixproto'))
    expect(bare.loadingScreenFor('https://hello.fixproto.orivon/')).toEqual({ title: 'Loading', by: 'fixproto integration' })
    expect(bare.loadingScreenFor('https://fixproto.orivon/')).toBeUndefined()
    expect(bare.loadingScreenFor('https://vitalik.eth/')?.by).toBeUndefined()
  })

  it('shows a name under a top-level domain by a descriptor scheme only, never by a claimed one', () => {
    const addresses = table(claim('fixproto'))
    addresses.learnSchemes(() => 'fixproto')
    expect(addresses.displayUrl('https://vitalik.eth/')).toBe('https://vitalik.eth/')
    addresses.learnSchemes(() => 'ipfs')
    expect(addresses.displayUrl('https://vitalik.eth/')).toBe('ipfs://vitalik.eth/')
  })

  it('serves a claimed scheme at a host under the address suffix and leaves every other host alone', () => {
    const addresses = table(claim('fixproto'))
    expect(addresses.routesToVerifier('hello.fixproto.orivon')).toBe(true)
    expect(addresses.servedName('hello.other.orivon')).toBeUndefined()
    expect(addresses.servedName('a.b.fixproto.orivon')).toBeUndefined()
    expect(addresses.displayUrl('https://hello.other.orivon/')).toBe('https://hello.other.orivon/')
  })
})

describe('a host under the address suffix that no descriptor serves', () => {
  it('is told apart from a host that is no address, with its scheme, its name and the claim that answers it', () => {
    const addresses = table(claim('fixproto'))
    expect(addresses.integrationHost('fixproto.orivon')).toEqual({ scheme: 'fixproto', claim: claim('fixproto') })
    expect(addresses.integrationHost('Hello-World.fixproto.orivon')).toEqual({ scheme: 'fixproto', name: 'hello.world', claim: claim('fixproto') })
    expect(addresses.integrationHost('hello.nope.orivon')).toEqual({ scheme: 'nope', name: 'hello' })
    expect(addresses.integrationHost('nope.orivon')).toEqual({ scheme: 'nope' })
  })

  it('is undefined for a descriptor scheme, for a host that is not under the suffix, and for a spelling no scheme or label has', () => {
    const addresses = table()
    for (const host of [`${CID}.ipfs.orivon`, 'ipfs.orivon', 'vitalik.eth', 'example.com', 'orivon', 'a.b.nope.orivon', '.nope.orivon', 'hello..nope.orivon', 'Bad_Scheme.orivon', '1abc.orivon', 'a_b.nope.orivon']) {
      expect(addresses.integrationHost(host), host).toBeUndefined()
    }
  })
})

describe('acceptedClaims', () => {
  const dropped = (list: readonly unknown[]): string[] => {
    const lines: string[] = []
    acceptedClaims(list, (line) => lines.push(line))
    return lines
  }

  it('keeps well-formed claims in order, each scheme once, at most the bound', () => {
    expect(acceptedClaims([claim('one'), claim('two'), claim('one', { followsNames: true })]).map((each) => each.scheme)).toEqual(['one', 'two'])
    const many = Array.from({ length: 80 }, (_, index) => claim(`s${String(index)}`))
    expect(acceptedClaims(many)).toHaveLength(64)
  })

  it('drops a scheme that is malformed or that the browser or the internet keeps, and says so', () => {
    const lines = dropped([claim('Upper'), claim('1abc'), claim('a'.repeat(32)), claim('https'), claim('orivonx'), claim('magnet'), claim('mailto'), claim('chrome-search'), claim('fixproto')])
    expect(lines).toHaveLength(8)
    expect(acceptedClaims([claim('Upper'), claim('https'), claim('fixproto')]).map((each) => each.scheme)).toEqual(['fixproto'])
  })

  it('drops what is not a claim: a missing field, a wrong type, a row or a name that cannot be shown', () => {
    const good = claim('fixproto')
    const lines = dropped([null, 'text', {}, { ...good, followsNames: 'yes' }, { ...good, by: undefined }, { ...good, by: { row: 'has space', name: 'x' } }, { ...good, by: { row: 'r1', name: '' } }, { ...good, by: { row: 'r1', name: 'a'.repeat(65) } }, { ...good, by: { row: 'r1', name: 'bad‮name' } }])
    expect(lines).toHaveLength(9)
  })

  it('drops words a screen may not show and keeps the claim without them', () => {
    const kept = acceptedClaims([claim('fixproto', { loadingScreen: { title: 'x'.repeat(49) } }), claim('other', { loadingScreen: { title: 'Fine', detail: 'bad\u0007' } }), claim('third', { loadingScreen: { title: '  Trimmed  ', detail: 'ok' } })])
    expect(kept.map((each) => [each.scheme, each.loadingScreen])).toEqual([['fixproto', undefined], ['other', undefined], ['third', { title: 'Trimmed', detail: 'ok' }]])
  })

  it('keeps the site an integration came from, so an error page can name the integration with it, and leaves out a site a screen may not show', () => {
    const kept = acceptedClaims([claim('one', { by: { row: 'r1', name: 'Name', site: 'evil.example' } }), claim('two', { by: { row: 'r2', name: 'Name', site: 'x'.repeat(129) } }), claim('three', { by: { row: 'r3', name: 'Name', site: 'bad\u202esite' } })])
    expect(kept.map((each) => each.by)).toEqual([{ row: 'r1', name: 'Name', site: 'evil.example' }, { row: 'r2', name: 'Name' }, { row: 'r3', name: 'Name' }])
  })

  it('drops no field of a claim it keeps, and adds none that says whether a row is built in', () => {
    const [kept] = acceptedClaims([{ ...claim('fixproto'), builtIn: true, extra: 1, by: { row: 'r1', name: 'Name', builtIn: true } }])
    expect(kept).toEqual({ scheme: 'fixproto', followsNames: false, by: { row: 'r1', name: 'Name' } })
  })
})
