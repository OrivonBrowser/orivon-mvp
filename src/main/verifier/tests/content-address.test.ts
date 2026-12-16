import { describe, expect, it } from 'vitest'
import { fromBundleTree, parsePinRecord } from '../../../broker/policy/pin.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import type { ContentPointer } from '../../../protocols/resolution/records.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { contentAddressOf, namesKey, scoredCidOf } from '../content-address.js'
import { checkedByReader } from './reader-checked.test-helpers.js'
import { arweaveContent, cidOf, dnslinkName, ipfsContent, ipnsKey, magnetContent, swarmContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'

function provenance (pointers: SiteProvenance['pointers']): SiteProvenance {
  return { host: 'site.eth', resolver: 'ens', root: { identity: `cid:${CID}` }, pointers, ddoc: { status: 'met', refusals: [] }, mountedAt: 1 }
}

/** A Swarm reference as the CID the reader reports for it: the CID of an IPFS record is no spelling of it. */
const SWARM_CID = `bah5acgza${'a'.repeat(52)}`

/** `provenance`, as the walk leaves it for a reader that reported the CID the first hop names: only such an answer is a content address a pin may keep. */
function viaReader (pointers: SiteProvenance['pointers']): SiteProvenance {
  const first = pointers[0]
  const swarm = first?.step === 'contenthash' && (cidOf(first.pointer, 'bzz') !== undefined || first.record === 'bzz')
  return { ...provenance(pointers), root: { identity: `cid:${swarm ? SWARM_CID : CID}` }, servedFrom: checkedByReader(swarm ? 'bzz' : 'ipfs') }
}

describe('contentAddressOf', () => {
  it('records the root, what the contenthash named, and the block it was proven at', () => {
    expect(contentAddressOf(viaReader([{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }])))
      .toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', block: 7, answeredBy: { id: 'helios', provider: 'Helios', proven: true }, pointersVerified: true })
  })

  it('records the node that answered, whether it proves its answers or not', () => {
    const answered = (answeredBy: { id: string, provider: string, proven: boolean }): SiteProvenance => viaReader([{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'chain', block: 7, offchain: false, answeredBy } }])
    expect(contentAddressOf(answered({ id: 'drpc', provider: 'dRPC', proven: false })))
      .toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', block: 7, pointersVerified: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } })
    expect(contentAddressOf(answered({ id: 'helios', provider: 'Helios', proven: true }))).toHaveProperty('answeredBy', { id: 'helios', provider: 'Helios', proven: true })
    expect(contentAddressOf(answered({ id: 'other-node', provider: 'Helios', proven: true }))).toHaveProperty('answeredBy', { id: 'other-node', provider: 'Helios', proven: true })
  })

  it('records nothing for a site loaded from a record that names a web server, which is not content-addressed', () => {
    const url = (scheme: 'https' | 'http') => ({ step: 'contenthash' as const, name: 'site.eth', pointer: { kind: 'url' as const, scheme, url: `${scheme}://site.example/` }, provenance: { via: 'fixture' as const }, record: scheme })
    expect(contentAddressOf({ host: 'site.eth', resolver: 'ens', pointers: [url('https')], ddoc: { status: 'unchecked', refusals: [] }, mountedAt: 1 })).toBeUndefined()
    expect(contentAddressOf({ ...provenance([url('http')]), root: { kind: 'ddoc', bundleHash: `sha256:${'ab'.repeat(32)}` } })).toBeUndefined()
  })

  it('refuses a site loaded over plain HTTP that no hash tree anchors, since nothing could detect a swapped bundle', () => {
    const http = { step: 'contenthash' as const, name: 'site.eth', pointer: { kind: 'url' as const, scheme: 'http' as const, url: 'http://site.example/' }, provenance: { via: 'fixture' as const }, record: 'http' as const }
    const { root: _root, ...rootless } = provenance([http])
    expect(() => contentAddressOf({ ...rootless, ddoc: { status: 'unchecked', refusals: [] } })).toThrow(/plain HTTP/)
    expect(() => contentAddressOf({ ...provenance([http]), root: { identity: `btih:${'0a'.repeat(20)}` } })).toThrow(/plain HTTP/)
    expect(() => contentAddressOf({ ...provenance([http]), root: { identity: `cid:${CID}` } })).toThrow(/plain HTTP/)
  })

  it('records a DNSLink hop as unverified, and a fixture name with no block', () => {
    expect(contentAddressOf(viaReader([
      { step: 'contenthash', name: 'site.eth', pointer: dnslinkName('a.example'), provenance: { via: 'fixture' } },
      { step: 'dnslink', domain: 'a.example', target: `/ipfs/${CID}` }
    ]))).toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'dnslink', pointersVerified: false })
  })

  it('records a Swarm site', () => {
    const swarm = viaReader([{ step: 'contenthash', name: 'site.eth', pointer: swarmContent(SWARM_CID), provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }])
    expect(contentAddressOf(swarm)).toEqual({ identity: `cid:${SWARM_CID}`, type: 'bzz', via: 'content', block: 7, answeredBy: { id: 'helios', provider: 'Helios', proven: true }, pointersVerified: true })
  })

  it('records the text record a site was mounted from, and nothing for the owner\'s contenthash', () => {
    const helios = { via: 'chain' as const, block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }
    const fromRecord = (record: 'ipfs' | 'bzz' | 'contenthash', pointer: ContentPointer): SiteProvenance =>
      viaReader([{ step: 'contenthash', name: 'site.eth', pointer, provenance: helios, ...(record === 'contenthash' ? {} : { record }) }])
    expect(contentAddressOf(fromRecord('ipfs', ipfsContent(CID)))).toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', record: 'ipfs', block: 7, answeredBy: { id: 'helios', provider: 'Helios', proven: true }, pointersVerified: true })
    expect(contentAddressOf(fromRecord('bzz', swarmContent(SWARM_CID)))).toEqual({ identity: `cid:${SWARM_CID}`, type: 'bzz', via: 'content', record: 'bzz', block: 7, answeredBy: { id: 'helios', provider: 'Helios', proven: true }, pointersVerified: true })
    expect(contentAddressOf(fromRecord('contenthash', ipfsContent(CID)))).not.toHaveProperty('record')
  })

  it.each([
    ['an Arweave record', arweaveContent('a'.repeat(43)), 'arw' as const, `arw:${'a'.repeat(43)}`],
    ['a torrent', magnetContent('a'.repeat(40), 1), 'magnet' as const, `btih:${'a'.repeat(40)}`]
  ])('refuses a site mounted from %s, whose reader reported the identity the record names and was believed for it', (_what, pointer, record, identity) => {
    const hop = { step: 'contenthash' as const, name: 'site.eth', pointer, provenance: { via: 'chain' as const, block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }
    expect(() => contentAddressOf({ ...provenance([hop]), root: { identity }, servedFrom: checkedByReader(record) })).toThrow(/naming content by its content id/)
  })

  it('refuses a site with no root, and a site whose root is a DDOC bundle', () => {
    const hop = [{ step: 'contenthash' as const, name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'fixture' as const } }]
    const { root: _root, ...rootless } = provenance(hop)
    expect(() => contentAddressOf(rootless)).toThrow(/naming content by its content id/)
    expect(() => contentAddressOf({ ...provenance(hop), root: { kind: 'ddoc', bundleHash: `sha256:${'ab'.repeat(32)}` } })).toThrow(/naming content by its content id/)
  })

  it('refuses a site whose source reported only an identity', () => {
    const hop = [{ step: 'contenthash' as const, name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'fixture' as const } }]
    expect(() => contentAddressOf({ ...provenance(hop), root: { identity: `btih:${'0a'.repeat(20)}` } })).toThrow(/naming content by its content id/)
  })

  describe('a site an installed reader read, which reports the identity `cid:<cid>`', () => {
    const helios = { via: 'chain' as const, block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }
    const OTHER = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    const read = (pointer: ContentPointer, identity: string, served: SiteProvenance['servedFrom']): SiteProvenance => ({
      ...provenance([{ step: 'contenthash', name: 'site.eth', pointer, provenance: helios, record: 'ipfs' }]),
      root: { identity },
      ...(served === undefined ? {} : { servedFrom: served })
    })
    const verified = { source: 'ipfs', record: 'ipfs' as const, checks: 'verified' as const, checkedBy: { id: 'ipfs', name: 'IPFS' } }

    it('records the CID the contenthash names when the walk marked the reader\'s answer verified', () => {
      expect(contentAddressOf(read(ipfsContent(CID), `cid:${CID}`, verified))).toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', record: 'ipfs', block: 7, answeredBy: { id: 'helios', provider: 'Helios', proven: true }, pointersVerified: true })
    })

    it('records a Swarm contenthash the same way', () => {
      const swarm = { ...verified, record: 'bzz' as const }
      const reference = `bah5acgza${'a'.repeat(52)}`
      expect(contentAddressOf(read(swarmContent(reference), `cid:${reference}`, swarm))).toMatchObject({ identity: `cid:${reference}`, type: 'bzz', via: 'content' })
    })

    it('refuses an answer the walk did not mark verified, and one that carries no walk at all', () => {
      expect(() => contentAddressOf(read(ipfsContent(CID), `cid:${CID}`, { ...verified, checks: 'unchecked' }))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(read(ipfsContent(CID), `cid:${CID}`, undefined))).toThrow(/naming content by its content id/)
    })

    it('refuses an identity that is not the CID the contenthash names, and a contenthash that names no CID', () => {
      expect(() => contentAddressOf(read(ipfsContent(CID), `cid:${OTHER}`, verified))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(read(dnslinkName('a.example'), `cid:${CID}`, verified))).toThrow(/naming content by its content id/)
    })
  })

  describe('a DNS name\'s value the browser read, which an installed reader loaded', () => {
    const verified = { source: 'ipfs', record: 'ipfs' as const, checks: 'verified' as const, checkedBy: { id: 'ipfs', name: 'IPFS' } }
    const OTHER = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    const first = { step: 'contenthash' as const, name: 'site.eth', pointer: dnslinkName('a.example', `/ipfs/${CID}`), provenance: { via: 'fixture' as const } }
    const hop = { step: 'dnslink' as const, domain: 'a.example', target: `/ipfs/${CID}` }
    const read = (identity: string, hops: SiteProvenance['pointers'], served: SiteProvenance['servedFrom'] = verified): SiteProvenance => ({ ...provenance(hops), root: { identity }, servedFrom: served })

    it('records the CID the value names, as a DNSLink that is not verified', () => {
      expect(contentAddressOf(read(`cid:${CID}`, [first, hop]))).toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'dnslink', pointersVerified: false })
    })

    it('records nothing for an identity the value does not name, for a hop no read of the browser\'s stands behind, or for an answer the walk did not mark verified', () => {
      expect(() => contentAddressOf(read(`cid:${OTHER}`, [first, hop]))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(read(`cid:${CID}`, [first]))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(read(`cid:${CID}`, [first, { ...hop, viaSource: 'p0123456789cd' }]))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(read(`cid:${CID}`, [first, hop], { ...verified, checks: 'unchecked' }))).toThrow(/naming content by its content id/)
    })
  })

  describe('a typed content id an installed reader read, whose first hop is the address itself', () => {
    const OTHER = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    const hop = (pointer: ContentPointer): SiteProvenance['pointers'] => [{ step: 'contenthash', name: CID, pointer, provenance: { via: 'address' } }]
    const typed = (pointers: SiteProvenance['pointers'], served: SiteProvenance['servedFrom'], identity = `cid:${CID}`): SiteProvenance => ({
      host: `${CID}.ipfs.orivon`, resolver: 'p00000000001', pointers, root: { identity }, ddoc: { status: 'unchecked', refusals: [] }, mountedAt: 1, ...(served === undefined ? {} : { servedFrom: served })
    })
    const verified = { source: 'p00000000001', record: 'ipfs' as const, checks: 'verified' as const, checkedBy: { id: 'ipfs', name: 'IPFS' } }

    it('records the content id the address names, as a verified hop of no name and no block', () => {
      expect(contentAddressOf(typed(hop(ipfsContent(CID)), verified))).toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', pointersVerified: true })
    })

    it('records a Swarm reference the same way', () => {
      const reference = `bah5acgza${'a'.repeat(52)}`
      expect(contentAddressOf(typed(hop(swarmContent(reference)), { ...verified, record: 'bzz' }, `cid:${reference}`))).toEqual({ identity: `cid:${reference}`, type: 'bzz', via: 'content', pointersVerified: true })
    })

    it('records nothing for a page the walk did not mark verified, or that carries no walk', () => {
      expect(() => contentAddressOf(typed(hop(ipfsContent(CID)), { ...verified, checks: 'unchecked' }))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(typed(hop(ipfsContent(CID)), undefined))).toThrow(/naming content by its content id/)
    })

    it('records nothing for a typed address with no hop, which is a page the walk checked against nothing', () => {
      expect(() => contentAddressOf(typed([], verified))).toThrow(/naming content by its content id/)
    })

    it('records nothing for a link, or for a hop of any other kind, whatever the walk says', () => {
      expect(() => contentAddressOf(typed(hop({ kind: 'link', url: `ipfs://${CID}` }), verified))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(typed(hop(arweaveContent('a'.repeat(43))), verified))).toThrow(/naming content by its content id/)
    })

    it('records nothing when the identity the reader reported is not the id the address names', () => {
      expect(() => contentAddressOf(typed(hop(ipfsContent(CID)), verified, `cid:${OTHER}`))).toThrow(/naming content by its content id/)
    })

    describe('whose reader followed the content to a version of its own, as a feed is', () => {
      const reference = `bah5acgza${'a'.repeat(52)}`
      const update = `bah5acgza${'b'.repeat(52)}`
      const swarm = { ...verified, record: 'bzz' as const }
      const feed = (version: string | undefined): SiteProvenance => ({ ...typed(hop(swarmContent(reference)), swarm, `cid:${reference}`), ...(version === undefined ? {} : { version }) })

      it('keeps the address as followed content, and as the same CID the address names, never as the content\'s own hash, with the version it was followed to', () => {
        expect(contentAddressOf(feed(update))).toEqual({ identity: `cid:${reference}`, type: 'bzz', via: 'content', pointersVerified: true, followed: true, version: update })
      })

      it('keeps the version of each update the feed stands at, so a later read of the same address says whether it moved', () => {
        const other = `bah5acgza${'c'.repeat(52)}`
        expect(contentAddressOf(feed(update))).not.toEqual(contentAddressOf(feed(other)))
        expect(contentAddressOf(feed(other))).toMatchObject({ identity: `cid:${reference}`, followed: true, version: other })
      })

      it('keeps an address whose version is its own content, or that names none, as the fixed content it was', () => {
        for (const version of [undefined, reference, `cid:${reference}`]) {
          const address = contentAddressOf(feed(version))
          expect(address, String(version)).toEqual({ identity: `cid:${reference}`, type: 'bzz', via: 'content', pointersVerified: true })
          expect(address, String(version)).not.toHaveProperty('followed')
          expect(address, String(version)).not.toHaveProperty('version')
        }
      })

      it('keeps a name that leads to one as followed content as well, and a followed pin is read back as it was written', () => {
        const named = { ...feed(update), host: 'site.eth', pointers: [{ step: 'contenthash' as const, name: 'site.eth', pointer: swarmContent(reference), provenance: { via: 'chain' as const, block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }, record: 'bzz' as const }] }
        const address = contentAddressOf(named)
        expect(address).toMatchObject({ via: 'content', pointersVerified: true, followed: true })
        const leaf = `sha256:${'ab'.repeat(32)}`
        const pin = fromBundleTree('https://site.eth', leaf, [{ path: MANIFEST_PATH, leaf }], '1.0.0', 1, address)
        expect(parsePinRecord(JSON.parse(JSON.stringify(pin)) as unknown)?.content).toEqual(address)
      })

      it('files a score of it under the version the mount read, never under the address, and a fixed address under its own id', () => {
        const content = 'bah5acgzak4cqwouzzalomy7vbw7stlnngd4gq4tuzag7giqm5ht67mffvv2q'
        const followed = feed(content)
        expect(scoredCidOf(followed, contentAddressOf(followed)!)).toBe(content)
        expect(scoredCidOf(followed, contentAddressOf(followed)!)).not.toBe(reference)
        for (const version of [undefined, reference, `cid:${reference}`]) expect(scoredCidOf(feed(version), contentAddressOf(feed(version))!), String(version)).toBe(reference)
      })

      it('files a score of it under nothing when the version names no content id', () => {
        const moved = feed('update-2')
        expect(contentAddressOf(moved)).toMatchObject({ followed: true })
        expect(scoredCidOf(moved, contentAddressOf(moved)!)).toBeUndefined()
      })

      it('still records nothing when the walk did not mark the page verified, whatever the version', () => {
        expect(() => contentAddressOf({ ...feed(update), servedFrom: { ...swarm, checks: 'unchecked' } })).toThrow(/naming content by its content id/)
        expect(() => contentAddressOf({ ...typed(hop(swarmContent(reference)), swarm, `cid:${CID}`), version: update })).toThrow(/naming content by its content id/)
      })
    })
  })

  describe('a name that leads to a key, whose latest value an installed reader read', () => {
    const OTHER = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
    const helios = { via: 'chain' as const, block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }
    const verified = { source: 'ipfs', record: 'ipfs' as const, checks: 'unchecked' as const, keyedBy: { id: 'ipfs', name: 'IPFS' } }
    const read = (identity: string, served: SiteProvenance['servedFrom'] | null = verified): SiteProvenance => ({
      ...provenance([{ step: 'contenthash', name: 'site.eth', pointer: ipnsKey(KEY), provenance: helios, record: 'ipfs' }]),
      root: { identity },
      ...(served === null ? {} : { servedFrom: served })
    })

    it('records the CID the reader reported for the key, via the key, with the chain not verified and the reader\'s row: the key\'s value is the reader\'s word', () => {
      expect(contentAddressOf(read(`cid:${CID}`))).toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'key', record: 'ipfs', block: 7, answeredBy: { id: 'helios', provider: 'Helios', proven: true }, reader: { row: 'ipfs' }, pointersVerified: false })
    })

    it('records nothing for an answer that names no reader of a key, whatever else it says, or one that carries no walk', () => {
      const { keyedBy: _named, ...unnamed } = verified
      expect(() => contentAddressOf(read(`cid:${CID}`, unnamed))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(read(`cid:${CID}`, { ...unnamed, checks: 'verified', checkedBy: { id: 'ipfs', name: 'IPFS' } }))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(read(`cid:${CID}`, null))).toThrow(/naming content by its content id/)
    })

    it('records nothing for an identity that is not a CID the pin can keep, or that a record of this type does not allow', () => {
      expect(() => contentAddressOf(read(`arw:${'a'.repeat(43)}`))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(read('cid:QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'))).toThrow(/naming content by its content id/)
      expect(() => contentAddressOf(read(`cid:${OTHER}x!`))).toThrow(/naming content by its content id/)
    })

    it('says the first hop names a key only when it does', () => {
      expect(namesKey(read(`cid:${CID}`))).toBe(true)
      expect(namesKey(provenance([{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: helios }]))).toBe(false)
      expect(namesKey(provenance([]))).toBe(false)
    })

    it('records nothing for the content of a key that no reader named: no hash of the browser\'s stands behind it', () => {
      const unnamed = provenance([{ step: 'contenthash', name: 'site.eth', pointer: ipnsKey(KEY), provenance: helios }])
      expect(() => contentAddressOf(unnamed)).toThrow(/naming content by its content id/)
    })
  })

  it('refuses a site with no contenthash hop', () => {
    expect(() => contentAddressOf(provenance([]))).toThrow(/contenthash/)
  })
})

