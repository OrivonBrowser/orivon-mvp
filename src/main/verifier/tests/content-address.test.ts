import { describe, expect, it } from 'vitest'
import type { ContentPointer } from '../../../protocols/resolution/records.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { contentAddressOf } from '../content-address.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'

function provenance (pointers: SiteProvenance['pointers']): SiteProvenance {
  return { host: 'site.eth', resolver: 'ens', root: { kind: 'ipfs', cid: CID }, pointers, ddoc: { status: 'met', refusals: [] }, mountedAt: 1 }
}

describe('contentAddressOf', () => {
  it('records the root, what the contenthash named, and the block it was proven at', () => {
    expect(contentAddressOf(provenance([{ step: 'contenthash', name: 'site.eth', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }])))
      .toEqual({ cid: CID, via: 'ipfs', block: 7, pointersVerified: true })
  })

  it('records a node that cannot prove its answers, and leaves Helios unrecorded', () => {
    const answered = (answeredBy: { id: string, provider: string, proven: boolean }): SiteProvenance => provenance([{ step: 'contenthash', name: 'site.eth', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'chain', block: 7, offchain: false, answeredBy } }])
    expect(contentAddressOf(answered({ id: 'drpc', provider: 'dRPC', proven: false })))
      .toEqual({ cid: CID, via: 'ipfs', block: 7, pointersVerified: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } })
    expect(contentAddressOf(answered({ id: 'helios', provider: 'Helios', proven: true }))).not.toHaveProperty('answeredBy')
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
    expect(() => contentAddressOf({ ...provenance([http]), root: { kind: 'ipfs', cid: CID } })).toThrow(/plain HTTP/)
  })

  it('records a DNSLink hop as unverified, and a fixture name with no block', () => {
    expect(contentAddressOf(provenance([
      { step: 'contenthash', name: 'site.eth', pointer: { kind: 'dnslink', domain: 'a.example' }, provenance: { via: 'fixture' } },
      { step: 'dnslink', domain: 'a.example', target: `/ipfs/${CID}` }
    ]))).toEqual({ cid: CID, via: 'dnslink', pointersVerified: false })
  })

  it('records a Swarm site, a signed feed hop counting as verified', () => {
    const swarm = { ...provenance([
      { step: 'contenthash', name: 'site.eth', pointer: { kind: 'swarm', cid: CID }, provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } },
      { step: 'swarm-feed', owner: 'ab'.repeat(20), topic: 'cd'.repeat(32), index: 3n, target: CID }
    ]), root: { kind: 'swarm' as const, cid: CID } }
    expect(contentAddressOf(swarm)).toEqual({ cid: CID, via: 'swarm', block: 7, pointersVerified: true })
  })

  it('records the text record a site was mounted from, and nothing for the owner\'s contenthash', () => {
    const helios = { via: 'chain' as const, block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }
    const fromRecord = (record: 'ipfs' | 'bzz' | 'contenthash', pointer: ContentPointer, kind: 'ipfs' | 'swarm'): SiteProvenance =>
      ({ ...provenance([{ step: 'contenthash', name: 'site.eth', pointer, provenance: helios, ...(record === 'contenthash' ? {} : { record }) }]), root: { kind, cid: CID } })
    expect(contentAddressOf(fromRecord('ipfs', { kind: 'ipfs', cid: CID }, 'ipfs'))).toEqual({ cid: CID, via: 'ipfs', record: 'ipfs', block: 7, pointersVerified: true })
    expect(contentAddressOf(fromRecord('bzz', { kind: 'swarm', cid: CID }, 'swarm'))).toEqual({ cid: CID, via: 'swarm', record: 'bzz', block: 7, pointersVerified: true })
    expect(contentAddressOf(fromRecord('contenthash', { kind: 'ipfs', cid: CID }, 'ipfs'))).not.toHaveProperty('record')
  })

  it.each([
    ['an Arweave record', { kind: 'arweave' as const, id: 'a'.repeat(43) }],
    ['a torrent', { kind: 'magnet' as const, infohash: 'a'.repeat(40), version: 1 as const }]
  ])('refuses a site mounted from %s', (_what, pointer) => {
    expect(() => contentAddressOf(provenance([{ step: 'contenthash', name: 'site.eth', pointer, provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }]))).toThrow(/IPFS or Swarm/)
  })

  it('refuses a site with no root, and a site whose root is a DDOC bundle', () => {
    const hop = [{ step: 'contenthash' as const, name: 'site.eth', pointer: { kind: 'ipfs' as const, cid: CID }, provenance: { via: 'fixture' as const } }]
    const { root: _root, ...rootless } = provenance(hop)
    expect(() => contentAddressOf(rootless)).toThrow(/IPFS or Swarm/)
    expect(() => contentAddressOf({ ...provenance(hop), root: { kind: 'ddoc', bundleHash: `sha256:${'ab'.repeat(32)}` } })).toThrow(/IPFS or Swarm/)
  })

  it('refuses a site whose source reported only an identity', () => {
    const hop = [{ step: 'contenthash' as const, name: 'site.eth', pointer: { kind: 'ipfs' as const, cid: CID }, provenance: { via: 'fixture' as const } }]
    expect(() => contentAddressOf({ ...provenance(hop), root: { identity: `btih:${'0a'.repeat(20)}` } })).toThrow(/IPFS or Swarm/)
  })

  it('refuses a site with no contenthash hop', () => {
    expect(() => contentAddressOf(provenance([]))).toThrow(/contenthash/)
  })
})

