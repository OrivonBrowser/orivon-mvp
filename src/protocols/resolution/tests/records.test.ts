import { describe, expect, it } from 'vitest'
import { MAX_NODE_NAME, RESOLVER_TITLES, ResolutionError, SourceOffered, carriedResolverName, followedVersion, installedNodeName, installedResolverTitle, integrationSourceName, isBuiltinSourceName, pinnedRootId, readsAsTheBrowser, provenResolverOf, rootId, unprovenSourceOf } from '../records.js'
import { MAX_STEP_BY } from '../progress.js'

/** A resolver title spelled with letters of another script or width, which a person reads as the built-in's. */
const TITLE_LOOK_ALIKES = ['\u0415NS', 'I\u0420FS', 'Sw\u0430rm', '\u0395\u039dS', '\uff25\uff2e\uff33', '\uff29\u0420\uff26S', '\u0406PNS']

/** A source name spelled with letters of another script or width, which a person reads as one of Orivon's own sources. */
const SOURCE_LOOK_ALIKES = ['\u0415NS', 'Hel\u0456os', '\u041erivon', '\u041erivon\u2019s \u0415NS resolver', '\uff24\uff2e\uff33', 'the \u0430ddress', 'Hel\u03b9os', 'T\u0435st fixture']

/** Names in another script that resemble no built-in's: they keep their own words. */
const HONEST_NAMES = ['\u0421\u043b\u0443\u0436\u0431\u0430 \u0438\u043c\u0451\u043d', '\u03a5\u03c0\u03b7\u03c1\u03b5\u03c3\u03af\u03b1 \u03bf\u03bd\u03bf\u03bc\u03ac\u03c4\u03c9\u03bd', 'ENS Mirror']

describe('rootId', () => {
  it("is the bundle hash of a DDOC root", () => {
    expect(rootId({ kind: 'ddoc', bundleHash: `sha256:${'c'.repeat(64)}` })).toBe(`sha256:${'c'.repeat(64)}`)
  })
})

describe('rootId, a reported identity', () => {
  it('is the identity text the source reported', () => {
    expect(rootId({ identity: `btih:${'0a'.repeat(20)}` })).toBe(`btih:${'0a'.repeat(20)}`)
    expect(rootId({ identity: 'cid:bafyipfs' })).toBe('cid:bafyipfs')
  })
})

describe('pinnedRootId', () => {
  it('is the bare CID of the `cid:` identity a reader reported', () => {
    expect(pinnedRootId({ identity: 'cid:bafyipfs' })).toBe('bafyipfs')
    expect(pinnedRootId({ identity: 'cid:bagaswarm' })).toBe('bagaswarm')
  })

  it('is the root as `rootId` writes it for every other root', () => {
    expect(pinnedRootId({ identity: `btih:${'0a'.repeat(20)}` })).toBe(`btih:${'0a'.repeat(20)}`)
    expect(pinnedRootId({ kind: 'ddoc', bundleHash: `sha256:${'c'.repeat(64)}` })).toBe(`sha256:${'c'.repeat(64)}`)
  })
})

describe('followedVersion', () => {
  const root = { identity: 'cid:bagaswarm' }

  it('is the version a source named when it is not the content the identity names', () => {
    expect(followedVersion(root, 'bagaupdate')).toBe('bagaupdate')
    expect(followedVersion({ identity: `arw:${'a'.repeat(43)}` }, 'update-2')).toBe('update-2')
  })

  it('is nothing for a source that named no version, and for the identity\'s own content in either spelling', () => {
    expect(followedVersion(root, undefined)).toBeUndefined()
    expect(followedVersion(root, 'bagaswarm')).toBeUndefined()
    expect(followedVersion(root, 'cid:bagaswarm')).toBeUndefined()
    expect(followedVersion({ identity: `btih:${'0a'.repeat(20)}` }, `${'0a'.repeat(20)}`)).toBeUndefined()
  })

  it('is nothing for a mount whose root names no identity: there is no content to be followed from', () => {
    expect(followedVersion(undefined, 'bagaupdate')).toBeUndefined()
    expect(followedVersion({ kind: 'ddoc', bundleHash: `sha256:${'c'.repeat(64)}` }, 'bagaupdate')).toBeUndefined()
  })
})