describe('contentAddressOf, for a name a name resolver said', () => {
  const said = (proof: { readonly proven: boolean, readonly block?: number, readonly provedBy?: readonly string[] }, nameRow: string | null = 'rcarried'): SiteProvenance => ({
    ...viaReader([{ step: 'contenthash', name: 'site.fixturens', pointer: ipfsContent(CID), provenance: { via: 'integration', provider: 'Fixture names', ...proof } }]),
    ...(nameRow === null ? {} : { nameRow })
  })
  // The rows of main's list: a package the build carries and a resolver a person installed. The pin cannot tell them apart, and does not need to: it records the registry id.
  const rows = (handle: string): { readonly row: string } | undefined => handle === 'rcarried' ? { row: 'https://ens.example#ens' } : handle === 'rinstalled' ? { row: 'https://installed.example#names' } : undefined

  it('records the answer of any resolver as its own, with the registry id of its row, its word on its proof, the block it named and the nodes it read through', () => {
    expect(contentAddressOf(said({ proven: true, block: 18_000_000, provedBy: ['nabc', 'ndef'] }), rows))
      .toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', block: 18_000_000, pointersVerified: true, resolver: { row: 'https://ens.example#ens', provider: 'Fixture names', proven: true, provedBy: ['nabc', 'ndef'] } })
    expect(contentAddressOf(said({ proven: false }), rows))
      .toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', pointersVerified: false, resolver: { row: 'https://ens.example#ens', provider: 'Fixture names', proven: false } })
    expect(contentAddressOf(said({ proven: true, provedBy: [] }), rows)).toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', pointersVerified: true, resolver: { row: 'https://ens.example#ens', provider: 'Fixture names', proven: true } })
  })

  it('records an installed resolver\'s answer the same way, under its own row and never under another', () => {
    for (const proof of [{ proven: false }, { proven: true }, { proven: true, block: 18_000_000 }] as const) {
      expect(contentAddressOf(said(proof, 'rinstalled'), rows), JSON.stringify(proof)).toMatchObject({ identity: `cid:${CID}`, resolver: { row: 'https://installed.example#names', proven: proof.proven } })
    }
  })

  it('refuses a mount that names no row, and one whose handle no row of main\'s list stands for, since there would be nothing to hold the page to', () => {
    expect(() => contentAddressOf(said({ proven: true }, null), rows)).toThrow(/holds no row/)
    expect(() => contentAddressOf(said({ proven: true }, 'rgone'), rows)).toThrow(/holds no row/)
    expect(() => contentAddressOf(said({ proven: true }))).toThrow(/holds no row/)
  })

  it('records a hop after a resolver\'s as unverified whatever the resolver said, so the pin reads as the name did', () => {
    const hops = { ...said({ proven: true }), pointers: [{ step: 'contenthash' as const, name: 'site.fixturens', pointer: dnslinkName('a.example'), provenance: { via: 'integration' as const, provider: 'Fixture names', proven: true } }, { step: 'dnslink' as const, domain: 'a.example', target: `/ipfs/${CID}` }] }
    expect(contentAddressOf(hops, rows)).toMatchObject({ via: 'dnslink', pointersVerified: false, resolver: { proven: true } })
  })

  it('leaves a record that names a web server hosted, as for any name', () => {
    const url = { step: 'contenthash' as const, name: 'site.fixturens', pointer: { kind: 'url' as const, scheme: 'https' as const, url: 'https://site.example/' }, provenance: { via: 'integration' as const, provider: 'Fixture names', proven: false as const }, record: 'https' as const }
    expect(contentAddressOf({ host: 'site.fixturens', resolver: 'integration', pointers: [url], ddoc: { status: 'unchecked', refusals: [] }, mountedAt: 1 })).toBeUndefined()
  })
})

