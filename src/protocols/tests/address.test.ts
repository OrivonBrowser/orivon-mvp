import { describe, expect, it, vi } from 'vitest'
import { ProtocolAddresses, labelFor } from '../address.js'
import { BUILTIN_PROTOCOLS } from '../builtin.js'
import { installedNamesDescriptor } from '../installed-names.js'
import { NameRouter } from '../name-router.js'
import type { NameGroup } from '../name-router.js'
import { describeProtocol } from '../protocol.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)

describe('labelFor', () => {
  it('inlines a DNS name into one label the way IPFS subdomain gateways do, and leaves a CID alone', () => {
    expect(labelFor('en.wikipedia-on-ipfs.org')).toBe('en-wikipedia--on--ipfs-org')
    expect(labelFor(CID)).toBe(CID)
  })

  it('is undefined for a name that cannot be one host label', () => {
    expect(labelFor('QmUpperCase')).toBeUndefined()
    expect(labelFor('a'.repeat(64))).toBeUndefined()
    expect(labelFor('')).toBeUndefined()
  })

  it('never gives two names one label, and never a label Chromium would parse as punycode', () => {
    expect(labelFor('a-.b')).toBe('a---b')
    expect(labelFor('a.-b')).toBeUndefined()
    expect(labelFor('a..b')).toBeUndefined()
    expect(labelFor('a-b')).toBe('a--b')
    expect(labelFor('xn--mnchen-3ya.de')).toBeUndefined()
    expect(labelFor('xn-.a')).toBeUndefined()
  })
})

