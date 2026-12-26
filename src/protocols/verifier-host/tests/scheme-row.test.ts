// A row a protocol brought to the load order: a name's record that names an address of the protocol's scheme becomes a call to the integration that declared the row,
// with the record's own authority and no second look-up of the name.
import { describe, expect, it, vi } from 'vitest'
import { pointerChainVerdict } from '../../resolution/pointer-chain.js'
import { shortDnslinkValue } from '../../resolution/pointer-text.js'
import { ResolutionError, SourceHeld, SourceNotRunning } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { MountedSite } from '../../resolution/providers.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { watchMount } from '../mount-progress.js'
import { NoIntegrationNow, createSchemeAnswerer } from '../scheme-answerer.js'
import { ProtocolCallFailed } from '../protocol-asker.js'
import type { ProtocolAsk, ProtocolAsker } from '../protocol-asker.js'
import { NO_SCHEME_READS, createSchemeGatherer, schemeRow } from '../scheme-row.js'
import type { SchemeReads } from '../scheme-row.js'
import { acceptedRowSources } from '../scheme-row-source.js'
import type { SchemeRowSource } from '../scheme-row-source.js'
import { readPointerOf } from '../../resolution/record-address.js'
import { dnslinkName, ipfsContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const ADDRESS = `0x${'ab'.repeat(20)}`
const SOURCE: SchemeRowSource = { row: 'https://web3.example#fixture@web3', record: 'web3', scheme: 'web3', handle: 'p0123456789ab', name: 'web3:// on Ethereum' }
const CHAIN = { via: 'integration', provider: 'Fixture names', proven: false } as const

const record = (chain = 'eth', address = ADDRESS): NameRecord => ({ type: 'web3', key: 'contentcontract', pointer: { kind: 'web3', address, chain }, provenance: CHAIN })

const site = (identity: string | undefined = `eip155:1:0x${'ab'.repeat(20)}@19000000`): MountedSite => ({
  gatherer: SOURCE.handle,
  root: identity === undefined ? undefined : { identity },
  pointers: [],
  open: async () => { throw new Error('not used') },
  ddoc: () => ({ status: 'unchecked', refusals: [] })
})

interface Seen {
  readonly canonical: string[]
  readonly mounted: string[]
  readonly via: SchemeClaim[]
}

function reads (overrides: Partial<SchemeReads> = {}): { readonly reads: SchemeReads, readonly seen: Seen } {
  const seen: Seen = { canonical: [], mounted: [], via: [] }
  return {
    seen,
    reads: {
      canonical: async (_scheme, written, _signal, _scope, _partition, via) => { seen.canonical.push(written); seen.via.push(via); return written.split(':')[0] as string },
      mount: async (_scheme, name) => { seen.mounted.push(name); return site(`eip155:1:${name.split(':')[0] as string}@19000000`) },
      ...overrides
    }
  }
}

const mountOf = async (made: SchemeReads, records: readonly NameRecord[] = [record()], source: SchemeRowSource = SOURCE): Promise<MountedSite> =>
  await createSchemeGatherer(source, () => made).mount('x.example', records, undefined, 'https://x.example')

describe('a row a protocol brought', () => {
  it('supports a name with a record that names an address of its scheme, and no other', () => {
    const row = createSchemeGatherer(SOURCE, () => NO_SCHEME_READS)
    expect(row.supports([record()])).toBe(true)
    expect(row.supports([{ type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent('bafy'), provenance: CHAIN }])).toBe(false)
  })

  it('asks the integration about the address the record names, as the record wrote it, and mounts the spelling it gives', async () => {
    const { reads: made, seen } = reads()
    await mountOf(made, [record('eth')])
    expect(seen.canonical).toEqual([`${ADDRESS}:eth`])
    expect(seen.mounted).toEqual([ADDRESS])
  })

  it('asks the integration that declared the row, whichever integration the scheme is in use with', async () => {
    const { reads: made, seen } = reads()
    await mountOf(made)
    expect(seen.via).toMatchObject([{ scheme: 'web3', by: { row: SOURCE.handle, name: SOURCE.name } }])
  })

  it('serves the address as the name\'s own site: the name is the first pointer, and the integration is named as the one the bytes came through', async () => {
    const { reads: made } = reads()
    const mounted = await mountOf(made)
    expect(mounted.pointers).toMatchObject([{ step: 'contenthash', name: 'x.example', record: 'web3', pointer: { kind: 'web3', address: ADDRESS, chain: 'eth' } }])
    expect(mounted.servedFrom).toEqual({ via: { id: SOURCE.handle, name: SOURCE.name, scheme: 'web3', spelling: ADDRESS } })
    expect(mounted.root).toEqual({ identity: `eip155:1:0x${'ab'.repeat(20)}@19000000` })
  })

  it('never looks the name up: only the record\'s authority reaches the integration', async () => {
    const { reads: made, seen } = reads()
    await mountOf(made)
    expect([...seen.canonical, ...seen.mounted].some((asked) => asked.includes('x.example'))).toBe(false)
  })

  it('takes the first record that names an address, whatever comes before it', async () => {
    const { reads: made, seen } = reads()
    await mountOf(made, [{ type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent('bafy'), provenance: CHAIN }, record('eth', `0x${'cd'.repeat(20)}`)])
    expect(seen.canonical).toEqual([`0x${'cd'.repeat(20)}:eth`])
  })

  it('refuses a record that names no address, as one it cannot load', async () => {
    const { reads: made } = reads()
    await expect(mountOf(made, [])).rejects.toMatchObject({ failure: 'unsupported' })
  })

  it('is shown under the scheme of the integration that reads it', () => {
    expect(schemeRow(SOURCE, () => NO_SCHEME_READS)).toMatchObject({ row: SOURCE.row, scheme: 'web3' })
  })

  describe('with no integration to ask', () => {
    it('is unavailable, in the words of a scheme nobody serves, and asks nothing', async () => {
      const { reads: made, seen } = reads({ canonical: async () => { throw new NoIntegrationNow('web3') } })
      const error = await mountOf(made).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(NoIntegrationNow)
      expect(error).toMatchObject({ failure: 'unavailable', message: 'no integration is on for web3:// addresses' })
      expect(seen.mounted).toEqual([])
    })

    it('says so for a host that has not been given an integration to ask', async () => {
      await expect(mountOf(NO_SCHEME_READS)).rejects.toBeInstanceOf(NoIntegrationNow)
    })
  })

  describe('whose integration is not on', () => {
    const IDLE: SchemeRowSource = { ...SOURCE, idle: true }

    it('answers that no integration is on for its scheme and asks nothing, as a row with nothing behind it', async () => {
      const { reads: made, seen } = reads()
      const error = await mountOf(made, [record()], IDLE).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(NoIntegrationNow)
      expect(error).toMatchObject({ failure: 'unavailable', scheme: 'web3', message: 'no integration is on for web3:// addresses' })
      expect(seen.canonical).toEqual([])
      expect(seen.mounted).toEqual([])
    })

    it('is told by main as a flag the host reads, and by nothing else', () => {
      expect(acceptedRowSources([{ ...SOURCE, idle: true }, { ...SOURCE, row: 'https://web3.example#other@web3', idle: 'yes' }])).toEqual([IDLE, { ...SOURCE, row: 'https://web3.example#other@web3' }])
    })
  })

  describe('for a chain the integration does not serve', () => {
    const REFUSAL = 'web3:// on EthStorage is not supported here. Only Ethereum mainnet is read.'

    it('is refused in the integration\'s own words, said under its name and not the browser\'s, as a record this build cannot load, and mounts nothing', async () => {
      const { reads: made, seen } = reads({ canonical: async () => { throw new ResolutionError('invalid-name', 'web3:// on Ethereum refused it', false, REFUSAL) } })
      const error = await mountOf(made, [record('es-m')]).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ failure: 'unsupported', message: `web3:// on Ethereum says: ${REFUSAL}` })
      expect((error as ResolutionError).said).toBeUndefined()
      expect(seen.mounted).toEqual([])
    })

    it('names the integration with the site it came from, when it came from one', async () => {
      const { reads: made } = reads({ canonical: async () => { throw new ResolutionError('invalid-name', 'refused', false, REFUSAL) } })
      await expect(mountOf(made, [record('es-m')], { ...SOURCE, site: 'web3.example' })).rejects.toMatchObject({ message: `web3:// on Ethereum from web3.example says: ${REFUSAL}` })
    })

    it('judges no chain itself: a record naming another chain mounts when the integration reads it, the refusal being the integration\'s to give', async () => {
      const { reads: made, seen } = reads({ canonical: async (_scheme, written) => written })
      const mounted = await mountOf(made, [record('es-m')])
      expect(mounted.pointers).toMatchObject([{ record: 'web3', pointer: { kind: 'web3', chain: 'es-m' } }])
      expect(seen.mounted).toHaveLength(1)
    })
  })

  describe('for the spelling the integration gives the address', () => {
    it('is refused when it names another contract, and mounts nothing', async () => {
      const { reads: made, seen } = reads({ canonical: async () => `0x${'cd'.repeat(20)}` })
      await expect(mountOf(made)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
      expect(seen.mounted).toEqual([])
    })

    it.each([[`${ADDRESS}:es-m`, 'the contract on another chain'], [`${ADDRESS}/index.html`, 'a path'], ['x.example', 'a name'], ['', 'nothing']])('is refused when it is %s (%s)', async (spelling) => {
      const { reads: made, seen } = reads({ canonical: async () => spelling })
      await expect(mountOf(made)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
      expect(seen.mounted).toEqual([])
    })

    it.each([ADDRESS, `${ADDRESS}:1`, `${ADDRESS}:eth`])('is kept as the integration gave it when it is %s, and is what is mounted', async (spelling) => {
      const { reads: made, seen } = reads({ canonical: async () => spelling })
      const mounted = await mountOf(made)
      expect(seen.mounted).toEqual([spelling])
      expect(mounted.servedFrom?.via?.spelling).toBe(spelling)
    })
  })

  describe('through the real answerer, with a row that answers the two calls', () => {
    function asked (script: (ask: ProtocolAsk) => unknown): { readonly answered: SchemeReads, readonly calls: ProtocolAsk[] } {
      const calls: ProtocolAsk[] = []
      const asker: ProtocolAsker = {
        ask: async (ask) => { calls.push(ask); return script(ask) },
        reply: () => {},
        progress: () => {}
      }
      // The scheme is claimed by nobody: the declared row is read by the integration that declared it, so the answerer never consults the claim.
      const answerer = createSchemeAnswerer({ asker, claimOf: () => undefined, salt: 'ab'.repeat(32), served: () => undefined })
      return { answered: { canonical: answerer.canonical, mount: async (scheme, name, partition, signal, progress, scope, via) => await answerer.mount(scheme, name, partition, signal, progress, scope, 'direct', via) }, calls }
    }

    it('calls the declaring integration for the spelling of the address, then for its mount, and serves what it mounted at the name', async () => {
      const { answered, calls } = asked((ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.split(':')[0], refusal: null } : { mountId: 'm1', identity: `eip155:1:0x${'ab'.repeat(20)}@19000000`, problem: null, detail: null })
      const mounted = await mountOf(answered)
      expect(calls.map((call) => call.call)).toEqual([
        { fn: 'canonical', name: `${ADDRESS}:eth` },
        { fn: 'canonical', name: ADDRESS },
        { fn: 'mount', name: ADDRESS, partition: expect.any(String) as string }
      ])
      expect(calls.every((call) => call.row === SOURCE.handle && call.scheme === 'web3')).toBe(true)
      expect(mounted.servedFrom?.via?.id).toBe(SOURCE.handle)
    })

    it('refuses a mount whose identity names another contract, as bytes that are not the record\'s', async () => {
      const { answered } = asked((ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.split(':')[0], refusal: null } : { mountId: 'm1', identity: `eip155:1:0x${'cd'.repeat(20)}@19000000`, problem: null, detail: null })
      await expect(mountOf(answered)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })

    it('refuses a mount whose identity is of another chain, since this build verifies Ethereum mainnet only', async () => {
      const { answered } = asked((ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.split(':')[0], refusal: null } : { mountId: 'm1', identity: `eip155:5:0x${'ab'.repeat(20)}@19000000`, problem: null, detail: null })
      await expect(mountOf(answered)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })

    it('refuses a mount that reports no identity: nothing is served and nothing is scored', async () => {
      const { answered } = asked((ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.split(':')[0], refusal: null } : { mountId: 'm1', identity: null, problem: null, detail: null })
      await expect(mountOf(answered)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })
  })
})

describe('a row that serves content by id', () => {
  const IPFS_SOURCE: SchemeRowSource = { row: 'https://content.example#fixture@content.node', record: 'ipfs', scheme: 'ipfs', handle: 'p0123456789cd', name: 'ipfs:// reader' }
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const byId: NameRecord = { type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent(CID), provenance: CHAIN }
  const named: NameRecord = { type: 'ipfs', key: 'content.ipfs', pointer: dnslinkName('example.org'), provenance: CHAIN }
  const identified = (identity: string) => reads({ mount: async (_scheme, name) => { seen.mounted.push(name); return site(identity) } })
  let seen: Seen = { canonical: [], mounted: [], via: [] }
  const readsOf = (identity: string): SchemeReads => { const made = identified(identity); seen = made.seen; return made.reads }

  it('loads a record that names content by id, asking the row about the id as written, and takes the identity form of its type', async () => {
    const loaded = await mountOf(readsOf(`cid:${CID}`), [byId], IPFS_SOURCE)
    expect(seen.canonical).toEqual([CID])
    expect(seen.mounted).toEqual([CID])
    expect(loaded.root).toEqual({ identity: `cid:${CID}` })
  })

  it('refuses a body whose identity is not the id the record names', async () => {
    await expect(mountOf(readsOf(`cid:${CID.slice(0, -1)}a`), [byId], IPFS_SOURCE)).rejects.toBeInstanceOf(ResolutionError)
    await expect(mountOf(readsOf(`ipfs:${CID}`), [byId], IPFS_SOURCE)).rejects.toBeInstanceOf(ResolutionError)
  })

  it('reads a DNS name\'s published value through the host\'s own lookup, and asks the row about the id that value names', async () => {
    const asked: string[] = []
    const dns = async (name: string): Promise<string> => { asked.push(name); return `/ipfs/${CID}` }
    const loaded = await createSchemeGatherer(IPFS_SOURCE, () => readsOf(`cid:${CID}`), dns).mount('example.org', [named], undefined, 'https://example.org')
    expect(asked).toEqual(['example.org'])
    expect(seen.canonical).toEqual([CID])
    expect(loaded.root).toEqual({ identity: `cid:${CID}` })
  })

  it('records the host\'s own read of the DNS name as a hop of the chain, which no source followed, so the chain is not verified through DNS', async () => {
    const loaded = await createSchemeGatherer(IPFS_SOURCE, () => readsOf(`cid:${CID}`), async () => `/ipfs/${CID}`).mount('example.org', [named], undefined, 'https://example.org')
    expect(loaded.pointers).toEqual([
      expect.objectContaining({ step: 'contenthash', pointer: dnslinkName('example.org', `/ipfs/${CID}`) }),
      { step: 'dnslink', domain: 'example.org', target: `/ipfs/${CID}` }
    ])
    expect(pointerChainVerdict(loaded.pointers)).toMatchObject({ verified: false })
    expect((await createSchemeGatherer(IPFS_SOURCE, () => readsOf(`cid:${CID}`)).mount('example.org', [byId], undefined, 'https://example.org')).pointers).toHaveLength(1)
  })

  it('follows a published value that names another DNS name, one hop for each read, whether or not the record already holds the first value', async () => {
    const zone: Record<string, string> = { 'example.org': '/ipns/docs.example', 'docs.example': `/ipfs/${CID}` }
    const held: NameRecord = { type: 'contenthash', key: 'dnslink', pointer: dnslinkName('example.org', '/ipns/docs.example'), provenance: { via: 'address' } }
    for (const record of [named, held]) {
      const loaded = await createSchemeGatherer(IPFS_SOURCE, () => readsOf(`cid:${CID}`), async (name) => zone[name] as string).mount('example.org', [record], undefined, 'https://example.org')
      expect(seen.canonical).toEqual([CID])
      expect(loaded.pointers.slice(1)).toEqual([
        { step: 'dnslink', domain: 'example.org', target: '/ipns/docs.example' },
        { step: 'dnslink', domain: 'docs.example', target: `/ipfs/${CID}` }
      ])
      expect(readPointerOf('ipfs', (record === held ? held : named).pointer, loaded.pointers.slice(1))).toEqual({ pointer: ipfsContent(CID), followed: [] })
    }
  })

  it('stops following DNS names that lead to one another', async () => {
    const dns = async (name: string): Promise<string> => name === 'example.org' ? '/ipns/docs.example' : '/ipns/example.org'
    await expect(createSchemeGatherer(IPFS_SOURCE, () => readsOf(`cid:${CID}`), dns).mount('example.org', [named], undefined, 'https://example.org')).rejects.toMatchObject({ failure: 'unsupported' })
    expect(seen.canonical).toEqual([])
  })

  it('is refused before the DNS name is looked up, and the row is asked nothing, when the host refuses the integration for this load', async () => {
    const asked: string[] = []
    const dns = async (name: string): Promise<string> => { asked.push(name); return `/ipfs/${CID}` }
    const refusal = new ResolutionError('unavailable', 'not through this tunnel')
    const refused = readsOf(`cid:${CID}`)
    const made: SchemeReads = { ...refused, admit: (via) => { if (via.reachesNode === true) throw refusal } }
    await expect(createSchemeGatherer({ ...IPFS_SOURCE, reachesNode: true }, () => made, dns).mount('example.org', [named], undefined, 'https://example.org')).rejects.toBe(refusal)
    expect(asked).toEqual([])
    expect(seen.canonical).toEqual([])
    await expect(createSchemeGatherer(IPFS_SOURCE, () => made, dns).mount('example.org', [named], undefined, 'https://example.org')).resolves.toBeDefined()
    expect(asked).toEqual(['example.org'])
  })

  it('does not load a DNS name where the host reads none, and asks the row nothing', async () => {
    await expect(mountOf(readsOf(`cid:${CID}`), [named], IPFS_SOURCE)).rejects.toBeInstanceOf(ResolutionError)
    expect(seen.canonical).toEqual([])
  })

  describe('a value a DNS name published', () => {
    const value = `/ipfs/${CID}`
    const short = shortDnslinkValue(value)
    const published: NameRecord = { type: 'contenthash', key: 'dnslink', pointer: dnslinkName('example.org', value), provenance: { via: 'address' } }
    /** The row's site, whose root `stat` says nobody serves. */
    const unserved = (stat: MountedSite['stat'] = async () => { throw new ResolutionError('unavailable', 'no gateway had it') }): SchemeReads => reads({ mount: async () => ({ ...site(`cid:${CID}`), stat }) }).reads
    const mountWith = async (made: SchemeReads, record: NameRecord, fallback: boolean | undefined): Promise<MountedSite> =>
      await createSchemeGatherer(IPFS_SOURCE, () => made).mount('example.org', [record], undefined, 'https://example.org', fallback === undefined ? undefined : { fallback })

    it('is passed over, in words that name the value, when nobody serves its root and the walk has another record to go on to', async () => {
      await expect(mountWith(unserved(), published, true)).rejects.toMatchObject({ failure: 'unavailable', message: `no source served the root of its DNSLink value ${short} (no gateway had it)` })
    })

    it('is taken as it is when its integration cannot say what a path is, which says nothing against the value', async () => {
      const site = await mountWith(unserved(async () => { throw new ResolutionError('unsupported', 'this source cannot say what a path is, or list a folder') }), published, true)
      expect(site.root).toEqual({ identity: `cid:${CID}` })
    })

    it('is taken, though nobody serves its root, when the walk has nothing to go on to, and fails at its first read as any record does', async () => {
      expect((await mountWith(unserved(), published, false)).root).toEqual({ identity: `cid:${CID}` })
      expect((await mountWith(unserved(), published, undefined)).root).toEqual({ identity: `cid:${CID}` })
    })

    it('is taken when its root is served, and asks for the root of the root path only', async () => {
      const paths: string[] = []
      const served = unserved(async (path) => { paths.push(path); return { kind: 'file', size: 1 } })
      expect((await mountWith(served, published, true)).root).toEqual({ identity: `cid:${CID}` })
      expect(paths).toEqual(['/'])
    })

    describe('whose integration checks the root as it mounts', () => {
      const cannot = new ResolutionError('unavailable', 'the row cannot load ipfs://bafy right now', false, 'no gateway had it')
      const refusing = (error: Error): SchemeReads => reads({ mount: async () => { throw error } }).reads

      it('is passed over in words that name the value, with the integration\'s own words kept as the reason, when the walk has another record to go on to', async () => {
        await expect(mountWith(refusing(cannot), published, true)).rejects.toMatchObject({ failure: 'unavailable', message: `no source served the root of its DNSLink value ${short} (the row cannot load ipfs://bafy right now)`, said: 'no gateway had it' })
      })

      it('fails in the integration\'s own words when the walk has nothing to go on to, and for a record that names no value', async () => {
        await expect(mountWith(refusing(cannot), published, false)).rejects.toBe(cannot)
        await expect(mountWith(refusing(cannot), published, undefined)).rejects.toBe(cannot)
        await expect(mountWith(refusing(cannot), byId, true)).rejects.toBe(cannot)
      })

      it('keeps a failure that is no missing root, and a failure that says more than that it could not be had, as they were', async () => {
        for (const kept of [new ResolutionError('unverifiable', 'a block failed its hash', true), new ResolutionError('not-found', 'nothing there'), new SourceNotRunning('no node listens'), new SourceHeld('row', 'held'), new NoIntegrationNow('ipfs')]) {
          await expect(mountWith(refusing(kept), published, true)).rejects.toBe(kept)
        }
      })
    })

    it('keeps the words of a failure that is no missing root, and of a record that names no value', async () => {
      const lied = new ResolutionError('unverifiable', 'a block failed its hash', true)
      await expect(mountWith(unserved(async () => { throw lied }), published, true)).rejects.toBe(lied)
      await expect(mountWith(unserved(), byId, true)).resolves.toBeDefined()
    })
  })
})

describe('the rows main hands the host', () => {
  it('keeps a well formed row once, and drops what it would not build a gatherer for', () => {
    const kept = acceptedRowSources([
      SOURCE,
      SOURCE,
      { ...SOURCE, row: 'owner' },
      { ...SOURCE, row: 'https://web3.example#fixture@https', record: 'Web3 Bad' },
      { ...SOURCE, row: 'https://web3.example#other@web3', handle: 'not a handle' },
      { ...SOURCE, row: 'https://web3.example#third@web3', name: '' },
      'nonsense',
      null
    ])
    expect(kept.map((each) => each.row)).toEqual([SOURCE.row])
  })

  it('keeps the words a declaration gave a row, and drops words past the bounds a manifest keeps them to', () => {
    const words = { source: 'Fixture web3', note: 'verified', offer: 'Load through Fixture once', yes: 'you loaded this page through Fixture' }
    const [kept] = acceptedRowSources([{ ...SOURCE, words }])
    expect(kept?.words).toEqual(words)
    expect(schemeRow({ ...SOURCE, words }, () => NO_SCHEME_READS).installed).toMatchObject({ type: 'web3', name: SOURCE.name, ...words })
    for (const bad of [{ ...words, note: 'x'.repeat(161) }, { ...words, offer: 'x'.repeat(49) }, { ...words, source: '' }, { note: 'verified' }, 'words']) {
      const [row] = acceptedRowSources([{ ...SOURCE, words: bad }])
      expect(row?.row).toBe(SOURCE.row)
      expect(row?.words).toBeUndefined()
    }
  })
})

describe('a row\'s mount of an address a name\'s record names', () => {
  it('shows the integration\'s lines on the step the walk listed, and makes the mount again while they arrive', async () => {
    vi.useFakeTimers()
    try {
      const identity = `eip155:1:0x${'ab'.repeat(20)}@19000000`
      let mounts = 0
      const asker: ProtocolAsker = {
        ask: async (ask: ProtocolAsk) => {
          if (ask.call.fn === 'canonical') return { name: ask.call.name.split(':')[0], refusal: null }
          if (++mounts === 2) return { mountId: 'm1', identity, problem: null, detail: null }
          return await new Promise((_resolve, reject) => {
            setTimeout(() => { ask.report?.('10 of 40 chunks') }, 17_000)
            setTimeout(() => { reject(new ProtocolCallFailed('timeout', 'did not answer in time')) }, 30_000)
          })
        },
        reply: () => {},
        progress: () => {}
      }
      const answerer = createSchemeAnswerer({ asker, claimOf: () => undefined, salt: 'ab'.repeat(32), served: () => undefined })
      const made: SchemeReads = {
        canonical: async (scheme, written, signal, scope, partition, via) => await answerer.canonical(scheme, written, signal, scope, partition, via),
        mount: async (scheme, name, partition, signal, progress, scope, via, report) => await answerer.mount(scheme, name, partition, signal, progress, scope, 'direct', via, undefined, report)
      }
      const shown: string[] = []
      const mounted = watchMount({ received: () => {}, waiting: async (work) => await work }, async () => await createSchemeGatherer(SOURCE, () => made)
        .mount('x.example', [record()], undefined, 'https://x.example', { report: (line) => { shown.push(line) } }))
      await vi.advanceTimersByTimeAsync(60_000)
      expect((await mounted).root).toEqual({ identity })
      expect(mounts).toBe(2)
      expect(shown).toContain('10 of 40 chunks')
    } finally {
      vi.useRealTimers()
    }
  })
})
