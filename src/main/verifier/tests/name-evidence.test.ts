import { describe, expect, it } from 'vitest'
import { ROW_WORDS } from '../../../protocols/resolution/load-order.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import type { ContentPointer, RecordType, SourceFailure } from '../../../protocols/resolution/records.js'
import type { DdocVerdict } from '../../../trust/ddoc.js'
import { websiteLevel } from '../../../trust/website-level.js'
import { buildSiteTrust } from '../../browsing/site-trust.js'
import { protocolNameEvidence } from '../protocol-evidence.js'
import { chooseNameEvidence, liveNameEvidence, loadedUnder, pinnedNameEvidence, withoutReadersCheck } from '../name-evidence.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, IPFS_INSTALLED_ROWS, IPFS_WORDS, NODE_ROW_ID as IPFS_NODE } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { READER_ROW, checkedByReader } from './reader-checked.test-helpers.js'
import { arweaveContent, dnslinkName, ethfsFile, ipfsContent, ipnsKey, magnetContent, swarmContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
const NOW = 1_790_000_000_000
/** The row of the Swarm package: an installed-style row, worded by its declaration and no row of the build's own. */
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
const SWARM_INSTALLED = { [SWARM_ROW]: { type: 'bzz' as const, name: 'Swarm node' } }

function provenance (overrides: Partial<SiteProvenance>): SiteProvenance {
  return {
    host: 'site.eth',
    resolver: 'ens',
    root: { identity: `cid:${CID}` },
    pointers: [{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'chain', block: 26_047_527, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }],
    ddoc: { status: 'met', refusals: [] },
    mountedAt: NOW - 3 * 60_000,
    ...overrides
  }
}

/** `provenance` for a mount a reader that hashes every block read: the answer is verified and the reader named, so the content is the CID the name points at. */
const byReader = (overrides: Partial<SiteProvenance>): SiteProvenance => provenance({ servedFrom: checkedByReader('ipfs'), ...overrides })

describe('liveNameEvidence, where the bytes came from', () => {
  const loadedFrom = (overrides: Partial<SiteProvenance>): string | undefined => liveNameEvidence(provenance(overrides), NOW).rows.find((row) => row.term === 'Loaded from')?.value

  it('names the integration a row read the bytes through, beside the row, for the limit its rating puts on the page', () => {
    const { loadedFrom: loaded } = liveNameEvidence(provenance({ servedFrom: { source: 'web3', record: 'web3', checks: 'unchecked', via: { id: 'p0123456789ab', name: 'web3:// on Ethereum' } } }), NOW)
    expect(loaded).toMatchObject({ row: 'web3', name: 'web3', tone: 'warn', via: { row: 'p0123456789ab', name: 'web3:// on Ethereum' } })
    expect(liveNameEvidence(provenance({ servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified' } }), NOW).loadedFrom).not.toHaveProperty('via')
  })

  describe('for a contract a name\'s web3 record names', () => {
    const ADDRESS = '0x00000000000000000000000000000000000A1101'
    const via = { id: 'p0123456789ab', name: 'web3:// on Ethereum', scheme: 'web3', spelling: ADDRESS.toLowerCase() }
    const contract = (overrides: Partial<SiteProvenance> = {}): SiteProvenance => provenance({
      host: 'x.example',
      resolver: 'integration',
      root: { identity: `eip155:1:${ADDRESS.toLowerCase()}@19000000` },
      pointers: [{ step: 'contenthash', name: 'x.example', pointer: { kind: 'web3', address: ADDRESS, chain: 'eth' }, provenance: { via: 'integration', provider: 'Names', proven: false }, record: 'web3' }],
      servedFrom: { source: 'web3', record: 'web3', checks: 'unchecked', via },
      ...overrides
    })

    it('is known by the contract\'s address in the spelling the integration gave, and the integration that read it, with what it reported', () => {
      expect(liveNameEvidence(contract(), NOW).content).toEqual({ source: 'live', address: `web3://${ADDRESS.toLowerCase()}`, integration: via.name, identity: `eip155:1:${ADDRESS.toLowerCase()}@19000000` })
    })

    it('is filed under the subject the integration\'s own page of the same contract has, so both origins share one judgment', () => {
      const own = protocolNameEvidence(contract(), { scheme: 'web3', name: via.spelling, integration: via.name }, NOW, false)
      expect(liveNameEvidence(contract(), NOW).content).toMatchObject({ address: (own.content as { address: string }).address })
    })

    it('carries the chain in the subject whenever the spelling the integration gave carries one, as its own page of the contract does', () => {
      const spelled = { ...via, spelling: `${ADDRESS.toLowerCase()}:1` }
      const evidence = liveNameEvidence(contract({ servedFrom: { source: 'web3', record: 'web3', checks: 'unchecked', via: spelled } }), NOW)
      const own = protocolNameEvidence(contract(), { scheme: 'web3', name: spelled.spelling, integration: via.name }, NOW, false)
      expect(evidence.content).toMatchObject({ address: `web3://${spelled.spelling}` })
      expect(evidence.content).toMatchObject({ address: (own.content as { address: string }).address })
    })

    it('has no evidence when the mount reported no identity: no page of a contract is judged for a mount that did not say which contract it read', () => {
      const { root: _root, ...bare } = contract()
      expect(liveNameEvidence(bare, NOW).content).toBeUndefined()
    })

    it('has no evidence when the identity names another contract than the record does, whatever the mount says', () => {
      expect(liveNameEvidence(contract({ root: { identity: `eip155:1:0x${'cd'.repeat(20)}@19000000` } }), NOW).content).toBeUndefined()
    })

    it('has no evidence when the identity is of another chain than Ethereum mainnet', () => {
      expect(liveNameEvidence(contract({ root: { identity: `eip155:5:${ADDRESS.toLowerCase()}@19000000` } }), NOW).content).toBeUndefined()
    })

    it.each<[string | undefined, string]>([[undefined, 'no spelling'], [`0x${'cd'.repeat(20)}`, 'the spelling of another contract'], [`${ADDRESS.toLowerCase()}:es-m`, 'the spelling of another chain'], [`${ADDRESS.toLowerCase()}/index.html`, 'a path']])('has no evidence for a mount that carries %s (%s)', (spelling) => {
      const named = { id: via.id, name: via.name, ...(spelling === undefined ? {} : { spelling }) }
      expect(liveNameEvidence(contract({ servedFrom: { source: 'web3', record: 'web3', checks: 'unchecked', via: named } }), NOW).content).toBeUndefined()
    })

    it('has no evidence of a contract when no integration is named as the one that read it', () => {
      const { servedFrom: _served, ...unnamed } = contract()
      expect(liveNameEvidence(unnamed, NOW).content).toBeUndefined()
    })
  })

  it('gives no content evidence and no Content row for a source that vouches for no root', () => {
    const { root: _root, ...rootless } = provenance({})
    const evidence = liveNameEvidence(rootless, NOW)
    expect(evidence.content).toBeUndefined()
    expect(evidence.rows.map((row) => row.term)).not.toContain('Content')
  })

  it('gives a hash tree as the content for a DDOC bundle root, and shows its hash', () => {
    const evidence = liveNameEvidence(provenance({ root: { kind: 'ddoc', bundleHash: `sha256:${'ab'.repeat(32)}` }, pointers: [{ step: 'contenthash', name: 'site.eth', pointer: { kind: 'url', scheme: 'https', url: 'https://site.example/' }, provenance: { via: 'chain', block: 26_047_527, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }, record: 'https' }] }), NOW)
    expect(evidence.content).toEqual({ source: 'live', tree: `sha256:${'ab'.repeat(32)}`, pointersVerified: true })
    const hash = `sha256:${'ab'.repeat(32)}`
    expect(evidence.rows.find((row) => row.term === 'Content')?.value).toBe(`${hash.slice(0, 12)}…${hash.slice(-8)}`)
  })

  it('shows a reported identity as the Content row but gives it no content evidence', () => {
    const identity = `btih:${'0a'.repeat(20)}`
    const evidence = liveNameEvidence(provenance({ root: { identity } }), NOW)
    expect(evidence.content).toBeUndefined()
    expect(evidence.rows.find((row) => row.term === 'Content')?.value).toBe(`${identity.slice(0, 12)}…${identity.slice(-8)}`)
  })

  it('words the Loaded from row for a served-from that names a source and what stands behind it', () => {
    expect(loadedFrom({ servedFrom: { source: 'https', record: 'https', checks: 'unchecked' } })).toBe(`${ROW_WORDS.https.name} · not checked`)
  })

  it('hides the Loaded from row for a served-from that names a source and nothing about its checks', () => {
    expect(loadedFrom({ servedFrom: { source: 'https', record: 'https' } })).toBeUndefined()
  })

  it('says nothing for a protocol that has one kind of source', () => {
    expect(loadedFrom({})).toBeUndefined()
  })

  const refusedFrom = (source: string, names: Record<string, string>): string | undefined =>
    liveNameEvidence(provenance({ ddoc: { status: 'met', refusals: [{ source, resource: 'bafy' }] } }), NOW, names).rows.find((row) => row.term === 'Refused')?.value

  const NAMES = { 'http://127.0.0.1:20123': "Orivon's IPFS node", 'http://127.0.0.1:20456': "Orivon's Swarm node" }

  it('names the IPFS node, not its loopback address, when it sent what failed its check', () => {
    expect(refusedFrom('http://127.0.0.1:20123', NAMES)).toBe("1 response(s) from Orivon's IPFS node failed their check and were not used")
  })

  it('names the Swarm node by its own endpoint, never as the IPFS node', () => {
    expect(refusedFrom('http://127.0.0.1:20456', NAMES)).toBe("1 response(s) from Orivon's Swarm node failed their check and were not used")
  })

  it('keeps the address of any other loopback source, a test build\'s fixture gateway among them', () => {
    expect(refusedFrom('http://127.0.0.1:31999', NAMES)).toBe('1 response(s) from http://127.0.0.1:31999 failed their check and were not used')
    expect(refusedFrom('http://127.0.0.1:20123', {})).toBe('1 response(s) from http://127.0.0.1:20123 failed their check and were not used')
  })
})

describe('liveNameEvidence', () => {
  it('says where the name was proven, what it points to, and when it was checked', () => {
    const evidence = liveNameEvidence(byReader({}), NOW)
    expect(evidence.content).toEqual({ source: 'live', cid: CID, pointersVerified: true })
    expect(evidence.nameProven).toBe(true)
    expect(evidence.line).toBe('Name verified by Helios at block 26,047,527, 3 minutes ago')
    expect(evidence.rows).toEqual([
      { term: 'Name', value: 'Proven by Helios at block 26,047,527' },
      { term: 'Content', value: 'cid:bafybeic…olejbcgi' },
      { term: 'Loaded from', value: `${READER_ROW} · verified` },
      { term: 'Record', value: 'Site Owner Default record' },
      { term: 'Checked', value: '3 minutes ago' }
    ])
  })

  it('names an offchain resolver and refused responses', () => {
    const evidence = liveNameEvidence(provenance({
      pointers: [
        { step: 'contenthash', name: 'app.ens.eth', pointer: ipnsKey(KEY), provenance: { via: 'chain', block: 1, offchain: true, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }
      ],
      ddoc: { status: 'met', refusals: [{ source: 'https://a.gateway', resource: CID }, { source: 'https://a.gateway', resource: KEY }] }
    }), NOW)
    expect(evidence.rows.map((r) => r.value)).toEqual(expect.arrayContaining([
      'Proven by Helios at block 1, through an offchain resolver the contract checked',
      '2 response(s) from https://a.gateway failed their check and were not used'
    ]))
  })

  it('calls a bzz:// address verified by what it names', () => {
    const byAddress = liveNameEvidence(provenance({
      root: { identity: `cid:${CID}` },
      pointers: [{ step: 'contenthash', name: CID, pointer: swarmContent(CID), provenance: { via: 'address' } }]
    }), NOW)
    expect(byAddress.line).toBe("Address verified: it is the content's own hash, 3 minutes ago")
    expect(byAddress.rows[0]).toEqual({ term: 'Address', value: "The address is the content's own hash" })
  })

  // A feed-backed bzz:// address reaches main as `identity: cid:<manifest>` with the `version` of the update the Swarm reader followed: the manifest names no content of its own, so its address is worded, and
  // pinned (`contentAddressOf`), as content its reader followed to the latest version it found, and never as the content's own hash.
  describe('a feed-backed bzz:// address', () => {
    const UPDATE = 'bah5acgzaupdateupdateupdateupdateupdateupdateupdateupdateupdatea'
    /** The CID of the content an update holds, which a reader names as the version. */
    const UPDATE_CID = 'bah5acgzak4cqwouzzalomy7vbw7stlnngd4gq4tuzag7giqm5ht67mffvv2q'
    /** A Swarm reference, the one form a `bzz` record's identity takes. */
    const SWARM = 'bah5acgza3ujh6kocl5rkvfvb2xsdbnf5izjsempqppvos36heebtnky2iqnq'
    const FOLLOWED = 'names content its reader followed to the latest version it found'
    const feed = (overrides: Partial<SiteProvenance> = {}): SiteProvenance => provenance({
      root: { identity: `cid:${CID}` },
      pointers: [{ step: 'contenthash', name: CID, pointer: swarmContent(CID), provenance: { via: 'address' } }],
      servedFrom: checkedByReader('bzz'),
      ...overrides
    })

    it('does not call the address the content\'s own hash: it words the content as followed to the latest version its reader found', () => {
      const followed = liveNameEvidence(feed({ version: UPDATE }), NOW)
      expect(followed.line).toBe(`Address verified: it ${FOLLOWED}, 3 minutes ago`)
      expect(followed.rows[0]).toEqual({ term: 'Address', value: `The address ${FOLLOWED}` })
      expect(JSON.stringify(followed)).not.toContain('own hash')
    })

    it('files the content the Website level and the providers are asked about under the version the reader found, never under the address, and leaves the proof of the name as it is', () => {
      const swarm = (overrides: Partial<SiteProvenance> = {}): SiteProvenance => feed({ root: { identity: `cid:${SWARM}` }, pointers: [{ step: 'contenthash', name: SWARM, pointer: swarmContent(SWARM), provenance: { via: 'address' } }], ...overrides })
      const followed = liveNameEvidence(swarm({ version: UPDATE_CID }), NOW)
      expect(followed.content).toEqual({ source: 'live', cid: UPDATE_CID, pointersVerified: true })
      expect(liveNameEvidence(swarm(), NOW).content).toEqual({ source: 'live', cid: SWARM, pointersVerified: true })
      expect(followed.nameProven).toBe(liveNameEvidence(swarm(), NOW).nameProven)
      // A version that is no content id names no content: the address is not asked about in its place.
      expect(liveNameEvidence(swarm({ version: UPDATE }), NOW).content).toEqual({ source: 'live', cid: SWARM, pointersVerified: true, followed: true })
    })

    it('keeps the words of a site that is no feed, whose version is the address\'s own content in either spelling', () => {
      for (const version of [undefined, CID, `cid:${CID}`]) {
        const fixed = liveNameEvidence(feed(version === undefined ? {} : { version }), NOW)
        expect(fixed.line, String(version)).toBe("Address verified: it is the content's own hash, 3 minutes ago")
        expect(fixed.rows[0], String(version)).toEqual({ term: 'Address', value: "The address is the content's own hash" })
      }
    })

    it('words a key as a key, whatever version the reader named, and the address of content only a source checks as followed too', () => {
      const key = liveNameEvidence(feed({ version: UPDATE, pointers: [{ step: 'contenthash', name: KEY, pointer: ipnsKey(KEY), provenance: { via: 'address' } }] }), NOW)
      expect(key.line).toBe('Address not verified: Reader says what its key names, and Orivon did not check')
      const other = liveNameEvidence(provenance({ root: { identity: 'arw:abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ' }, version: 'update-2', pointers: [{ step: 'contenthash', name: 'x', pointer: arweaveContent('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'), provenance: { via: 'address' } }] }), NOW)
      expect(other.line).toBe(`Address verified: it ${FOLLOWED}, 3 minutes ago`)
    })

    it('words a pin of it as followed content when it was kept offline, and a pin of the address\'s own content as before', () => {
      const pin = { identity: `cid:${CID}` as const, type: 'bzz', via: 'content' as const, pointersVerified: true }
      const followed = pinnedNameEvidence({ ...pin, followed: true }, true)
      expect(followed.line).toBe(`Kept offline from the content its address pointed to. The address ${FOLLOWED} when it was kept offline`)
      expect(followed.rows[1]).toEqual({ term: 'Address', value: `The address ${FOLLOWED} when it was kept offline` })
      expect(pinnedNameEvidence(pin, true).rows[1]).toEqual({ term: 'Address', value: "The address is the content's own hash" })
    })

    it('says nothing of the address\'s hash when a node or a resolver that cannot prove its answer said it, or a DNSLink led to it', () => {
      const unproven = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'bzz', via: 'content', pointersVerified: false, followed: true, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } }, true)
      expect(unproven.rows[1]?.value).toBe('As dRPC said, not proven when it was kept offline')
      expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'bzz', via: 'dnslink', pointersVerified: false, followed: true }, true).rows[1]?.value).toMatch(/DNSLink/)
    })
  })

  it('carries a DNSLink as unverified, and a failed file, into the content evidence', () => {
    const viaDns = liveNameEvidence(byReader({
      pointers: [
        { step: 'contenthash', name: 'uni.eth', pointer: dnslinkName('app.example'), provenance: { via: 'fixture' } },
        { step: 'dnslink', domain: 'app.example', target: `/ipfs/${CID}` }
      ],
      ddoc: { status: 'met', refusals: [] }
    }), NOW)
    expect(viaDns.content).toEqual({ source: 'live', cid: CID, pointersVerified: false })
    expect(viaDns.nameProven).toBe(false)
    expect(viaDns.line).toBe('Name not verified: it points through DNS (app.example)')
    expect(viaDns.rows.map((r) => r.value)).toContain('Via DNS: app.example, which anyone on the network path could forge')
    expect(liveNameEvidence(byReader({ ddoc: { status: 'failed', resource: '/app.js', refusals: [] } }), NOW).content).toMatchObject({ failedResource: '/app.js' })
  })

  it('words a DNS hop an installed source says it followed as that source\'s word, and never as verified', () => {
    const named = { step: 'contenthash' as const, name: 'site.eth', pointer: ipnsKey(KEY), provenance: { via: 'chain' as const, block: 26_047_527, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }
    const viaDns = liveNameEvidence(provenance({
      pointers: [{ ...named, pointer: dnslinkName('app.example') }, { step: 'dnslink', domain: 'app.example', target: `/ipfs/${CID}`, viaSource: 'Example source' }]
    }), NOW)
    expect(viaDns.line).toBe('Name not verified: Example source says where it leads, and Orivon did not check')
    expect(viaDns.rows.map((r) => r.value)).toContain('Example source says it followed the DNS name app.example, which Orivon did not check')
  })

  it('calls an ipfs:// or ipns:// address verified by what it names, with no light client involved', () => {
    const byCid = liveNameEvidence(provenance({
      host: `${CID}.ipfs.orivon`,
      pointers: [{ step: 'contenthash', name: CID, pointer: ipfsContent(CID), provenance: { via: 'address' } }]
    }), NOW)
    expect(byCid.nameProven).toBe(true)
    expect(byCid.line).toBe("Address verified: it is the content's own hash, 3 minutes ago")
    expect(byCid.rows[0]).toEqual({ term: 'Address', value: "The address is the content's own hash" })
    const byKey = liveNameEvidence(provenance({
      pointers: [
        { step: 'contenthash', name: KEY, pointer: ipnsKey(KEY), provenance: { via: 'address' } }
      ]
    }), NOW)
    expect(byKey.nameProven).toBe(false)
    expect(byKey.line).toBe('Address not verified: its source says what its key names, and Orivon did not check')
    expect(byKey.rows[0]).toEqual({ term: 'Address', value: 'The address is a key; the content is whatever its signed record names' })
    const byDnslink = liveNameEvidence(provenance({
      pointers: [
        { step: 'contenthash', name: 'docs.ipfs.tech', pointer: dnslinkName('docs.ipfs.tech'), provenance: { via: 'address' } },
        { step: 'dnslink', domain: 'docs.ipfs.tech', target: `/ipfs/${CID}` }
      ]
    }), NOW)
    expect(byDnslink.nameProven).toBe(false)
    expect(byDnslink.line).toBe('Address not verified: it points through DNS (docs.ipfs.tech)')
    expect(byDnslink.rows[0]).toEqual({ term: 'Address', value: 'The address is a DNS name, followed through DNSLink' })
    const byValue = liveNameEvidence(provenance({
      pointers: [{ step: 'contenthash', name: 'docs.ipfs.tech', pointer: dnslinkName('docs.ipfs.tech', `/ipfs/${CID}`), provenance: { via: 'address' } }]
    }), NOW)
    expect(byValue.nameProven).toBe(false)
    expect(byValue.line).toBe('Address not verified: it points through DNS (docs.ipfs.tech)')
  })

  it('words an address of content only a source can check by the record type it is of, and the content a reader hashes block by block as its own hash', () => {
    const wordsOf = (pointer: ContentPointer): { readonly row: string | undefined, readonly line: string } => {
      const evidence = liveNameEvidence(provenance({ pointers: [{ step: 'contenthash', name: 'address', pointer, provenance: { via: 'address' } }] }), NOW)
      return { row: evidence.rows[0]?.value, line: evidence.line }
    }
    const own = (name: string): { readonly row: string, readonly line: string } => ({
      row: `The address names content by its own identifier (${name})`,
      line: `Address verified: it names content by its own identifier (${name}), 3 minutes ago`
    })
    const hash = { row: "The address is the content's own hash", line: "Address verified: it is the content's own hash, 3 minutes ago" }
    expect(wordsOf(arweaveContent('A'.repeat(43)))).toEqual(own('Arweave'))
    expect(wordsOf(magnetContent('0a'.repeat(20), 1))).toEqual(own('Torrent'))
    expect(wordsOf(magnetContent('0b'.repeat(32), 2))).toEqual(own('Torrent'))
    expect(wordsOf(ethfsFile(`0x${'ab'.repeat(20)}`))).toEqual(own('EthFS'))
    expect(wordsOf(ipfsContent(CID))).toEqual(hash)
    expect(wordsOf(swarmContent(CID))).toEqual(hash)
  })

  it('words a typed address that is neither content nor a key, a web3 contract or a DDOC bundle, in the line as its row does, whatever version its source named', () => {
    const wordsOf = (pointer: ContentPointer, version?: string): { readonly row: string | undefined, readonly line: string } => {
      const evidence = liveNameEvidence(provenance({ ...(version === undefined ? {} : { version }), pointers: [{ step: 'contenthash', name: 'address', pointer, provenance: { via: 'address' } }] }), NOW)
      return { row: evidence.rows[0]?.value, line: evidence.line }
    }
    const web3: ContentPointer = { kind: 'web3', address: '0x00000000000000000000000000000000000A1101', chain: 'eth' }
    const bundle: ContentPointer = { kind: 'ddoc-root', bundleHash: `sha256:${'ab'.repeat(32)}` }
    for (const version of [undefined, 'update-2']) {
      expect(wordsOf(web3, version), String(version)).toEqual({ row: 'The address names a contract that serves a site through web3://', line: 'Address verified: it names a contract that serves a site through web3://, 3 minutes ago' })
      expect(wordsOf(bundle, version), String(version)).toEqual({ row: 'The address names a DDOC bundle, by its hash', line: 'Address verified: it names a DDOC bundle, by its hash, 3 minutes ago' })
    }
  })
})

describe('the node that answered', () => {
  const answered = (answeredBy: { id: string, provider: string, proven: boolean }): SiteProvenance => byReader({
    pointers: [{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'chain', block: 26_047_527, offchain: false, answeredBy } }]
  })

  it('says a node that proves its answers proved the name', () => {
    const evidence = liveNameEvidence(answered({ id: 'helios', provider: 'Helios', proven: true }), NOW)
    expect(evidence.rows[0]).toEqual({ term: 'Name', value: 'Proven by Helios at block 26,047,527' })
    expect(evidence.content).toEqual({ source: 'live', cid: CID, pointersVerified: true })
  })

  it('says a node that cannot prove its answers only said so, and the name is not proven', () => {
    const evidence = liveNameEvidence(answered({ id: 'drpc', provider: 'dRPC', proven: false }), NOW)
    expect(evidence.nameProven).toBe(false)
    expect(evidence.rows[0]).toEqual({ term: 'Name', value: 'As dRPC said at block 26,047,527, not proven' })
    expect(evidence.line).toBe('Name not verified: dRPC said so at block 26,047,527, and cannot prove its answers, 3 minutes ago')
    expect(evidence.content).toEqual({ source: 'live', cid: CID, pointersVerified: false, unprovenBy: 'dRPC' })
  })

  it('says an offchain resolver was checked only when the node that answered proves its answers', () => {
    const offchain = (answeredBy: { id: string, provider: string, proven: boolean }): SiteProvenance => provenance({
      pointers: [{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'chain', block: 7, offchain: true, answeredBy } }]
    })
    expect(liveNameEvidence(offchain({ id: 'helios', provider: 'Helios', proven: true }), NOW).rows[0]?.value).toBe('Proven by Helios at block 7, through an offchain resolver the contract checked')
    expect(liveNameEvidence(offchain({ id: 'drpc', provider: 'dRPC', proven: false }), NOW).rows[0]?.value).toBe('As dRPC said at block 7, not proven, through an offchain resolver')
  })

  it('lowers the Delivery level, and leaves the Website level, when the node cannot prove its answers', () => {
    const trust = (provenance: SiteProvenance) => buildSiteTrust('https://site.eth', null, false, undefined, undefined, NOW, liveNameEvidence(provenance, NOW))
    const helios = trust(answered({ id: 'helios', provider: 'Helios', proven: true }))
    const drpc = trust(answered({ id: 'drpc', provider: 'dRPC', proven: false }))
    expect(helios.delivery.level).toBe(2)
    expect(drpc.delivery.level).toBe(1)
    expect(drpc.level.level).toBe(helios.level.level)
  })

  it('words a pin that records its node, and reads a pin that records none as proven, naming no node', () => {
    const unproven = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', block: 7, pointersVerified: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } }, false)
    expect(unproven.rows[1]).toEqual({ term: 'Name', value: 'As dRPC said at block 7, not proven when it was kept offline' })
    expect(unproven.nameProven).toBe(false)
    expect(unproven.content).toMatchObject({ source: 'pinned', unprovenBy: 'dRPC' })
    const old = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', block: 7, pointersVerified: true }, false)
    expect(old.rows[1]?.value).toBe('Proven at block 7 when it was kept offline')
    expect(old.content).toEqual({ source: 'pinned', cid: CID, pointersVerified: true })
    const proving = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', block: 7, pointersVerified: true, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }, false)
    expect(proving.rows[1]?.value).toBe('Proven by Helios at block 7 when it was kept offline')
  })
})