describe('ProtocolAddresses', () => {
  it('routes each top-level domain and the one address suffix to the verifier, and nothing else', () => {
    expect(addresses.routedSuffixes()).toEqual(['eth', 'orivon'])
    for (const host of ['vitalik.eth', 'Vitalik.ETH', `${CID}.ipfs.orivon`, 'ipfs.orivon', 'unknown.scheme.orivon']) expect(addresses.routesToVerifier(host)).toBe(true)
    // `MAP *.eth` does not match a trailing dot, so neither may this: the loader would skip a public-address check for a host DNS resolves.
    for (const host of ['eth', 'orivon', 'example.com', 'eth.example.com', 'orivon.example', 'a..eth', 'vitalik.eth.', `${CID}.ipfs.orivon.`]) expect(addresses.routesToVerifier(host)).toBe(false)
  })

  it('names a host under a routed suffix in every spelling, the root-dot one included, for refusing it', () => {
    for (const host of ['vitalik.eth', 'Vitalik.ETH.', 'vitalik.eth..', 'a..eth', `${CID}.ipfs.orivon.`, 'ipfs.orivon']) expect(addresses.namesServedHost(host), host).toBe(true)
    for (const host of ['eth', 'eth.', 'orivon', 'example.com', 'example.com.', 'vitalik.eth.example.com.', 'orivon.example', '']) expect(addresses.namesServedHost(host), host).toBe(false)
  })

  it('names a host under a suffix that is routed or claimed in every spelling, the claim included, which a mapped suffix alone does not', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(installedNamesDescriptor(['.fixturens']))
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    for (const host of ['vitalik.eth', 'Vitalik.ETH.', 'vitalik.eth..', 'vitalik.eth....', 'vitalik.eth..x', 'a.b.eth..x.y', 'a..eth', 'site.fixturens.', 'site.fixturens..', 'id.orv', 'id.orv.', 'id.orv...', 'id.orv..x.', 'a..orv', `${CID}.ipfs.orivon.`]) expect(mine.namesClaimedHost(host), host).toBe(true)
    for (const host of ['eth', 'orv.', 'example.com', 'example.com.', 'id.orv.example.com.', 'vitalik.eth.example.com', 'vitalik.eth.x..y', 'id.sol', '']) expect(mine.namesClaimedHost(host), host).toBe(false)
    for (const host of ['id.orv', 'id.orv.', 'id.orv..', 'id.orv..x']) expect(mine.namesServedHost(host), host).toBe(false)
    for (const host of ['vitalik.eth..x', 'site.fixturens..x.']) expect(mine.namesServedHost(host), host).toBe(true)
    mine.claimNamespaces(undefined)
    expect(mine.namesClaimedHost('id.orv.')).toBe(false)
  })

  it('names the claimed namespace that was not mapped which a host is under, in every spelling, and none for a mapped one', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(installedNamesDescriptor(['.fixturens']))
    mine.claimNamespaces(installedNamesDescriptor(['.orv', '.fixturens']))
    for (const host of ['id.orv', 'ID.ORV.', 'id.orv..', 'a.b.orv...', 'id.orv..x', 'a..orv']) expect(mine.pendingSuffixOf(host), host).toBe('orv')
    for (const host of ['site.fixturens', 'site.fixturens.', 'site.fixturens..x', 'vitalik.eth.', `${CID}.ipfs.orivon`, 'orv', 'example.com', 'id.sol', '']) expect(mine.pendingSuffixOf(host), host).toBeUndefined()
    mine.claimNamespaces(undefined)
    expect(mine.pendingSuffixOf('id.orv')).toBeUndefined()
  })

  it('reads a host as its namespace and name', () => {
    expect(addresses.servedName('Vitalik.ETH')).toEqual({ namespace: '.eth', name: 'vitalik.eth' })
    expect(addresses.servedName(`${CID}.ipfs.orivon`)).toEqual({ namespace: 'ipfs:', name: CID })
    expect(addresses.servedName('en-wikipedia--on--ipfs-org.ipns.orivon')).toEqual({ namespace: 'ipns:', name: 'en.wikipedia-on-ipfs.org' })
    for (const host of ['ipfs.orivon', 'a.b.ipfs.orivon', `${CID}.nope.orivon`, 'example.com', 'eth', 'vitalik.eth.', `${CID}.ipfs.orivon.`]) expect(addresses.servedName(host)).toBeUndefined()
  })

  it('names the scheme endpoint, and only for a registered scheme', () => {
    expect(addresses.schemeEndpoint('ipfs.orivon')).toBe('ipfs')
    expect(addresses.schemeEndpoint('IPNS.orivon')).toBe('ipns')
    expect(addresses.schemeEndpoint('ipns.orivon.')).toBeUndefined()
    expect(addresses.schemeEndpoint('nope.orivon')).toBeUndefined()
    expect(addresses.schemeEndpoint(`${CID}.ipfs.orivon`)).toBeUndefined()
  })

  it('gives the origin of a canonical name, or undefined when it cannot be a host', () => {
    expect(addresses.originFor('ipfs', CID)).toBe(`https://${CID}.ipfs.orivon`)
    expect(addresses.originFor('ipns', 'docs.ipfs.tech')).toBe('https://docs-ipfs-tech.ipns.orivon')
    expect(addresses.originFor('nope', CID)).toBeUndefined()
    expect(addresses.originFor('ipfs', 'Qm')).toBeUndefined()
  })

  it('turns a typed or linked address into its scheme endpoint, keeping the name as written', () => {
    expect(addresses.servedUrl(`ipfs://${CID}`)).toBe(`https://ipfs.orivon/${CID}/`)
    expect(addresses.servedUrl('IPNS://Docs.IPFS.tech/a/b?c=d#e')).toBe('https://ipns.orivon/Docs.IPFS.tech/a/b?c=d#e')
    expect(addresses.servedUrl('ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG?x')).toBe('https://ipfs.orivon/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/?x')
  })

  it('sends an address scheme written over a top-level-domain name straight to that name\'s own origin', () => {
    expect(addresses.servedUrl('ipfs://vitalik.eth/x')).toBe('https://vitalik.eth/x')
    expect(addresses.servedUrl('ipns://Vitalik.ETH/x')).toBe('https://vitalik.eth/x')
    expect(addresses.servedUrl('ipfs://vitalik.eth')).toBe('https://vitalik.eth/')
  })

  it.each(['https://example.com', 'magnet:?xt=1', 'ipfs://', 'ipfs:///path', 'ipfs://a b', 'ipfs://a%2fb', 'ipfs://user@cid', 'javascript://x', `ipfs://${'a'.repeat(254)}`])('does not serve %s', (input) => {
    expect(addresses.servedUrl(input)).toBeUndefined()
  })

  it('shows a served URL as its address, and every other URL as it is', () => {
    expect(addresses.displayUrl(`https://${CID}.ipfs.orivon/docs/a.html?x=1#top`)).toBe(`ipfs://${CID}/docs/a.html?x=1#top`)
    expect(addresses.displayUrl('https://en-wikipedia--on--ipfs-org.ipns.orivon/')).toBe('ipns://en.wikipedia-on-ipfs.org/')
    expect(addresses.displayUrl('https://ipfs.orivon/QmAbc/x')).toBe('ipfs://QmAbc/x')
    for (const url of ['https://example.com/', `http://${CID}.ipfs.orivon/`, `https://${CID}.ipfs.orivon:8443/`, 'https://ipfs.orivon/', 'not a url']) {
      expect(addresses.displayUrl(url)).toBe(url)
    }
  })

  it('shows a .eth name nothing has been learned about as its plain origin, never under a network it may not live on', () => {
    expect(addresses.displayUrl('https://name.eth/blog/?a=1#b')).toBe('https://name.eth/blog/?a=1#b')
    expect(addresses.displayOrigin('https://name.eth')).toBe('https://name.eth')
  })

  it('leaves a .eth name unchanged when it is not https on its default port, or has a trailing dot', () => {
    for (const url of ['http://freetube.eth/', 'https://vitalik.eth:8443/', 'https://vitalik.eth./']) {
      expect(addresses.displayUrl(url)).toBe(url)
    }
  })

  it('strips userinfo from what it shows, so a lookalike host before the @ cannot pass as the real one', () => {
    expect(addresses.displayUrl('https://www.bank.example@evil.example/login')).toBe('https://evil.example/login')
    expect(addresses.displayUrl('https://user:pass@example.com/path?q=1#f')).toBe('https://example.com/path?q=1#f')
    // A served host behind userinfo still shortens once the userinfo is gone.
    expect(addresses.displayUrl(`https://x@${CID}.ipfs.orivon/a`)).toBe(`ipfs://${CID}/a`)
  })

  it('shows a served origin as its address', () => {
    expect(addresses.displayOrigin(`https://${CID}.ipfs.orivon`)).toBe(`ipfs://${CID}`)
  })

  it('round-trips: the address a served URL shows loads that same served URL once canonical', () => {
    const shown = addresses.displayUrl(`https://${CID}.ipfs.orivon/a?b`)
    expect(addresses.servedUrl(shown)).toBe(`https://ipfs.orivon/${CID}/a?b`)
  })

  it('round-trips a .eth name: the address it is shown as loads its own origin back', () => {
    const learned = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    learned.learnSchemes(() => 'ipfs')
    const shown = learned.displayUrl('https://vitalik.eth/blog/')
    expect(shown).toBe('ipfs://vitalik.eth/blog/')
    expect(learned.servedUrl(shown)).toBe('https://vitalik.eth/blog/')
  })
})

