import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProtocolAddresses } from '../address.js'
import { SWARM } from '../../packages/swarm/reader/tests/swarm-protocol.test-helpers.js'
import { MAX_CLAIM_LABEL, acceptedClaims, integrationLabel } from '../scheme-claims.js'
import type { SchemeClaim } from '../scheme-claims.js'
import { routeDomains, routeNothing } from './name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
/** The one descriptor these specs hand the table: it serves `bzz`, a scheme a claim never replaces. */
const DESCRIPTORS = [SWARM]
/** A Swarm reference, which the descriptor's scheme names. */
const REF = 'ca6357a08e317d15ec560fef34e4c45f8f19f01c372aa70f169edb7a2c9e5d5e'

function claim (scheme: string, extra: Partial<SchemeClaim> = {}): SchemeClaim {
  return { scheme, followsNames: false, by: { row: `r${scheme}`, name: `${scheme} integration` }, ...extra }
}

function table (...claims: SchemeClaim[]): ProtocolAddresses {
  const addresses = new ProtocolAddresses(DESCRIPTORS)
  addresses.claimSchemes(claims)
  return addresses
}

describe('the scheme set of the address table', () => {
  it('reads the schemes the descriptors serve and the schemes claimed as one set, in every method', () => {
    const addresses = table(claim('fixproto'))
    expect(addresses.servesScheme('fixproto')).toBe(true)
    expect(addresses.servesScheme('bzz')).toBe(true)
    expect(addresses.servesScheme('other')).toBe(false)
    expect(addresses.schemeEndpoint('fixproto.orivon')).toBe('fixproto')
    expect(addresses.servedName('hello.fixproto.orivon')).toEqual({ namespace: 'fixproto:', name: 'hello' })
    expect(addresses.originFor('fixproto', 'hello')).toBe('https://hello.fixproto.orivon')
    expect(addresses.servedUrl('fixproto://Hello/Page?x=1#top')).toBe('https://fixproto.orivon/Hello/Page?x=1#top')
    // A space in what follows the name is part of the address; one in the name is not.
    expect(addresses.servedUrl('fixproto://Hello/My docs/a b.pdf?q=c d')).toBe('https://fixproto.orivon/Hello/My%20docs/a%20b.pdf?q=c%20d')
    expect(addresses.servedUrl('fixproto://Hello is what')).toBeUndefined()
    expect(addresses.displayUrl('https://hello.fixproto.orivon/Page?x=1#top')).toBe('fixproto://hello/Page?x=1#top')
    expect(addresses.displayUrl('https://fixproto.orivon/Hello/Page')).toBe('fixproto://Hello/Page')
    expect(addresses.displayOrigin('https://hello.fixproto.orivon')).toBe('fixproto://hello')
    expect(addresses.servedUrl(`bzz://${REF}/a`)).toBe(`https://bzz.orivon/${REF}/a`)
  })

  it('serves a scheme only while a descriptor serves it or a claim names it: ipfs is the claim\'s alone', () => {
    expect(table().servesScheme('ipfs')).toBe(false)
    expect(table().servedUrl(`ipfs://${CID}/a`)).toBeUndefined()
    expect(table().schemeEndpoint(`${CID}.ipfs.orivon`)).toBeUndefined()
    const claimed = table(claim('ipfs', { followsNames: true }))
    expect(claimed.servesScheme('ipfs')).toBe(true)
    expect(claimed.servedUrl(`ipfs://${CID}/a`)).toBe(`https://ipfs.orivon/${CID}/a`)
  })

  it('knows nothing of a scheme no descriptor serves and no claim names, and a claim never replaces a descriptor scheme', () => {
    const addresses = table(claim('bzz', { followsNames: true, by: { row: 'rbad', name: 'Intruder' } }))
    expect(addresses.claimedSchemes()).toEqual([])
    expect(table().servedUrl('fixproto://hello/')).toBeUndefined()
    expect(table().servedName('hello.fixproto.orivon')).toBeUndefined()
    expect(table().schemeEndpoint('fixproto.orivon')).toBeUndefined()
    expect(addresses.loadingScreenFor(`https://${REF}.bzz.orivon/`)?.by).toBeUndefined()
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
    const addresses = new ProtocolAddresses(DESCRIPTORS)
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
    expect(addresses.servedUrl(`bzz://${REF}:1/x`)).toBeUndefined()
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

  it('words the screen of a scheme a site offered under its integration from that site, so a name that is the browser\'s own reads as the site\'s', () => {
    const offered = table(claim('fixproto', { by: { row: 'rfixproto', name: 'Orivon', site: 'evil.example' } }))
    expect(offered.loadingScreenFor('https://hello.fixproto.orivon/')).toEqual({ title: 'Loading', by: 'Orivon from evil.example' })
  })

  it('shows a name under a top-level domain by whatever scheme its page was served under, a claimed one as well as a descriptor\'s', () => {
    const addresses = table(claim('fixproto'))
    expect(addresses.displayUrl('https://vitalik.eth/')).toBe('vitalik.eth')
    addresses.learnSchemes(() => 'fixproto')
    expect(addresses.displayUrl('https://vitalik.eth/')).toBe('fixproto://vitalik.eth/')
    expect(addresses.displayOrigin('https://vitalik.eth')).toBe('fixproto://vitalik.eth')
    addresses.learnSchemes(() => 'bzz')
    expect(addresses.displayUrl('https://vitalik.eth/')).toBe('bzz://vitalik.eth/')
  })

  it('words the loading screen of a name served under a claimed scheme as that integration\'s, and a bare name as the neutral one', () => {
    const addresses = table(claim('fixproto', { loadingScreen: { title: 'Reading a contract' } }))
    const neutral = addresses.loadingScreenFor('https://vitalik.eth/')
    addresses.learnSchemes(() => 'fixproto')
    expect(addresses.loadingScreenFor('https://vitalik.eth/')).toEqual({ title: 'Reading a contract', by: 'fixproto integration' })
    addresses.learnSchemes(() => undefined)
    expect(addresses.loadingScreenFor('https://vitalik.eth/')).toEqual(neutral)
  })

  it('serves a claimed scheme at a host under the address suffix and leaves every other host alone', () => {
    const addresses = table(claim('fixproto'))
    expect(addresses.onIntegrationPath('hello.fixproto.orivon')).toBe(true)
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

  it('is told apart from a host that is no address for a scheme no claim names, ipfs among them, since no descriptor serves it', () => {
    expect(table().integrationHost('ipfs.orivon')).toEqual({ scheme: 'ipfs' })
    expect(table().integrationHost(`${CID}.ipfs.orivon`)).toEqual({ scheme: 'ipfs', name: CID })
    expect(table(claim('ipfs')).integrationHost('ipfs.orivon')).toEqual({ scheme: 'ipfs', claim: claim('ipfs') })
  })

  it('is undefined for a descriptor scheme, for a host that is not under the suffix, and for a spelling no scheme or label has', () => {
    const addresses = table()
    for (const host of [`${REF}.bzz.orivon`, 'bzz.orivon', 'vitalik.eth', 'example.com', 'orivon', 'a.b.nope.orivon', '.nope.orivon', 'hello..nope.orivon', 'Bad_Scheme.orivon', '1abc.orivon', 'a_b.nope.orivon']) {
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

  it('keeps the site an integration came from, so every screen can name the integration with it', () => {
    const kept = acceptedClaims([claim('one', { by: { row: 'r1', name: 'Name', site: 'evil.example' } })])
    expect(kept.map((each) => each.by)).toEqual([{ row: 'r1', name: 'Name', site: 'evil.example' }])
  })

  it('refuses a claim whose site a screen may not show, since without it the integration would read as one the browser carries', () => {
    const lines = dropped([claim('two', { by: { row: 'r2', name: 'Name', site: 'x'.repeat(129) } }), claim('three', { by: { row: 'r3', name: 'Name', site: 'bad\u202esite' } }), claim('four', { by: { row: 'r4', name: 'Name', site: '' } })])
    expect(lines).toHaveLength(3)
    expect(acceptedClaims([claim('two', { by: { row: 'r2', name: 'Name', site: 'x'.repeat(129) } })])).toEqual([])
  })

  it('drops no field of a claim it keeps, and adds none that says whether a row is built in', () => {
    const [kept] = acceptedClaims([{ ...claim('fixproto'), builtIn: true, extra: 1, by: { row: 'r1', name: 'Name', builtIn: true } }])
    expect(kept).toEqual({ scheme: 'fixproto', followsNames: false, by: { row: 'r1', name: 'Name' } })
  })
})

describe('the name a screen gives the integration that serves a scheme', () => {
  const by = (name: string, site?: string): { name: string, site?: string } => ({ name, ...(site === undefined ? {} : { site }) })

  it('is the name alone for an integration no site offered, and the name from its site for one a site did', () => {
    expect(integrationLabel(by('web3:// on Ethereum'))).toBe('web3:// on Ethereum')
    expect(integrationLabel(by('web3:// on Ethereum', 'copy.example'))).toBe('web3:// on Ethereum from copy.example')
  })

  it('names a site\'s integration that calls itself Orivon as the site\'s', () => {
    expect(integrationLabel(by('Orivon', 'evil.example'))).toBe('Orivon from evil.example')
  })

  it('fits the room a screen has by shortening the name and never the site', () => {
    const label = integrationLabel(by('A long integration name chosen by its site', 'a.example'), 30)
    expect(label).toHaveLength(30)
    expect(label.endsWith(' from a.example')).toBe(true)
    expect(label).toContain('\u2026')
  })

  it('shortens the whole when the site alone leaves no room for a name', () => {
    const label = integrationLabel(by('Name', 'a-site-with-a-long-host.example'), 24)
    expect(label).toHaveLength(24)
    expect(label.startsWith('Name from a-site')).toBe(true)
  })

  it('cuts no surrogate pair in half and holds the longest name and site a claim carries', () => {
    const emoji = '\u{1F600}'
    expect(integrationLabel(by(emoji.repeat(10), 'a.example'), 25)).toMatch(/^(?:\u{1F600})+\u2026 from a\.example$/u)
    const longest = integrationLabel(by('n'.repeat(64), 's'.repeat(128)))
    expect(longest).toHaveLength(MAX_CLAIM_LABEL)
    expect(longest).toBe(`${'n'.repeat(64)} from ${'s'.repeat(128)}`)
  })
})