describe('SourceOffered', () => {
  it('is an unavailable ResolutionError that names its row', () => {
    const offered = new SourceOffered('https', 'the web server answered')
    expect(offered).toBeInstanceOf(ResolutionError)
    expect(offered.failure).toBe('unavailable')
    expect(offered.sourceFault).toBe(false)
    expect(offered.row).toBe('https')
  })
})

describe('installedResolverTitle', () => {
  it('is the name of the resolver, cleaned, and the kind when it gave none', () => {
    expect(installedResolverTitle('Fixture names')).toBe('Fixture names')
    expect(installedResolverTitle('  Fix\u202eture\u200b \n names  ')).toBe('Fixture names')
    expect(installedResolverTitle('\u202e ')).toBe('Name resolver')
  })

  it('reserves the name of every record type and of every key of one, which the three titles an IPFS or Swarm resolver carries are among', () => {
    expect(RESOLVER_TITLES).toEqual(['IPFS', 'IPNS', 'Swarm', 'Arweave', 'Torrent', 'EthFS', 'Web3', 'HTTPS', 'HTTP'])
    for (const title of RESOLVER_TITLES) expect(installedResolverTitle(title.toLowerCase())).toBe(`${title.toLowerCase()} (installed resolver)`)
  })

  it('is qualified when the name would read as a resolver of Orivon\'s own, so an installed one is never shown as the built-in', () => {
    for (const own of [...RESOLVER_TITLES, 'ipfs', ' I P F S ', 'Swarm!', 'e\u202ens', 'Helios', 'Orivon', 'DNS']) {
      expect(installedResolverTitle(own)).toMatch(/\(installed resolver\)$/)
    }
    expect(installedResolverTitle('Swarm nodes')).toBe('Swarm nodes')
  })

  it.each(TITLE_LOOK_ALIKES)('is qualified when %j is spelled with look-alike letters of a built-in resolver\'s title', (name) => {
    expect(installedResolverTitle(name)).toBe(`${name} (installed resolver)`)
  })

  it.each(HONEST_NAMES)('leaves %j, which resembles no built-in\'s name, as it is', (name) => {
    expect(installedResolverTitle(name)).toBe(name)
  })

  it('keeps the qualifier inside the longest title a step can show', () => {
    expect(installedResolverTitle(`E${' '.repeat(80)}NS`).length).toBeLessThanOrEqual(MAX_STEP_BY)
    expect(installedResolverTitle(`E${' '.repeat(80)}NS`)).toMatch(/\(installed resolver\)$/)
  })
})

describe('integrationSourceName', () => {
  it('is the name of the resolver row, cleaned and cut', () => {
    expect(integrationSourceName('Fixture names')).toBe('Fixture names')
    expect(integrationSourceName('  Fix\u202eture\u200b names  ')).toBe('Fixture names')
    expect(integrationSourceName('x'.repeat(200)).length).toBeLessThanOrEqual(MAX_NODE_NAME)
    expect(integrationSourceName(' \u200b ')).toBe('Name resolver')
  })

  it.each(['Helios', 'helios', 'HELIOS', ' H e l i o s ', 'Hel\u00ADios', 'Orivon', "Orivon's ENS resolver", 'DNS', 'the address'])('qualifies %j, which would pass for one of Orivon\'s own sources', (name) => {
    expect(isBuiltinSourceName(name)).toBe(true)
    const shown = integrationSourceName(name)
    expect(shown).toMatch(/ \(installed resolver\)$/)
    expect(shown.length).toBeLessThanOrEqual(MAX_NODE_NAME)
    expect(isBuiltinSourceName(shown)).toBe(false)
  })

  it.each(['Helios\u2122', 'Helios \u2120', 'Helios\u00b9', 'Orivon\u2122'])('qualifies %j: a mark beside a name makes no second name', (name) => {
    expect(isBuiltinSourceName(name)).toBe(true)
    expect(integrationSourceName(name)).toMatch(/ \(installed resolver\)$/)
  })

  it.each(['Orivon\u2122', 'Orivon \u2120', 'Orivon\u00b2', '\u00a9 Orivon'])('reads %j as the browser\'s own name', (name) => {
    expect(readsAsTheBrowser(name)).toBe(true)
  })

  it.each(['Orivon Plus', 'Orivon Plus\u2122', 'Orivon 2', 'Orivon TM'])('leaves %j, which only contains the browser\'s name, as another name', (name) => {
    expect(readsAsTheBrowser(name)).toBe(false)
  })

  it('leaves a name that only contains one alone', () => {
    expect(integrationSourceName('Helios Pro')).toBe('Helios Pro')
  })

  it.each(SOURCE_LOOK_ALIKES)('qualifies %j, which is spelled with look-alike letters of one of Orivon\'s own sources', (name) => {
    expect(isBuiltinSourceName(name)).toBe(true)
    const shown = integrationSourceName(name)
    expect(shown).toBe(`${name} (installed resolver)`)
    expect(isBuiltinSourceName(shown)).toBe(false)
  })

  it.each(HONEST_NAMES)('leaves %j, which resembles no source of Orivon\'s, as it is', (name) => {
    expect(isBuiltinSourceName(name)).toBe(false)
    expect(integrationSourceName(name)).toBe(name)
  })
})