describe('a learned scheme', () => {
  function learning (known: Record<string, string>): ProtocolAddresses {
    const learned = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    learned.learnSchemes((name) => known[name])
    return learned
  }

  it('shows a .eth name under the scheme learned for it, keeping path, query and hash, and others as their plain origin', () => {
    const learned = learning({ 'swarm.eth': 'bzz' })
    expect(learned.displayUrl('https://swarm.eth/a/?b=1#c')).toBe('bzz://swarm.eth/a/?b=1#c')
    expect(learned.displayOrigin('https://swarm.eth')).toBe('bzz://swarm.eth')
    expect(learned.displayUrl('https://other.eth/')).toBe('https://other.eth/')
  })

  it('shows an IPFS-learned name as ipfs and loads the shown address back to the same origin', () => {
    const learned = learning({ 'a.eth': 'ipfs', 'b.eth': 'bzz' })
    expect(learned.displayUrl('https://a.eth/')).toBe('ipfs://a.eth/')
    expect(learned.servedUrl(learned.displayUrl('https://b.eth/x'))).toBe('https://b.eth/x')
  })

  it('ignores a scheme no protocol serves, and one learned for an address', () => {
    const learned = learning({ 'x.eth': 'gopher', [CID]: 'bzz' })
    expect(learned.displayUrl('https://x.eth/')).toBe('https://x.eth/')
    expect(learned.displayUrl(`https://${CID}.ipfs.orivon/`)).toBe(`ipfs://${CID}/`)
  })

  it('leaves every address and origin that is not a .eth name unchanged', () => {
    const learned = learning({ 'swarm.eth': 'bzz' })
    for (const url of ['https://example.com/', `https://${CID}.bzz.orivon/p`, `https://ipfs.orivon/${CID}/`, 'https://swarm.eth:8443/']) {
      expect(learned.displayUrl(url)).toBe(new ProtocolAddresses(BUILTIN_PROTOCOLS).displayUrl(url))
    }
  })

  it('gives the loading screen of the learned scheme protocol, else the .eth neutral one', () => {
    const learned = learning({ 'swarm.eth': 'bzz', 'ipfs-site.eth': 'ipfs' })
    expect(learned.loadingScreenFor('https://swarm.eth/')?.title).toBe('Loading from Swarm')
    expect(learned.loadingScreenFor('https://ipfs-site.eth/')?.title).toBe('Loading from IPFS')
    expect(learned.loadingScreenFor('https://other.eth/')).toBe(addresses.loadingScreenFor('https://other.eth/'))
  })
})

