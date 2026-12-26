import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAIN_ORIGIN, ProtocolAddresses, isShownScheme, labelFor } from '../address.js'
import { SWARM } from '../../packages/swarm/reader/tests/swarm-protocol.test-helpers.js'
import { IPFS } from '../../packages/ipfs/reader/tests/ipfs-protocol.test-helpers.js'
import { NameRouter } from '../name-router.js'
import type { NameGroup } from '../name-router.js'
import { describeProtocol } from '../protocol.js'
import type { SchemeClaim } from '../scheme-claims.js'
import { routeDomains, routeNothing } from './name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
/** The protocols a build with the IPFS and Swarm packages has: the table is the browser's, the descriptors the packages'. `.eth` is no protocol's: the router serves it. */
const PROTOCOLS = [IPFS, SWARM]
const addresses = new ProtocolAddresses(PROTOCOLS)
const integrationGroup = (key: string): NameGroup => ({ key, rows: [{ kind: 'integration', id: `resolver${key}`, state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] })
const engineGroup = (key: string): NameGroup => ({ key, rows: [{ kind: 'engine', id: 'builtin:engine', state: 'on' }, { kind: 'integration', id: `resolver${key}`, state: 'on' }] })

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
  it('reads a host as its namespace and name', () => {
    expect(addresses.servedName('Vitalik.ETH')).toEqual({ namespace: '.eth', name: 'vitalik.eth' })
    expect(addresses.servedName(`${CID}.ipfs.orivon`)).toEqual({ namespace: 'ipfs:', name: CID })
    expect(addresses.servedName('en-wikipedia--on--ipfs-org.ipns.orivon')).toEqual({ namespace: 'ipns:', name: 'en.wikipedia-on-ipfs.org' })
    for (const host of ['ipfs.orivon', 'a.b.ipfs.orivon', `${CID}.nope.orivon`, 'example.com', 'eth', 'vitalik.eth.', `${CID}.ipfs.orivon.`]) expect(addresses.servedName(host)).toBeUndefined()
  })

  it('reads a name under a domain the router puts on the integration path as that domain\'s name, whatever installed it, and no other', () => {
    const router = new NameRouter()
    router.setGroups([integrationGroup('.fixturens'), engineGroup('.com')])
    const live = new ProtocolAddresses(PROTOCOLS, router)
    expect(live.servedName('Site.FixtureNS')).toEqual({ namespace: '.fixturens', name: 'site.fixturens' })
    expect(live.nameOrigin('site.fixturens')).toBe('https://site.fixturens')
    expect(live.servedUrl('ipfs://site.fixturens/a')).toBe('https://site.fixturens/a')
    for (const host of ['example.com', 'fixturens', 'site.fixturens.', 'a..fixturens', 'id.orv']) expect(live.servedName(host), host).toBeUndefined()
    router.setGroups([engineGroup('.fixturens')])
    expect(live.servedName('site.fixturens')).toBeUndefined()
    // `.eth` is no name of the build's own: it is served while the router holds a resolver of it above the engine, and not otherwise.
    expect(live.servedName('vitalik.eth')).toBeUndefined()
    router.setGroups([integrationGroup('.eth'), engineGroup('.fixturens')])
    expect(live.servedName('vitalik.eth')).toEqual({ namespace: '.eth', name: 'vitalik.eth' })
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

  it('shows a .eth name nothing is known about as the bare name, never under a network it may not live on', () => {
    expect(addresses.displayUrl('https://name.eth/blog/?a=1#b')).toBe('name.eth/blog/?a=1#b')
    expect(addresses.displayUrl('https://name.eth/blog/')).toBe('name.eth/blog/')
    expect(addresses.displayUrl('https://name.eth/')).toBe('name.eth')
    expect(addresses.displayUrl('https://name.eth')).toBe('name.eth')
    expect(addresses.displayUrl('https://name.eth/?a=1')).toBe('name.eth/?a=1')
    expect(addresses.displayUrl('https://name.eth/#b')).toBe('name.eth/#b')
    expect(addresses.displayOrigin('https://name.eth')).toBe('name.eth')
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
    const learned = new ProtocolAddresses(PROTOCOLS)
    learned.learnSchemes(() => 'ipfs')
    const shown = learned.displayUrl('https://vitalik.eth/blog/')
    expect(shown).toBe('ipfs://vitalik.eth/blog/')
    expect(learned.servedUrl(shown)).toBe('https://vitalik.eth/blog/')
  })
})

describe('a learned scheme', () => {
  function learning (known: Record<string, string>): ProtocolAddresses {
    const learned = new ProtocolAddresses(PROTOCOLS)
    learned.learnSchemes((name) => known[name])
    return learned
  }

  it('shows a .eth name under the scheme learned for it, keeping path, query and hash, and a name nothing is known about bare', () => {
    const learned = learning({ 'swarm.eth': 'bzz' })
    expect(learned.displayUrl('https://swarm.eth/a/?b=1#c')).toBe('bzz://swarm.eth/a/?b=1#c')
    expect(learned.displayOrigin('https://swarm.eth')).toBe('bzz://swarm.eth')
    expect(learned.displayUrl('https://other.eth/')).toBe('other.eth')
    expect(learned.displayOrigin('https://other.eth')).toBe('other.eth')
  })

  it('shows a name under whichever scheme was reported for it, a scheme of an integration as well as a built-in one', () => {
    const learned = learning({ 'a.eth': 'web3', 'b.eth': 'yggdrasil' })
    expect(learned.displayUrl('https://a.eth/')).toBe('web3://a.eth/')
    expect(learned.displayUrl('https://b.eth/x?y#z')).toBe('yggdrasil://b.eth/x?y#z')
    expect(learned.displayOrigin('https://b.eth')).toBe('yggdrasil://b.eth')
  })

  it('shows a name whose page came from a source with no scheme as its plain https URL', () => {
    const learned = learning({ 'plain.eth': PLAIN_ORIGIN })
    expect(learned.displayUrl('https://plain.eth/')).toBe('https://plain.eth/')
    expect(learned.displayUrl('https://plain.eth/a?b#c')).toBe('https://plain.eth/a?b#c')
    expect(learned.displayOrigin('https://plain.eth')).toBe('https://plain.eth')
  })

  it('recognises a name shown in each of its forms as the same site', () => {
    const learned = learning({ 'a.eth': 'web3', 'p.eth': PLAIN_ORIGIN })
    expect(learned.shownSite('https://a.eth/x')).toBe('web3://a.eth')
    expect(learned.shownSite('https://p.eth/x')).toBe('https://p.eth')
    expect(learned.shownSite('https://other.eth/x')).toBe('other.eth')
    expect(learned.shownSite('https://example.com/x')).toBe('https://example.com')
  })

  it('accepts a scheme word, the plain-origin sentinel and nothing that could not be a scheme or is fixed', () => {
    expect(isShownScheme('web3')).toBe(true)
    expect(isShownScheme('yggdrasil')).toBe(true)
    expect(isShownScheme(PLAIN_ORIGIN)).toBe(true)
    for (const word of ['', 'Web3', '1abc', 'a b', 'a:b', 'a/b', 'http', 'file', 'gopher', 'orivon', 'javascript', 'a'.repeat(40)]) expect(isShownScheme(word)).toBe(false)
  })

  it('shows an IPFS-learned name as ipfs and loads the shown address back to the same origin', () => {
    const learned = learning({ 'a.eth': 'ipfs', 'b.eth': 'bzz' })
    expect(learned.displayUrl('https://a.eth/')).toBe('ipfs://a.eth/')
    expect(learned.servedUrl(learned.displayUrl('https://b.eth/x'))).toBe('https://b.eth/x')
  })

  it('ignores a scheme that is not shaped as one or is fixed, and one learned for an address', () => {
    const learned = learning({ 'x.eth': 'Not A Scheme', 'y.eth': 'http', [CID]: 'bzz' })
    expect(learned.displayUrl('https://x.eth/')).toBe('x.eth')
    expect(learned.displayUrl('https://y.eth/')).toBe('y.eth')
    expect(learned.displayUrl(`https://${CID}.ipfs.orivon/`)).toBe(`ipfs://${CID}/`)
  })

  it('leaves every address and origin that is not a .eth name unchanged', () => {
    const learned = learning({ 'swarm.eth': 'bzz' })
    for (const url of ['https://example.com/', `https://${CID}.bzz.orivon/p`, `https://ipfs.orivon/${CID}/`, 'https://swarm.eth:8443/']) {
      expect(learned.displayUrl(url)).toBe(new ProtocolAddresses(PROTOCOLS).displayUrl(url))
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
  const IPFS_SCREEN = PROTOCOLS.find((p) => p.id === 'ipfs')?.loadingScreen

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

  it('gives a name of a namespace an installed integration brought the plain Loading, and none for a name the router leaves to the engine', () => {
    const router = new NameRouter()
    router.setGroups([integrationGroup('.sol'), engineGroup('.nope')])
    const mine = new ProtocolAddresses(PROTOCOLS, router)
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

describe('onClaimsChanged', () => {
  const claim = (scheme: string): SchemeClaim => ({ scheme, followsNames: false, by: { row: `r${scheme}`, name: `${scheme} integration` } })

  it('tells a listener after each claim of schemes that changed the set, and after no other', () => {
    const mine = new ProtocolAddresses(PROTOCOLS)
    const told: string[] = []
    const stop = mine.onClaimsChanged(() => { told.push(mine.claimedSchemes().map((one) => one.scheme).join(',')) })
    mine.claimSchemes([claim('fixproto')])
    mine.claimSchemes([claim('fixproto')])
    mine.claimSchemes([claim('fixproto'), claim('otherproto')])
    mine.claimSchemes([])
    mine.claimSchemes([])
    expect(told).toEqual(['fixproto', 'fixproto,otherproto', ''])
    stop()
    mine.claimSchemes([claim('fixproto')])
    expect(told).toHaveLength(3)
  })

  it('opens a name\'s own site for a claim that follows names, and asks the integration where the name carries a number', () => {
    const mine = new ProtocolAddresses(PROTOCOLS)
    mine.claimSchemes([{ ...claim('fixproto'), followsNames: true }])
    expect(mine.servedUrl('fixproto://name.eth/x')).toBe('https://name.eth/x')
    expect(mine.servedUrl('fixproto://name.eth:1/x')).toBe('https://fixproto.orivon/name.eth:1/x')
    expect(mine.servedUrl('fixproto://name.eth:11155111/x')).toBe('https://fixproto.orivon/name.eth:11155111/x')
  })

  it('never takes a scheme a protocol already serves', () => {
    const mine = new ProtocolAddresses(PROTOCOLS)
    const dropped: string[] = []
    mine.claimSchemes([claim('ipfs'), claim('fixproto')], (why) => { dropped.push(why) })
    expect(mine.claimedSchemes().map((one) => one.scheme)).toEqual(['fixproto'])
    expect(dropped).toHaveLength(1)
  })
})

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
    for (const host of ['example.com', 'example.com.', 'a.b.nobody']) expect(mine.onIntegrationPath(host), host).toBe(true)
    for (const host of ['a.b.lan', 'printer.local', 'localhost', '10.0.0.1', '[::1]']) expect(mine.onIntegrationPath(host), host).toBe(false)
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

describe('namesOfTheVerifier', () => {
  const live = (groups: readonly NameGroup[]): { readonly mine: ProtocolAddresses, readonly router: NameRouter } => {
    const router = new NameRouter()
    router.setGroups(groups)
    return { mine: new ProtocolAddresses([], router), router }
  }

  it('is true for a name outside the internet\'s own that the router puts on the integration path, in every spelling the router reads', () => {
    const { mine } = live([integrationGroup('.fixturens'), integrationGroup('.eth')])
    for (const host of ['site.fixturens', 'Site.FixtureNS.', 'a..fixturens', 'vitalik.eth', `${CID}.ipfs.orivon`, 'ipfs.orivon']) expect(mine.namesOfTheVerifier(host), host).toBe(true)
  })

  it('is false for a name the internet\'s own system delegates, whatever group of its domain or of every other name is above the engine', () => {
    const { mine } = live([integrationGroup('.com'), integrationGroup('*')])
    for (const host of ['shop.com', 'example.org', 'a.b.co.uk', 'x.github.io']) expect(mine.namesOfTheVerifier(host), host).toBe(false)
    expect(mine.namesOfTheVerifier('site.nobody')).toBe(true)
    expect(mine.namesOfTheVerifier('site.lan')).toBe(false)
  })

  it('is false for the engine path, an address and a single label', () => {
    const { mine } = live([engineGroup('.fixturens')])
    for (const host of ['site.fixturens', 'localhost', '10.0.0.1', '[::1]', '']) expect(mine.namesOfTheVerifier(host), host).toBe(false)
  })

  it('reads no decision: one a front records or lets expire moves nothing, and only the person\'s order of the rows does', () => {
    const { mine, router } = live([integrationGroup('.fixturens')])
    router.record('site.fixturens', 'address', undefined)
    router.record('other.fixturens', 'engine', 'nym')
    expect(mine.namesOfTheVerifier('site.fixturens')).toBe(true)
    expect(mine.namesOfTheVerifier('other.fixturens')).toBe(true)
    router.setGroups([engineGroup('.fixturens')])
    expect(mine.namesOfTheVerifier('site.fixturens')).toBe(false)
  })
})

describe('mayCarryVerifierMarks', () => {
  const live = (groups: readonly NameGroup[]): ProtocolAddresses => {
    const router = new NameRouter()
    router.setGroups(groups)
    return new ProtocolAddresses(PROTOCOLS, router)
  }

  it('is true for a host the front decided content, whatever domain the router put on the integration path', () => {
    const mine = live([integrationGroup('.com'), integrationGroup('.fixturens')])
    expect(mine.mayCarryVerifierMarks('shop.com', 'content')).toBe(true)
    expect(mine.mayCarryVerifierMarks('SHOP.COM.', 'content')).toBe(true)
    expect(mine.mayCarryVerifierMarks('site.fixturens', 'content')).toBe(true)
  })

  it('is false for a host the front decided an address or the engine, and for one nobody decided yet, since a third party may yet answer it', () => {
    const mine = live([integrationGroup('.com'), integrationGroup('.eth')])
    for (const host of ['shop.com', 'vitalik.eth', `${CID}.ipfs.orivon`]) {
      expect(mine.mayCarryVerifierMarks(host, 'address'), host).toBe(false)
      expect(mine.mayCarryVerifierMarks(host, 'engine'), host).toBe(false)
      expect(mine.mayCarryVerifierMarks(host, undefined), host).toBe(false)
    }
  })

  it('is false for a host that is not on the integration path, a content decision for it notwithstanding', () => {
    const mine = live([engineGroup('.com')])
    expect(mine.mayCarryVerifierMarks('shop.com', 'content')).toBe(false)
  })
})

describe('mayCarryOwnRead', () => {
  const live = (groups: readonly NameGroup[]): { readonly mine: ProtocolAddresses, readonly router: NameRouter } => {
    const router = new NameRouter()
    router.setGroups(groups)
    return { mine: new ProtocolAddresses(PROTOCOLS, router), router }
  }

  it('is true for a name of the verifier a front decided content on any route, since the read reaches the verifier', () => {
    const { mine, router } = live([integrationGroup('.fixturens')])
    router.record('site.fixturens', 'content', undefined)
    expect(mine.mayCarryOwnRead('site.fixturens')).toBe(true)
    router.record('tunnelled.fixturens', 'content', 'nym')
    expect(mine.mayCarryOwnRead('tunnelled.fixturens')).toBe(true)
  })

  it('is false for a name nobody has decided yet: a third party may still answer it with an address, and would be sent the secret', () => {
    const { mine } = live([integrationGroup('.fixturens')])
    expect(mine.mayCarryOwnRead('site.fixturens')).toBe(false)
  })

  it('is true for an address under the suffix with no decision, which the chain answers with nothing but the verifier', () => {
    const { mine } = live([integrationGroup('.fixturens')])
    expect(mine.mayCarryOwnRead(`${CID}.ipfs.orivon`)).toBe(true)
    expect(mine.mayCarryOwnRead('ipfs.orivon')).toBe(true)
  })

  it('is false for a name a front on any route answered with an address or for the engine, since the read may reach that third party', () => {
    const { mine, router } = live([integrationGroup('.fixturens')])
    router.record('shop.fixturens', 'address', 'nym')
    router.record('plain.fixturens', 'engine', undefined)
    router.record('mixed.fixturens', 'content', undefined)
    router.record('mixed.fixturens', 'address', 'socks5')
    expect(mine.mayCarryOwnRead('shop.fixturens')).toBe(false)
    expect(mine.mayCarryOwnRead('plain.fixturens')).toBe(false)
    expect(mine.mayCarryOwnRead('mixed.fixturens')).toBe(false)
  })

  it('is false for a host outside the verifier\'s names: an ordinary site, whatever group of its domain is above the engine', () => {
    const { mine } = live([integrationGroup('.com'), engineGroup('.org')])
    for (const host of ['shop.com', 'example.org', 'localhost']) expect(mine.mayCarryOwnRead(host), host).toBe(false)
  })
})

describe('the checks every https request asks', () => {
  it('build no list of domains: a host is tested by its labels against the sets the router made when its rows changed', () => {
    const router = new NameRouter()
    router.setGroups([engineGroup('.com'), integrationGroup('.fixturens')])
    const mine = new ProtocolAddresses(PROTOCOLS, router)
    const lists = vi.spyOn(router, 'integrationDomains')
    const engines = vi.spyOn(router, 'engineDomains')
    for (const host of ['example.com', 'a.b.example.com.', 'id.orv', 'ID.FIXTURENS..', 'vitalik.eth..x', 'site.fixturens', 'localhost', '10.0.0.1', '']) {
      mine.onIntegrationPath(host)
      mine.namesOfTheVerifier(host)
      mine.servedByVerifier(host)
    }
    expect(lists).not.toHaveBeenCalled()
    expect(engines).not.toHaveBeenCalled()
  })

  it('read every spelling the router reads: the domain after a dot, with trailing dots, or followed by an empty label', () => {
    const router = new NameRouter()
    router.setGroups([integrationGroup('.fixturens'), integrationGroup('.eth')])
    const mine = new ProtocolAddresses(PROTOCOLS, router)
    for (const host of ['a.eth', 'A.ETH', 'a.eth.', 'a.eth....', 'a..eth', 'a.eth..x', 'a.b.eth..x.y', 'x.fixturens..', 'ipfs.orivon']) expect(mine.onIntegrationPath(host), host).toBe(true)
    for (const host of ['eth', 'eth.', 'eth..', 'a.eth.b', 'a.eth.b..', 'x.sol', 'x.orv.example', '', '.']) expect(mine.onIntegrationPath(host), host).toBe(false)
  })
})