describe('installedNodeName', () => {
  it('is the name of the node, cleaned and cut, and a name when it has none', () => {
    expect(installedNodeName('dRPC')).toBe('dRPC')
    expect(installedNodeName('  d\u202eRPC\u200b ')).toBe('dRPC')
    expect(installedNodeName('x'.repeat(200))).toBe('x'.repeat(MAX_NODE_NAME))
    expect(installedNodeName(' \u200b ')).toBe('Ethereum node')
  })

  it.each(['Helios', 'helios', ' H e l i o s ', 'Hel\u00ADios', 'Orivon', 'ENS', 'the address', `Helios${'!'.repeat(58)}`])('qualifies %j, which would pass for one of Orivon\'s own sources', (name) => {
    expect(isBuiltinSourceName(name)).toBe(true)
    const shown = installedNodeName(name)
    expect(shown).toMatch(/ \(installed node\)$/)
    expect(shown.length).toBeLessThanOrEqual(MAX_NODE_NAME)
    expect(isBuiltinSourceName(shown)).toBe(false)
  })

  it.each(SOURCE_LOOK_ALIKES)('qualifies %j, which is spelled with look-alike letters of one of Orivon\'s own sources', (name) => {
    expect(installedNodeName(name)).toBe(`${name} (installed node)`)
  })

  it.each(HONEST_NAMES)('leaves %j, which resembles no source of Orivon\'s, as it is', (name) => {
    expect(installedNodeName(name)).toBe(name)
  })
})

describe('what an installed resolver said of its proof', () => {
  it('names the resolver that said it did not prove a record, and the one that said it did, never both', () => {
    const unproven = { via: 'integration', provider: 'Fixture names', proven: false } as const
    const proven = { via: 'integration', provider: 'Fixture names', proven: true, block: 7 } as const
    expect(unprovenSourceOf(unproven)).toBe('Fixture names')
    expect(provenResolverOf(unproven)).toBeUndefined()
    expect(unprovenSourceOf(proven)).toBeUndefined()
    expect(provenResolverOf(proven)).toBe('Fixture names')
  })

  it('names no resolver for what a node, DNS, a fixture or the address itself said', () => {
    for (const provenance of [{ via: 'address' }, { via: 'fixture' }, { via: 'dns', domain: 'example.com' }, { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }] as const) {
      expect(provenResolverOf(provenance)).toBeUndefined()
    }
  })
})

describe('carriedResolverName', () => {
  it('takes off the mark of an installed resolver and nothing else', () => {
    expect(carriedResolverName(integrationSourceName("Orivon's ENS resolver"))).toBe("Orivon's ENS resolver")
    expect(carriedResolverName('Names')).toBe('Names')
    expect(carriedResolverName('Names (installed resolver) mirror')).toBe('Names (installed resolver) mirror')
  })
})