describe('loadingScreenFor', () => {
  const IPFS_SCREEN = BUILTIN_PROTOCOLS.find((p) => p.id === 'ipfs')?.loadingScreen

  it('gives the screen of the protocol serving an address host', () => {
    expect(IPFS_SCREEN?.title).toBeTruthy()
    expect(addresses.loadingScreenFor(`https://${CID}.ipfs.orivon/docs/`)).toBe(IPFS_SCREEN)
    expect(addresses.loadingScreenFor('https://en-wikipedia--on--ipfs-org.ipns.orivon/')).toBe(IPFS_SCREEN)
  })

  it('gives it for the scheme endpoint, which redirects to the origin', () => {
    expect(addresses.loadingScreenFor(`https://ipfs.orivon/${CID}/`)).toBe(IPFS_SCREEN)
    expect(addresses.loadingScreenFor('https://ipns.orivon/example.com')).toBe(IPFS_SCREEN)
  })

  it('shows a .eth name a screen that names no network, since it shows before the name is looked up', () => {
    const screen = addresses.loadingScreenFor('https://vitalik.eth/')
    expect(screen?.title).toBeTruthy()
    expect(`${screen?.title} ${screen?.detail ?? ''}`).not.toMatch(/ipfs|swarm/i)
  })

  it('gives a bzz address the Swarm screen', () => {
    expect(addresses.loadingScreenFor(`https://${CID}.bzz.orivon/`)?.title).toBe('Loading from Swarm')
    expect(addresses.loadingScreenFor(`https://bzz.orivon/${CID}/`)?.title).toBe('Loading from Swarm')
  })

  it('gives a top-level-domain name its protocol own screen, and the learned scheme protocol screen once there is one', () => {
    const own = { title: 'Reading the chain' }
    const mine = new ProtocolAddresses([
      describeProtocol({ id: 'ipfs', schemes: ['ipfs'], topLevelDomains: [], loadingScreen: { title: 'Loading from IPFS' } }),
      describeProtocol({ id: 'ens', schemes: [], topLevelDomains: ['eth'], loadingScreen: own })
    ])
    expect(mine.loadingScreenFor('https://name.eth/')).toEqual(own)
    mine.learnSchemes(() => 'ipfs')
    expect(mine.loadingScreenFor('https://name.eth/')?.title).toBe('Loading from IPFS')
    expect(mine.loadingScreenFor(`https://${CID}.ipfs.orivon/`)?.title).toBe('Loading from IPFS')
  })

  it('gives a plain Loading, with no line under it, when the protocol serving the name declares none', () => {
    const bare = new ProtocolAddresses([describeProtocol({ id: 'plain', schemes: ['plain'], topLevelDomains: [] })])
    expect(bare.loadingScreenFor(`https://${CID}.plain.orivon/`)).toEqual({ title: 'Loading' })
    expect(bare.loadingScreenFor(`https://plain.orivon/${CID}/`)).toEqual({ title: 'Loading' })
  })

  it('gives a name of a namespace an installed integration brought the plain Loading', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(installedNamesDescriptor(['.sol']))
    expect(mine.loadingScreenFor('https://site.sol/docs/')).toEqual({ title: 'Loading' })
    expect(mine.loadingScreenFor('https://site.nope/')).toBeUndefined()
  })

  it('is undefined for a URL that is not a served address', () => {
    for (const url of [
      'https://example.com/', `http://${CID}.ipfs.orivon/`, `https://${CID}.ipfs.orivon:8443/`, `https://${CID}.nope.orivon/`,
      'https://ipfs.orivon/', 'https://ipfs.orivon', 'ipfs://' + CID, 'not a url', '', 'https://a..eth/'
    ]) expect(addresses.loadingScreenFor(url)).toBeUndefined()
  })
})