describe('what contentAddressOf writes is what a pin keeps and reads back', () => {
  const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
  const helios = { via: 'chain' as const, block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }
  const leaf = `sha256:${'ab'.repeat(32)}`
  const kept = (address: ReturnType<typeof contentAddressOf>): unknown => {
    const pin = fromBundleTree('https://site.eth', leaf, [{ path: MANIFEST_PATH, leaf }], '1.0.0', 1, address)
    return parsePinRecord(JSON.parse(JSON.stringify(pin)) as unknown)?.content
  }

  it.each([
    ['an IPFS CID', viaReader([{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: helios, record: 'ipfs' }])],
    ['a Swarm reference', viaReader([{ step: 'contenthash', name: 'site.eth', pointer: swarmContent(SWARM_CID), provenance: helios, record: 'bzz' }])],
    ['a DNSLink', viaReader([{ step: 'contenthash', name: 'site.eth', pointer: dnslinkName('a.example'), provenance: { via: 'fixture' } }, { step: 'dnslink', domain: 'a.example', target: `/ipfs/${CID}` }])],
    ['a key a reader read', { ...provenance([{ step: 'contenthash', name: 'site.eth', pointer: ipnsKey(KEY), provenance: helios, record: 'ipfs' }]), root: { identity: `cid:${CID}` }, servedFrom: { source: 'ipfs', record: 'ipfs' as const, checks: 'unchecked' as const, keyedBy: { id: 'ipfs', name: 'IPFS' } } }]
  ])('%s', (_name, mounted) => {
    const address = contentAddressOf(mounted)
    expect(address).toBeDefined()
    expect(kept(address)).toEqual(address)
  })
})