describe('pinnedNameEvidence', () => {
  it('words a pin that records a name resolver as that resolver said it, and holds the page to the nodes it read through', () => {
    const rowOf = (handle: string): { row: string, name: string } | undefined => handle === 'nabc' ? { row: 'node-row', name: 'A node' } : undefined
    const heldRowOf = (row: string): { row: string, name: string, carried: boolean } | undefined => row === 'ens-row' ? { row, name: 'Names', carried: true } : row === 'installed-row' ? { row, name: 'Names', carried: false } : undefined
    const proven = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', block: 7, pointersVerified: true, resolver: { row: 'ens-row', provider: 'Names', proven: true, provedBy: ['nabc'] } }, false, rowOf, heldRowOf)
    expect(proven.rows[1]).toEqual({ term: 'Name', value: 'Names said, proven at block 7 when it was kept offline' })
    expect(proven.provedBy).toEqual([{ row: 'node-row', name: 'A node' }])
    expect(proven.content).toEqual({ source: 'pinned', cid: CID, pointersVerified: true })
    const unproven = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', block: 7, pointersVerified: false, resolver: { row: 'ens-row', provider: 'Names', proven: false } }, false, undefined, heldRowOf)
    expect(unproven.rows[1]).toEqual({ term: 'Name', value: 'As Names said at block 7, not proven when it was kept offline' })
    expect(unproven.content).toMatchObject({ source: 'pinned', unprovenBy: 'Names' })
    expect(unproven).not.toHaveProperty('provedBy')
    expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', pointersVerified: true, resolver: { row: 'installed-row', provider: 'Names', proven: true } }, false, undefined, heldRowOf).rows[1]?.value).toBe('Names said, proven when it was kept offline')
    expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', pointersVerified: true, resolver: { row: 'ens-row', provider: 'Names', proven: true, provedBy: ['nunheld'] } }, false, undefined, heldRowOf).provedBy).toEqual([{ row: 'node:nunheld', name: 'a provider this browser no longer holds' }])
  })

  it('says what an installed app came from and how its name was proven', () => {
    expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', block: 7, pointersVerified: true }, false)).toEqual({
      content: { source: 'pinned', cid: CID, pointersVerified: true },
      nameProven: true,
      line: 'Kept offline from the content its name pointed to. Proven at block 7 when it was kept offline',
      rows: [{ term: 'Kept offline from', value: 'bafybeiczdb3…olejbcgi' }, { term: 'Name', value: 'Proven at block 7 when it was kept offline' }]
    })
    expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'dnslink', pointersVerified: false }, false).rows[1]?.value).toMatch(/DNSLink/)
    expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', pointersVerified: true }, false).rows[1]?.value).toMatch(/test fixture/)
  })

  it('says an app installed from an address needed no proof of a name, and is no test fixture', () => {
    const evidence = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', pointersVerified: true }, true)
    expect(evidence.line).toBe("Kept offline from the content its address pointed to. The address is the content's own hash")
    expect(evidence.rows[1]).toEqual({ term: 'Address', value: "The address is the content's own hash" })
    expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'key', pointersVerified: true }, true).rows[1]?.value).toBe('A key whose signed record named the content when it was kept offline')
    expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'dnslink', pointersVerified: false }, true).rows[1]?.value).toMatch(/DNSLink/)
  })
})