describe('mapNamespaces', () => {
  const mapped = (namespaces: readonly string[]): ProtocolAddresses => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(installedNamesDescriptor(namespaces))
    return mine
  }

  it('routes a mapped namespace to the verifier and serves its names as it does a .eth name', () => {
    const mine = mapped(['.fixturens', '.sol'])
    expect(mine.routedSuffixes()).toEqual(['eth', 'fixturens', 'sol', 'orivon'])
    expect(mine.routesToVerifier('site.fixturens')).toBe(true)
    expect(mine.servedName('Site.FixtureNS')).toEqual({ namespace: '.fixturens', name: 'site.fixturens' })
    expect(mine.nameOrigin('site.fixturens')).toBe('https://site.fixturens')
    expect(mine.servedUrl('ipfs://site.fixturens/a')).toBe('https://site.fixturens/a')
    expect(mine.displayUrl('https://site.fixturens/a')).toBe('https://site.fixturens/a')
    expect(mine.mappedNamespaces()).toEqual(['.fixturens', '.sol'])
  })

  it('leaves a namespace unrouted until it is mapped, and routes no host that only ends in digits', () => {
    expect(addresses.routesToVerifier('site.fixturens')).toBe(false)
    expect(mapped(['.123']).routesToVerifier('10.0.0.123')).toBe(false)
    expect(mapped(['.fixturens']).routesToVerifier('fixturens')).toBe(false)
  })

  it('maps nothing from an empty list, and says so', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(undefined)
    expect(mine.routedSuffixes()).toEqual(['eth', 'orivon'])
    expect(mine.mappedNamespaces()).toEqual([])
  })

  it('is refused a second time, so a namespace installed during this run is not mapped until the next start', () => {
    const mine = mapped(['.fixturens'])
    expect(() => { mine.mapNamespaces(installedNamesDescriptor(['.sol'])) }).toThrow(/once/)
    expect(mine.routesToVerifier('name.sol')).toBe(false)
    expect(mine.mappedNamespaces()).toEqual(['.fixturens'])
    const unmapped = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    unmapped.mapNamespaces(undefined)
    expect(() => { unmapped.mapNamespaces(installedNamesDescriptor(['.sol'])) }).toThrow(/once/)
  })

  it('does not map a scheme from the descriptor, nor a domain a protocol already serves', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(describeProtocol({ id: 'installed-names', schemes: ['sneaky'], topLevelDomains: ['eth', 'sol'] }))
    expect(mine.routedSuffixes()).toEqual(['eth', 'sol', 'orivon'])
    expect(mine.servesScheme('sneaky')).toBe(false)
    expect(mine.mappedNamespaces()).toEqual(['.sol'])
  })
})