describe('contentAddressOf, for a name an installed resolver said', () => {
  const said = (proof: { readonly proven: boolean, readonly block?: number, readonly provedBy?: readonly string[] }, nameRow: string | null = 'rcarried'): SiteProvenance => ({
    ...provenance([{ step: 'contenthash', name: 'site.fixturens', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'integration', provider: 'Fixture names', ...proof } }]),
    ...(nameRow === null ? {} : { nameRow })
  })
  const carriedRows = (row: string): boolean => row === 'rcarried'

  it('refuses to keep it, whatever the resolver said of its proof, unless the build carries the package of the row that said it', () => {
    for (const proof of [{ proven: false }, { proven: true }, { proven: true, block: 18_000_000 }] as const) {
      expect(() => contentAddressOf(said(proof)), JSON.stringify(proof)).toThrow(/installed name resolver/)
      expect(() => contentAddressOf(said(proof, 'rinstalled'), carriedRows), JSON.stringify(proof)).toThrow(/installed name resolver/)
      expect(() => contentAddressOf(said(proof), () => false), JSON.stringify(proof)).toThrow(/installed name resolver/)
    }
  })

  it('refuses a mount that names no row, even when the build carries every row it could name', () => {
    expect(() => contentAddressOf(said({ proven: true }, null), () => true)).toThrow(/installed name resolver/)
  })

  it('records the answer of a resolver the build carries as its own: its word on its proof, the block it named, and the nodes it read through', () => {
    expect(contentAddressOf(said({ proven: true, block: 18_000_000, provedBy: ['nabc', 'ndef'] }), carriedRows))
      .toEqual({ cid: CID, via: 'ipfs', block: 18_000_000, pointersVerified: true, resolver: { provider: 'Fixture names', proven: true, provedBy: ['nabc', 'ndef'] } })
    expect(contentAddressOf(said({ proven: false }), carriedRows))
      .toEqual({ cid: CID, via: 'ipfs', pointersVerified: false, resolver: { provider: 'Fixture names', proven: false } })
    expect(contentAddressOf(said({ proven: true, provedBy: [] }), carriedRows)).toEqual({ cid: CID, via: 'ipfs', pointersVerified: true, resolver: { provider: 'Fixture names', proven: true } })
  })

  it('records a hop after a resolver\'s as unverified whatever the resolver said, so the pin reads as the name did', () => {
    const hops = { ...said({ proven: true }), pointers: [{ step: 'contenthash' as const, name: 'site.fixturens', pointer: { kind: 'dnslink' as const, domain: 'a.example' }, provenance: { via: 'integration' as const, provider: 'Fixture names', proven: true } }, { step: 'dnslink' as const, domain: 'a.example', target: `/ipfs/${CID}` }] }
    expect(contentAddressOf(hops, carriedRows)).toMatchObject({ via: 'dnslink', pointersVerified: false, resolver: { proven: true } })
  })

  it('leaves a record that names a web server hosted, as for any name', () => {
    const url = { step: 'contenthash' as const, name: 'site.fixturens', pointer: { kind: 'url' as const, scheme: 'https' as const, url: 'https://site.example/' }, provenance: { via: 'integration' as const, provider: 'Fixture names', proven: false as const }, record: 'https' as const }
    expect(contentAddressOf({ host: 'site.fixturens', resolver: 'integration', pointers: [url], ddoc: { status: 'unchecked', refusals: [] }, mountedAt: 1 })).toBeUndefined()
  })
})