describe('chooseNameEvidence', () => {
  const pinned = { identity: 'cid:bafkreiapinnedcontentaddressxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' as const, type: 'ipfs', via: 'content' as const, block: 7, pointersVerified: true }

  it('describes the bytes the tab shows: the pin when served from it, else the live mount', () => {
    expect(chooseNameEvidence(pinned, true, byReader({}), 'x', NOW, false).content).toMatchObject({ source: 'pinned' })
    expect(chooseNameEvidence(pinned, false, byReader({}), 'x', NOW, false).content).toMatchObject({ source: 'live' })
    expect(chooseNameEvidence(undefined, false, byReader({}), 'x', NOW, false).content).toMatchObject({ source: 'live' })
    expect(chooseNameEvidence(pinned, false, null, 'x', NOW, false).content).toMatchObject({ source: 'pinned' })
  })

  it('says why nothing is known when the verifier has no answer and nothing is installed', () => {
    const none = chooseNameEvidence(undefined, false, null, 'Catching up with the chain, since just now.', NOW, false)
    expect(none).toMatchObject({ content: undefined, nameProven: false, line: 'Name not verified. Catching up with the chain, since just now.' })
    expect(chooseNameEvidence(undefined, false, null, 'Not loaded yet.', NOW, true).line).toBe('Address not verified. Not loaded yet.')
  })

  it('keeps the Website level a site earned when the verifier cannot be asked, and says it is the last check', () => {
    const last = byReader({ mountedAt: NOW - 20 * 60_000 })
    const evidence = chooseNameEvidence(undefined, false, last, 'x', NOW, false, {}, true)
    expect(evidence.content).toEqual({ source: 'live', cid: CID, pointersVerified: true })
    expect(evidence.rows).toContainEqual({ term: 'Checked', value: '20 minutes ago' })
    expect(evidence.rows).toContainEqual({ term: 'Now', value: 'It could not be checked again just now, so this is the last check.' })
    expect(chooseNameEvidence(undefined, false, last, 'x', NOW, false).rows.some((row) => row.term === 'Now')).toBe(false)
  })

  it('still reports a file that failed its check, kept or not', () => {
    const tampered = byReader({ ddoc: { status: 'failed', resource: '/app.js', refusals: [] } })
    expect(chooseNameEvidence(undefined, false, tampered, 'x', NOW, false, {}, true).content).toMatchObject({ failedResource: '/app.js' })
  })
})