describe('claimNamespaces', () => {
  const claimed = (mapped: readonly string[], claims: readonly string[]): ProtocolAddresses => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(installedNamesDescriptor(mapped))
    mine.claimNamespaces(installedNamesDescriptor(claims))
    return mine
  }

  it('is repeatable, and each call replaces the claimed set', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(undefined)
    mine.claimNamespaces(installedNamesDescriptor(['.orv', '.sol']))
    expect(mine.namesClaimedHost('id.orv')).toBe(true)
    expect(mine.namesClaimedHost('name.sol')).toBe(true)
    mine.claimNamespaces(installedNamesDescriptor(['.sol']))
    expect(mine.namesClaimedHost('id.orv')).toBe(false)
    expect(mine.namesClaimedHost('name.sol')).toBe(true)
    mine.claimNamespaces(undefined)
    expect(mine.namesClaimedHost('name.sol')).toBe(false)
    expect(mine.pendingNamespaces()).toEqual([])
  })

  it('can be called before the namespaces are mapped, and after', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    mine.mapNamespaces(installedNamesDescriptor(['.sol']))
    mine.claimNamespaces(installedNamesDescriptor(['.orv', '.sol']))
    expect(mine.mappedNamespaces()).toEqual(['.sol'])
    expect(mine.pendingNamespaces()).toEqual(['.orv'])
  })

  it('never adds a scheme or a domain a protocol already serves, whatever the descriptor says', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(undefined)
    mine.claimNamespaces(describeProtocol({ id: 'installed-names', schemes: ['sneaky'], topLevelDomains: ['eth', 'sol'] }))
    expect(mine.servesScheme('sneaky')).toBe(false)
    expect(mine.pendingNamespaces()).toEqual(['.sol'])
    expect(mine.routedSuffixes()).toEqual(['eth', 'orivon'])
  })

  it('leaves what is mapped as it was: nothing a claim names is routed, served or shown as a mapped name is', () => {
    const mine = claimed(['.fixturens'], ['.orv', '.fixturens'])
    expect(mine.routedSuffixes()).toEqual(['eth', 'fixturens', 'orivon'])
    expect(mine.mappedNamespaces()).toEqual(['.fixturens'])
    expect(mine.routesToVerifier('id.orv')).toBe(false)
    expect(mine.servedName('id.orv')).toBeUndefined()
    expect(mine.nameOrigin('id.orv')).toBeUndefined()
    expect(mine.servedUrl('ipfs://id.orv/')).toBe('https://ipfs.orivon/id.orv/')
    expect(mine.loadingScreenFor('https://id.orv/')).toBeUndefined()
    expect(mine.routesToVerifier('site.fixturens')).toBe(true)
    expect(mine.servedName('site.fixturens')).toEqual({ namespace: '.fixturens', name: 'site.fixturens' })
  })

  it('tells a listener after each claim that changed the set, and after no other', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(undefined)
    const told: string[] = []
    const stop = mine.onClaimsChanged(() => { told.push(mine.pendingNamespaces().join(',')) })
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    mine.claimNamespaces(installedNamesDescriptor(['.orv', '.sol']))
    mine.claimNamespaces(undefined)
    mine.claimNamespaces(undefined)
    expect(told).toEqual(['.orv', '.orv,.sol', ''])
    stop()
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    expect(told).toHaveLength(3)
  })

  it('is refused as a second map: the claim does not use up the one map', () => {
    const mine = claimed(['.fixturens'], ['.orv'])
    expect(() => { mine.mapNamespaces(installedNamesDescriptor(['.orv'])) }).toThrow(/once/)
    expect(mine.routesToVerifier('id.orv')).toBe(false)
    expect(mine.pendingNamespaces()).toEqual(['.orv'])
  })
})

const integrationGroup = (key: string): NameGroup => ({ key, rows: [{ kind: 'integration', id: `resolver${key}`, state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] })
const engineGroup = (key: string): NameGroup => ({ key, rows: [{ kind: 'engine', id: 'builtin:engine', state: 'on' }, { kind: 'integration', id: `resolver${key}`, state: 'on' }] })

describe('onIntegrationPath', () => {
  /** No launch map at all: a table of the shared suffix alone, so only the router's groups say what else is on the path. */
  const live = (groups: readonly NameGroup[]): { readonly mine: ProtocolAddresses, readonly router: NameRouter } => {
    const router = new NameRouter()
    router.setGroups(groups)
    return { mine: new ProtocolAddresses([], router), router }
  }

  it('is true for a host under a domain a resolver is above the engine for, in every spelling the router reads', () => {
    const { mine } = live([integrationGroup('.orv')])
    for (const host of ['id.orv', 'ID.ORV', 'a.b.orv', 'id.orv.', 'id.orv..', 'id.orv....', 'a..orv', 'id.orv..x', 'id.orv\u3002', 'id\uff0eorv', 'id.orv:443', `${CID}.ipfs.orivon`, 'ipfs.orivon']) expect(mine.onIntegrationPath(host), host).toBe(true)
  })

  it('is false for the engine path, a single label, an address and anything that is no host', () => {
    const { mine } = live([integrationGroup('.orv'), engineGroup('.com')])
    for (const host of ['example.com', 'example.com.', 'orv', 'orv.', 'id.orv.example.com', 'localhost', '10.0.0.1', '[::1]', '::1', '1.2.3.4.', '']) expect(mine.onIntegrationPath(host), host).toBe(false)
  })

  it('follows the router while the browser runs: a domain added, moved below the engine, or taken away', () => {
    const { mine, router } = live([])
    expect(mine.onIntegrationPath('id.orv')).toBe(false)
    router.setGroups([integrationGroup('.orv')])
    expect(mine.onIntegrationPath('id.orv')).toBe(true)
    router.setGroups([engineGroup('.orv')])
    expect(mine.onIntegrationPath('id.orv')).toBe(false)
    router.setGroups([integrationGroup('.orv'), integrationGroup('.ox')])
    expect(mine.onIntegrationPath('shop.ox')).toBe(true)
    router.setGroups([])
    expect(mine.onIntegrationPath('shop.ox')).toBe(false)
  })

  it('is true for every name with a dot while a resolver of every other name is above the engine, and for no address or single label', () => {
    const { mine } = live([integrationGroup('*')])
    for (const host of ['example.com', 'example.com.', 'a.b.lan']) expect(mine.onIntegrationPath(host), host).toBe(true)
    for (const host of ['localhost', '10.0.0.1', '[::1]']) expect(mine.onIntegrationPath(host), host).toBe(false)
  })

  it('is never narrower than the launch map while it exists: a name under a mapped or claimed suffix stays on the path whatever the router says', () => {
    const router = new NameRouter()
    router.setGroups([engineGroup('.eth'), engineGroup('.fixturens')])
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS, router)
    mine.mapNamespaces(installedNamesDescriptor(['.fixturens']))
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    for (const host of ['vitalik.eth', 'vitalik.eth.', 'site.fixturens', 'id.orv', 'id.orv.']) expect(mine.onIntegrationPath(host), host).toBe(true)
    expect(mine.onIntegrationPath('example.com')).toBe(false)
  })
})

describe('pathOfHost', () => {
  const launched = (groups: readonly NameGroup[], mapped: readonly string[], claimed: readonly string[] = []): ProtocolAddresses => {
    const router = new NameRouter()
    router.setGroups(groups)
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS, router)
    mine.mapNamespaces(installedNamesDescriptor(mapped))
    mine.claimNamespaces(installedNamesDescriptor(claimed))
    return mine
  }

  it('is the router\'s path when the launch maps nothing', () => {
    const mine = launched([integrationGroup('.orv'), engineGroup('.com')], [])
    expect(mine.pathOfHost('id.orv')).toBe('integration')
    expect(mine.pathOfHost('example.com')).toBe('engine')
    expect(mine.pathOfHost('id.sol')).toBe('engine')
  })

  it('keeps a name under a namespace the launch maps, or one a resolver claims, on the integration path while no group names the domain', () => {
    const mine = launched([], ['.fixturens'], ['.orv'])
    for (const host of ['site.fixturens', 'site.fixturens.', 'vitalik.eth', 'id.orv', 'a..orv']) expect(mine.pathOfHost(host), host).toBe('integration')
    expect(mine.pathOfHost('example.com')).toBe('engine')
  })

  it('leaves a domain a group puts on the engine path there, mapped or not, in any spelling', () => {
    const mine = launched([engineGroup('.eth'), engineGroup('.fixturens')], ['.fixturens'])
    for (const host of ['vitalik.eth', 'VITALIK.ETH.', 'site.fixturens', 'a..fixturens']) expect(mine.pathOfHost(host), host).toBe('engine')
    expect(mine.pathOfHost(`${CID}.ipfs.orivon`)).toBe('integration')
  })
})

describe('servedByVerifier', () => {
  const live = (groups: readonly NameGroup[]): { readonly mine: ProtocolAddresses, readonly router: NameRouter } => {
    const router = new NameRouter()
    router.setGroups(groups)
    return { mine: new ProtocolAddresses([], router), router }
  }

  it('is true for a host on the integration path no front has decided, and for one decided content', () => {
    const { mine, router } = live([integrationGroup('.orv')])
    expect(mine.servedByVerifier('id.orv')).toBe(true)
    router.record('id.orv', 'content', undefined)
    expect(mine.servedByVerifier('id.orv')).toBe(true)
  })

  it('is false for a host decided an address or by the engine on the host\'s own road, which is fetched as any other site', () => {
    const { mine, router } = live([integrationGroup('.orv')])
    router.record('shop.orv', 'address', undefined)
    router.record('plain.orv', 'engine', undefined)
    expect(mine.servedByVerifier('shop.orv')).toBe(false)
    expect(mine.servedByVerifier('plain.orv')).toBe(false)
    expect(mine.servedByVerifier('id.orv')).toBe(true)
  })

  it('reads the decision of the host\'s own road alone, not the one a tunnel\'s front made', () => {
    const { mine, router } = live([integrationGroup('.orv')])
    router.record('shop.orv', 'address', 'nym')
    expect(mine.servedByVerifier('shop.orv')).toBe(true)
  })

  it('is false for a host that is not on the integration path, whatever was recorded for it', () => {
    const { mine, router } = live([engineGroup('.com')])
    router.record('example.com', 'content', undefined)
    expect(mine.servedByVerifier('example.com')).toBe(false)
  })
})