describe('liveNameEvidence, which source loaded the page and what that proves', () => {
  const SERVER = 'https://bisq.org/'
  const TREE = `sha256:${'ab'.repeat(32)}`
  const onChain = { via: 'chain', block: 26_047_527, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
  const fail = (source: string, overrides: Partial<SourceFailure> = {}): SourceFailure =>
    ({ source, record: 'ipfs', failure: 'unavailable', sourceFault: false, message: 'did not answer', ...overrides })
  const ipfs = (overrides: Partial<SiteProvenance> = {}): SiteProvenance => provenance({ ...overrides })
  const web = (scheme: 'https' | 'http', overrides: Partial<SiteProvenance> = {}): SiteProvenance => {
    const { root: _root, ...rootless } = provenance({})
    return {
      ...rootless,
      pointers: [{ step: 'contenthash', name: 'site.eth', record: scheme, pointer: { kind: 'url', scheme, url: SERVER.replace('https', scheme) }, provenance: onChain }],
      ...overrides
    }
  }

  it("names Orivon's IPFS node and what it proves", () => {
    const { loadedFrom } = liveNameEvidence(ipfs({ servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified', failed: [] } }), NOW, {}, false, IPFS_INSTALLED_ROWS)
    expect(loadedFrom).toEqual({ row: IPFS_NODE, name: IPFS_WORDS.node.name, text: `${IPFS_WORDS.node.name} · verified`, tone: 'ok', record: 'Site Owner Default record', failed: [], faulty: [] })
  })

  it('says the person chose the gateways, why, and what failed first', () => {
    const { loadedFrom, rows } = liveNameEvidence(ipfs({
      servedFrom: { reason: IPFS_WORDS.gateways.yes, source: IPFS_GATEWAYS, record: 'ipfs', checks: 'verified', failed: [fail(IPFS_NODE, { message: 'no peer had it' })] }
    }), NOW, {}, false, IPFS_INSTALLED_ROWS)
    expect(loadedFrom).toMatchObject({
      text: `${IPFS_WORDS.gateways.name} · verified, because ${IPFS_WORDS.gateways.yes}`,
      tone: 'ok',
      choice: 'chosen',
      failed: [`${IPFS_WORDS.node.name} could not load it: no peer had it`],
      faulty: []
    })
    expect(rows.map((row) => row.term)).toEqual(expect.arrayContaining(['Loaded from', 'Record', 'Tried first']))
    expect(rows.find((row) => row.term === 'Tried first')?.value).toBe(`${IPFS_WORDS.node.name} could not load it: no peer had it`)
  })

  it('names a source an installed integration brought by the name its declaration gave, in the page it loaded and in the sources tried first', () => {
    const MIRROR = 'https://source.example#mirror'
    const installed = { ...IPFS_INSTALLED_ROWS, [MIRROR]: { type: 'ipfs' as const, name: 'Example mirror' } }
    const { loadedFrom, rows } = liveNameEvidence(ipfs({
      servedFrom: { source: MIRROR, record: 'ipfs', checks: 'verified', failed: [fail(IPFS_GATEWAYS, { message: 'no gateway had it' })] },
      crossCheck: { with: IPFS_GATEWAYS, compared: 0, differed: [] }
    }), NOW, {}, false, installed)
    expect(loadedFrom).toMatchObject({ row: MIRROR, text: 'IPFS Example mirror · verified', tone: 'ok' })
    expect(rows.find((row) => row.term === 'Tried first')?.value).toBe(`${IPFS_WORDS.gateways.name} could not load it: no gateway had it`)
    const failed = liveNameEvidence(ipfs({ servedFrom: { source: IPFS_GATEWAYS, record: 'ipfs', checks: 'verified', failed: [fail(MIRROR, { failure: 'unverifiable', sourceFault: true, message: 'sent a block that failed its hash' })] }, crossCheck: { with: MIRROR, compared: 3, differed: [] } }), NOW, {}, false, installed)
    expect(failed.loadedFrom?.failed).toEqual(['IPFS Example mirror sent data that failed its check'])
    expect(failed.loadedFrom?.crossCheck?.text).toBe('Checked against IPFS Example mirror: 3 files the same')
  })

  it('falls back to the row id for an installed row it was not told of', () => {
    const MIRROR = 'https://source.example#mirror'
    expect(liveNameEvidence(ipfs({ servedFrom: { source: MIRROR, record: 'ipfs', checks: 'verified', failed: [] } }), NOW).loadedFrom?.text).toBe(`${MIRROR} · verified`)
  })

  it('names a source that sent data failing its check, never as one that merely could not answer', () => {
    const { loadedFrom } = liveNameEvidence(ipfs({
      servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified', failed: [fail(IPFS_GATEWAYS, { failure: 'unverifiable', sourceFault: true, message: 'a.gateway sent bytes that failed their hash' })] }
    }), NOW, {}, false, IPFS_INSTALLED_ROWS)
    expect(loadedFrom?.failed).toEqual([`${IPFS_WORDS.gateways.name} sent data that failed its check`])
    expect(loadedFrom?.faulty).toEqual(loadedFrom?.failed)
  })

  it('lists later failures as further rows, after the first', () => {
    const { rows } = liveNameEvidence(ipfs({
      servedFrom: { source: 'https', record: 'https', checks: 'unchecked', failed: [fail(IPFS_NODE), fail(IPFS_GATEWAYS), fail(SWARM_ROW, { record: 'bzz' })] }
    }), NOW)
    expect(rows.filter((row) => row.term === 'Then tried')).toHaveLength(2)
  })

  it('checks a server\'s files against its DDOC tree when the name anchors one, and gives the tree as content', () => {
    const evidence = liveNameEvidence(web('https', { root: { kind: 'ddoc', bundleHash: TREE }, servedFrom: { source: 'https', record: 'https', checks: 'ddoc', failed: [] } }), NOW)
    expect(evidence.loadedFrom).toMatchObject({ text: `${ROW_WORDS.https.name} (bisq.org) · checked against its DDOC tree`, tone: 'ok', record: 'its content.https record' })
    expect(evidence.content).toEqual({ source: 'live', tree: TREE, pointersVerified: true })
  })

  it('says a server nothing checks is not checked, and is warned about', () => {
    const evidence = liveNameEvidence(web('https', { servedFrom: { source: 'https', record: 'https', checks: 'unchecked', failed: [] } }), NOW)
    expect(evidence.loadedFrom).toMatchObject({ text: `${ROW_WORDS.https.name} (bisq.org) · not checked`, tone: 'warn' })
    expect(evidence.content).toEqual({ source: 'live', server: 'bisq.org', protected: true })
  })

  it('says plain HTTP is unprotected, in the danger tone, and marks the content unprotected', () => {
    const evidence = liveNameEvidence(web('http', { servedFrom: { source: 'http', record: 'http', checks: 'unprotected', failed: [] } }), NOW)
    expect(evidence.loadedFrom).toMatchObject({ text: `${ROW_WORDS.http.name} (bisq.org) · unprotected`, tone: 'danger', record: 'its content.http record' })
    expect(evidence.content).toEqual({ source: 'live', server: 'bisq.org', protected: false })
  })

  it('marks a page that came over plain HTTP, whether or not its files were checked afterwards, and no other', () => {
    expect(liveNameEvidence(web('http', { servedFrom: { source: 'http', record: 'http', checks: 'unprotected', failed: [] } }), NOW).plainHttp).toBe(true)
    expect(liveNameEvidence(web('http', { root: { kind: 'ddoc', bundleHash: TREE }, servedFrom: { source: 'http', record: 'http', checks: 'ddoc', failed: [] } }), NOW).plainHttp).toBe(true)
    expect(liveNameEvidence(web('https', { servedFrom: { source: 'https', record: 'https', checks: 'unchecked', failed: [] } }), NOW).plainHttp).toBe(false)
    expect(liveNameEvidence(web('https', { root: { kind: 'ddoc', bundleHash: TREE }, servedFrom: { source: 'https', record: 'https', checks: 'ddoc', failed: [] } }), NOW).plainHttp).toBe(false)
    expect(liveNameEvidence(ipfs({ servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified', failed: [] } }), NOW).plainHttp).toBe(false)
  })

  it('names the owner\'s own record for a contenthash that points at a server', () => {
    const owned = web('https', { servedFrom: { source: 'https', record: 'https', checks: 'unchecked', failed: [] } })
    const [step] = owned.pointers
    const { record: _record, ...plain } = step as Extract<typeof step, { step: 'contenthash' }>
    expect(liveNameEvidence({ ...owned, pointers: [plain] }, NOW).loadedFrom?.record).toBe('Site Owner Default record')
  })

  it('has no loadedFrom, and no Loaded from row, without a source and checks', () => {
    const evidence = liveNameEvidence(ipfs({ servedFrom: { source: IPFS_NODE } }), NOW)
    expect(evidence.loadedFrom).toBeUndefined()
    expect(evidence.rows.map((row) => row.term)).not.toContain('Loaded from')
  })

  it('shows one Loaded from row when a mount names its source', () => {
    const { rows } = liveNameEvidence(ipfs({ servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified', failed: [] } }), NOW, {}, false, IPFS_INSTALLED_ROWS)
    expect(rows.filter((row) => row.term === 'Loaded from')).toEqual([{ term: 'Loaded from', value: "Orivon's IPFS node · verified" }])
  })

  it('gives no tree evidence for a DDOC root whose files nothing checked, only the server', () => {
    const evidence = liveNameEvidence(web('https', { root: { kind: 'ddoc', bundleHash: TREE }, ddoc: { status: 'unchecked', refusals: [] }, servedFrom: { source: 'https', record: 'https', checks: 'unchecked', failed: [] } }), NOW)
    expect(evidence.content).toEqual({ source: 'live', server: 'bisq.org', protected: true })
    expect(liveNameEvidence(ipfs({ root: { kind: 'ddoc', bundleHash: TREE }, ddoc: { status: 'unchecked', refusals: [] } }), NOW).content).toBeUndefined()
  })

  it('warns in the danger tone when a file of a DDOC-checked server failed its check', () => {
    const evidence = liveNameEvidence(web('https', { root: { kind: 'ddoc', bundleHash: TREE }, ddoc: { status: 'failed', resource: '/app.js', refusals: [] }, servedFrom: { source: 'https', record: 'https', checks: 'ddoc', failed: [] } }), NOW)
    expect(evidence.loadedFrom?.tone).toBe('danger')
    expect(evidence.content).toMatchObject({ tree: TREE, failedResource: '/app.js' })
  })

  it('shows the first failure as Tried first and at most three more as Then tried, keeping all in failed', () => {
    const failures = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => fail(id))
    const { loadedFrom, rows } = liveNameEvidence(ipfs({ servedFrom: { source: 'https', record: 'https', checks: 'unchecked', failed: failures } }), NOW)
    expect(rows.filter((row) => row.term === 'Tried first')).toHaveLength(1)
    expect(rows.filter((row) => row.term === 'Then tried')).toHaveLength(3)
    expect(loadedFrom?.failed).toHaveLength(6)
  })

  it('names the address itself as the record for a step read from the address', () => {
    const viaAddress = provenance({
      pointers: [{ step: 'contenthash', name: `ipfs://${CID}`, pointer: ipfsContent(CID), provenance: { via: 'address' } }],
      servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified', failed: [] }
    })
    expect(liveNameEvidence(viaAddress, NOW).loadedFrom?.record).toBe('the address itself')
  })

  describe('for a DNS name read from an ipns:// address', () => {
    const value = `/ipfs/${CID}`
    const viaDnslink = (record: RecordType | undefined): SiteProvenance => provenance({
      pointers: [
        { step: 'contenthash', name: 'docs.example', pointer: dnslinkName('docs.example', value), provenance: { via: 'address' }, ...(record !== undefined && { record }) },
        { step: 'dnslink', domain: 'docs.example', target: value }
      ],
      servedFrom: { source: IPFS_NODE, record: record ?? 'ipfs', checks: 'verified', failed: [] }
    })

    it('words the first DNSLink value as the Site Owner Default record', () => {
      expect(liveNameEvidence(viaDnslink(undefined), NOW).loadedFrom?.record).toBe('Site Owner Default record (the first DNSLink value)')
    })

    it('words any other DNSLink value by its shortened text', () => {
      const shown = liveNameEvidence(viaDnslink('ipfs'), NOW)
      expect(shown.loadedFrom?.record).toBe('its DNSLink value /ipfs/bafybe\u2026bcgi')
      expect(shown.rows.find((row) => row.term === 'Record')?.value).toBe('its DNSLink value /ipfs/bafybe\u2026bcgi')
    })

    it('still judges the chain as before: the address is proven, the DNSLink hop is not', () => {
      const evidence = liveNameEvidence(viaDnslink('ipfs'), NOW)
      expect(evidence.nameProven).toBe(false)
      expect(evidence.line).toBe('Address not verified: it points through DNS (docs.example)')
    })
  })

  it('is not content evidence for a mount with no root and no server', () => {
    const { root: _root, ...rootless } = provenance({})
    expect(liveNameEvidence(rootless, NOW).content).toBeUndefined()
  })
})

describe('liveNameEvidence, what comparing the site with a second source found', () => {
  const served = { source: IPFS_NODE, record: 'ipfs' as const, checks: 'verified' as const }
  const withReport = (crossCheck: SiteProvenance['crossCheck']): ReturnType<typeof liveNameEvidence> => liveNameEvidence(provenance({ servedFrom: served, ...(crossCheck !== undefined && { crossCheck }) }), NOW, {}, false, SWARM_INSTALLED)
  const SWARM = 'Swarm node'

  it('says nothing while the cross-check is off', () => {
    const evidence = withReport(undefined)
    expect(evidence.loadedFrom?.crossCheck).toBeUndefined()
    expect(evidence.rows.some((row) => row.term === 'Cross-check')).toBe(false)
  })

  it('says how many files were the same, and a single one in the singular', () => {
    expect(withReport({ with: SWARM_ROW, compared: 12, differed: [] }).loadedFrom?.crossCheck).toEqual({ text: `Checked against ${SWARM}: 12 files the same`, tone: 'ok' })
    expect(withReport({ with: SWARM_ROW, compared: 1, differed: [] }).loadedFrom?.crossCheck?.text).toBe(`Checked against ${SWARM}: 1 file the same`)
  })

  it('names the second source and the path when the bytes differ, and counts the other paths', () => {
    expect(withReport({ with: SWARM_ROW, compared: 3, differed: [{ path: '/app.js' }] }).loadedFrom?.crossCheck).toEqual({ text: `${SWARM} sent different bytes for /app.js`, tone: 'danger' })
    expect(withReport({ with: SWARM_ROW, compared: 3, differed: [{ path: '/app.js' }, { path: '/b.js' }, { path: '/c.js' }] }).loadedFrom?.crossCheck?.text).toBe(`${SWARM} sent different bytes for /app.js and 2 more`)
  })

  it('cuts a long path', () => {
    const shown = withReport({ with: SWARM_ROW, compared: 1, differed: [{ path: `/${'a'.repeat(200)}` }] }).loadedFrom?.crossCheck?.text ?? ''
    expect(shown.length).toBeLessThan(SWARM.length + 100)
    expect(shown).toContain('…')
  })

  it('says there is no second source, quietly', () => {
    expect(withReport({ compared: 0, differed: [] }).loadedFrom?.crossCheck).toEqual({ text: 'No second source to compare with', tone: 'muted' })
  })

  it('says why nothing could be compared, or that nothing has been yet, quietly', () => {
    expect(withReport({ with: SWARM_ROW, compared: 0, differed: [], failed: 'it did not load in time' }).loadedFrom?.crossCheck).toEqual({ text: `Could not check against ${SWARM}: it did not load in time`, tone: 'muted' })
    expect(withReport({ with: SWARM_ROW, compared: 0, differed: [] }).loadedFrom?.crossCheck).toEqual({ text: `Not checked against ${SWARM} yet`, tone: 'muted' })
  })

  it('adds what could not be compared to the files that were', () => {
    expect(withReport({ with: SWARM_ROW, compared: 4, differed: [], failed: 'it has no /x.js' }).loadedFrom?.crossCheck?.text).toBe(`Checked against ${SWARM}: 4 files the same (it has no /x.js)`)
  })

  it('has a row of its own among the evidence, after where the page loaded from', () => {
    const rows = withReport({ with: SWARM_ROW, compared: 12, differed: [] }).rows.map((row) => row.term)
    expect(rows.indexOf('Cross-check')).toBeGreaterThan(rows.indexOf('Loaded from'))
    expect(rows.indexOf('Cross-check')).toBeLessThan(rows.indexOf('Checked'))
  })
})

describe('liveNameEvidence, for a name an installed resolver said', () => {
  const said = byReader({ host: 'site.fixturens', resolver: 'integration', pointers: [{ step: 'contenthash', name: 'site.fixturens', pointer: ipfsContent(CID), provenance: { via: 'integration', provider: 'Fixture names', proven: false } }] })

  it('words the name row as the resolver said it, not proven, and the line says the name is not verified', () => {
    const evidence = liveNameEvidence(said, NOW)
    expect(evidence.rows.find((row) => row.term === 'Name')?.value).toBe('As Fixture names said, not proven')
    expect(evidence.line).toMatch(/^Name not verified: Fixture names said so, and cannot prove its answers/)
    expect(evidence.nameProven).toBe(false)
  })

  it('names the resolver as the party that did not prove the name, so the level falls as it does for a node', () => {
    expect(liveNameEvidence(said, NOW).content).toEqual({ source: 'live', cid: CID, pointersVerified: false, unprovenBy: 'Fixture names' })
  })
})

describe('liveNameEvidence, for a name an installed resolver said it proved', () => {
  const claimed = (proof: { readonly proven: boolean, readonly block?: number }): SiteProvenance => byReader({ host: 'site.fixturens', resolver: 'integration', pointers: [{ step: 'contenthash', name: 'site.fixturens', pointer: ipfsContent(CID), provenance: { via: 'integration', provider: 'Fixture names', ...proof } }] })

  it('words the name row as the resolver said it, proven at its block, and the line says the name is verified', () => {
    const evidence = liveNameEvidence(claimed({ proven: true, block: 18_000_000 }), NOW)
    expect(evidence.rows.find((row) => row.term === 'Name')?.value).toBe('Fixture names said, proven at block 18,000,000')
    expect(evidence.line).toMatch(/^Name verified: Fixture names said it proved this at block 18,000,000, /)
    expect(evidence.nameProven).toBe(true)
  })

  it('words a proof with no block without one', () => {
    const evidence = liveNameEvidence(claimed({ proven: true }), NOW)
    expect(evidence.rows.find((row) => row.term === 'Name')?.value).toBe('Fixture names said, proven')
    expect(evidence.line).toMatch(/^Name verified: Fixture names said it proved this, /)
  })

  it('names the resolver as the one that said it proved the name, and not as one that did not, so the level is the proven name\'s', () => {
    expect(liveNameEvidence(claimed({ proven: true, block: 5 }), NOW).content).toEqual({ source: 'live', cid: CID, pointersVerified: true, provenBy: 'Fixture names' })
  })

  it('words an unproven answer that names a block with the block, and still not as proven', () => {
    const evidence = liveNameEvidence(claimed({ proven: false, block: 5 }), NOW)
    expect(evidence.rows.find((row) => row.term === 'Name')?.value).toBe('As Fixture names said at block 5, not proven')
    expect(evidence.line).toMatch(/^Name not verified: Fixture names said so at block 5, and cannot prove its answers/)
    expect(evidence.nameProven).toBe(false)
  })

  it('is loaded under a checked load, as a node\'s proven name is', () => {
    expect(loadedUnder(claimed({ proven: true }))).toBe('checked')
    expect(loadedUnder(claimed({ proven: false }))).not.toBe('checked')
  })
})

describe('liveNameEvidence, for a CID an installed reader reported', () => {
  const OTHER = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const verified = { source: 'ipfs', record: 'ipfs' as const, checks: 'verified' as const, checkedBy: { id: 'ipfs', name: 'IPFS' } }
  const helios = { via: 'chain' as const, block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }
  const read = (pointer: ContentPointer, identity: string, served: SiteProvenance['servedFrom'] | null = verified): SiteProvenance =>
    provenance({ root: { identity }, pointers: [{ step: 'contenthash', name: 'site.eth', pointer, provenance: helios, record: 'ipfs' }], ...(served === null ? {} : { servedFrom: served }) })
  const assessed = (p: SiteProvenance) => { const content = liveNameEvidence(p, NOW).content; return content === undefined ? undefined : websiteLevel(content, { status: 'not-published' } as DdocVerdict, undefined, false).assessable }

  it('names the CID for a provider when the walk marked the answer verified and named the reader', () => {
    expect(assessed(read(ipfsContent(CID), `cid:${CID}`))).toEqual({ kind: 'cid', value: CID })
    expect(liveNameEvidence(read(ipfsContent(CID), `cid:${CID}`), NOW).content).toMatchObject({ source: 'live', cid: CID, pointersVerified: true })
  })

  it('names nothing for an answer nothing marked verified, one that names no reader, an identity the record does not name, and a claim of any other identity', () => {
    expect(assessed(read(ipfsContent(CID), `cid:${CID}`, { ...verified, checks: 'unchecked' }))).toBeUndefined()
    const { checkedBy: _named, ...unnamed } = verified
    expect(assessed(read(ipfsContent(CID), `cid:${CID}`, unnamed))).toBeUndefined()
    expect(assessed(read(ipfsContent(CID), `cid:${CID}`, null))).toBeUndefined()
    expect(assessed(read(ipfsContent(CID), `cid:${OTHER}`))).toBeUndefined()
    expect(assessed(read(dnslinkName('a.example'), `cid:${CID}`))).toBeUndefined()
  })

  it('names the CID a reader reported for a key as the reader\'s word, with the name\'s pointers not verified', () => {
    const keyedServed = { source: 'ipfs', record: 'ipfs' as const, checks: 'unchecked' as const, keyedBy: { id: 'ipfs', name: 'IPFS' } }
    const content = liveNameEvidence(read(ipnsKey(KEY), `cid:${CID}`, keyedServed), NOW).content
    expect(liveNameEvidence(read(ipnsKey(KEY), `cid:${CID}`, keyedServed), NOW).readBy).toEqual({ row: 'ipfs', name: 'IPFS' })
    expect(content).toMatchObject({ source: 'live', cid: CID, pointersVerified: false, keyedBy: 'IPFS' })
    expect(websiteLevel(content, { status: 'not-published' } as DdocVerdict, undefined, false)).toMatchObject({ level: 2, assessable: { kind: 'cid', value: CID }, because: expect.stringContaining('said the key this name points to names') })
    const { keyedBy: _unnamed, ...unnamed } = keyedServed
    expect(assessed(read(ipnsKey(KEY), `cid:${CID}`, unnamed))).toBeUndefined()
    expect(assessed(read(ipnsKey(KEY), `cid:${CID}`, verified))).toBeUndefined()
  })

  it('never calls a name that leads to a key proven, live or kept offline, however its own record was proven', () => {
    const keyedServed = { source: 'ipfs', record: 'ipfs' as const, checks: 'unchecked' as const, keyedBy: { id: 'ipfs', name: 'IPFS' } }
    const read1 = read(ipnsKey(KEY), `cid:${CID}`, keyedServed)
    for (const provenance of [read1, withoutReadersCheck(read1)]) {
      const live = liveNameEvidence(provenance, NOW)
      expect(live.nameProven).toBe(false)
      expect(live.line).toBe('Name not verified: IPFS says what its key names, and Orivon did not check')
    }
    // Who may take the key's value as signed is told apart from a name nobody proved, and from one that names its content outright.
    expect(liveNameEvidence(read1, NOW)).toMatchObject({ keyProven: true, readBy: { row: 'ipfs' } })
    expect(liveNameEvidence(withoutReadersCheck(read1), NOW)).not.toHaveProperty('readBy')
    expect(liveNameEvidence({ ...read1, pointers: [{ step: 'contenthash', name: 'site.eth', pointer: ipnsKey(KEY), provenance: { ...helios, answeredBy: { ...helios.answeredBy, proven: false } } }] }, NOW)).not.toHaveProperty('keyProven')
    expect(liveNameEvidence(read(ipfsContent(CID), `cid:${CID}`), NOW)).not.toHaveProperty('keyProven')
    expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'key', pointersVerified: false, reader: { row: 'ipfs' } }, false).nameProven).toBe(false)
  })

  it('words the level of a kept key\'s content as the reader\'s word, never as a DNSLink record\'s', () => {
    for (const reader of [undefined, { row: 'ipfs' }]) {
      const pinned = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'key', pointersVerified: false, ...(reader === undefined ? {} : { reader }) }, false)
      const level = websiteLevel(pinned.content, { status: 'not-published' } as DdocVerdict, undefined, true)
      expect(level.because).toContain('said the key this name points to names')
      expect(level.because).not.toContain('DNSLink')
    }
  })

  it('keeps the reader named, and no longer as the one whose CID a provider is asked about, when the person\'s providers rate it Level 1', () => {
    const keyedServed = { source: 'ipfs', record: 'ipfs' as const, checks: 'unchecked' as const, keyedBy: { id: 'ipfs', name: 'IPFS' } }
    const held = withoutReadersCheck(read(ipnsKey(KEY), `cid:${CID}`, keyedServed))
    expect(assessed(held)).toBeUndefined()
    expect(held.servedFrom).toMatchObject({ checks: 'unchecked', checkedBy: { id: 'ipfs', name: 'IPFS' } })
    expect(held.servedFrom).not.toHaveProperty('keyedBy')
    expect(liveNameEvidence(held, NOW).loadedFrom?.checkedBy).toEqual({ row: 'ipfs', name: 'IPFS' })
  })

  it('words a pin of such a key as the reader\'s word, never as a DNSLink', () => {
    const pinned = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'key', pointersVerified: false }, false)
    expect(pinned.rows[1]?.value).toMatch(/key whose latest value only a reader said/)
    expect(pinned.rows[1]?.value).not.toMatch(/DNSLink/)
  })
})