describe('mayCarryVerifierMarks', () => {
  const launched = (groups: readonly NameGroup[], mapped: readonly string[] = []): ProtocolAddresses => {
    const router = new NameRouter()
    router.setGroups(groups)
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS, router)
    mine.mapNamespaces(installedNamesDescriptor(mapped))
    return mine
  }

  it('is true for a host the front decided content, a name the launch never mapped included', () => {
    const mine = launched([integrationGroup('.com')])
    expect(mine.mayCarryVerifierMarks('shop.com', 'content')).toBe(true)
    expect(mine.mayCarryVerifierMarks('SHOP.COM.', 'content')).toBe(true)
  })

  it('is false for a host the front decided an address or the engine, a launch-mapped name included', () => {
    const mine = launched([integrationGroup('.com'), integrationGroup('.eth')])
    for (const host of ['shop.com', 'vitalik.eth', `${CID}.ipfs.orivon`]) {
      expect(mine.mayCarryVerifierMarks(host, 'address'), host).toBe(false)
      expect(mine.mayCarryVerifierMarks(host, 'engine'), host).toBe(false)
    }
  })

  it('is true with no decision only for a name the launch maps, which Chromium sends to the verifier whatever a front says', () => {
    const mine = launched([integrationGroup('.com'), integrationGroup('.eth')], ['.fixturens'])
    for (const host of ['vitalik.eth', 'site.fixturens', `${CID}.ipfs.orivon`, 'ipfs.orivon']) expect(mine.mayCarryVerifierMarks(host, undefined), host).toBe(true)
    for (const host of ['shop.com', 'example.org', 'id.orv', 'vitalik.eth.']) expect(mine.mayCarryVerifierMarks(host, undefined), host).toBe(false)
  })

  it('is false for a host that is not on the integration path, a content decision for it notwithstanding', () => {
    const mine = launched([engineGroup('.com')])
    expect(mine.mayCarryVerifierMarks('shop.com', 'content')).toBe(false)
  })
})

describe('the checks every https request asks', () => {
  it('build no list of suffixes: a host is tested by its labels against sets made when the launch map or the claims change', () => {
    const router = new NameRouter()
    router.setGroups([engineGroup('.com')])
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS, router)
    mine.mapNamespaces(installedNamesDescriptor(['.fixturens']))
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    const lists = vi.spyOn(mine, 'routedSuffixes')
    const engines = vi.spyOn(router, 'engineDomains')
    for (const host of ['example.com', 'a.b.example.com.', 'id.orv', 'ID.ORV..', 'vitalik.eth..x', 'site.fixturens', 'localhost', '10.0.0.1', '']) {
      mine.onIntegrationPath(host)
      mine.routesToVerifier(host)
      mine.namesServedHost(host)
      mine.namesClaimedHost(host)
      mine.pendingSuffixOf(host)
    }
    expect(lists).not.toHaveBeenCalled()
    expect(engines).not.toHaveBeenCalled()
  })

  it('still read every spelling the lists read: the suffix after a dot, with trailing dots, or followed by an empty label', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    mine.mapNamespaces(installedNamesDescriptor(['.fixturens']))
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    for (const host of ['a.eth', 'A.ETH', 'a.eth.', 'a.eth....', 'a..eth', 'a.eth..x', 'a.b.eth..x.y', 'x.fixturens..', 'a.orv...', 'x.orv..y']) expect(mine.namesClaimedHost(host), host).toBe(true)
    for (const host of ['eth', 'eth.', 'eth..', 'a.eth.b', 'a.eth.b..', 'x.sol', 'x.orv.example', '', '.']) expect(mine.namesClaimedHost(host), host).toBe(false)
    for (const host of ['a.eth', 'ipfs.orivon', 'x.fixturens']) expect(mine.routesToVerifier(host), host).toBe(true)
    for (const host of ['a.eth.', 'a..eth', '.a.eth', 'a.eth..x', 'eth', '']) expect(mine.routesToVerifier(host), host).toBe(false)
  })
})

describe('pendingNamespaces', () => {
  it('is the claimed namespaces that are not mapped, as .name, in the order they were claimed', () => {
    const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    expect(mine.pendingNamespaces()).toEqual([])
    mine.mapNamespaces(installedNamesDescriptor(['.sol']))
    mine.claimNamespaces(installedNamesDescriptor(['.orv', '.sol', '.bonk']))
    expect(mine.pendingNamespaces()).toEqual(['.orv', '.bonk'])
  })
})
