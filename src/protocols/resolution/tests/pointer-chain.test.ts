import { describe, expect, it } from 'vitest'
import { pointerChainVerdict } from '../pointer-chain.js'
import type { PointerStep } from '../records.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const KEY = 'k51qzi5uqu5dj8'

const onChainIpfs: PointerStep = { step: 'contenthash', name: 'vitalik.eth', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'chain', block: 20_000_000, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }
const onChainIpns: PointerStep = { step: 'contenthash', name: 'app.ens.eth', pointer: { kind: 'ipns-key', key: KEY }, provenance: { via: 'chain', block: 20_000_000, offchain: true, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }
const ipnsRecord: PointerStep = { step: 'ipns-record', key: KEY, sequence: 7n, target: `/ipfs/${CID}` }
const onChainDnslink: PointerStep = { step: 'contenthash', name: 'uniswap.eth', pointer: { kind: 'dnslink', domain: 'app.uniswap.org' }, provenance: { via: 'chain', block: 20_000_000, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }
const dnslink: PointerStep = { step: 'dnslink', domain: 'app.uniswap.org', target: `/ipfs/${CID}` }

describe('pointerChainVerdict', () => {
  it('verified for a contenthash proven on chain pointing straight at a CID', () => {
    expect(pointerChainVerdict([onChainIpfs])).toEqual({ verified: true })
  })

  it('verified through a signed IPNS record, offchain resolver or not', () => {
    expect(pointerChainVerdict([onChainIpns, ipnsRecord])).toEqual({ verified: true })
  })

  it('verified for a test fixture name', () => {
    expect(pointerChainVerdict([{ ...onChainIpfs, provenance: { via: 'fixture' } }])).toEqual({ verified: true })
  })

  it('verified through a signed Swarm feed update', () => {
    const swarm: PointerStep = { step: 'contenthash', name: 'swarm.eth', pointer: { kind: 'swarm', cid: CID }, provenance: { via: 'chain', block: 20_000_000, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }
    const feed: PointerStep = { step: 'swarm-feed', owner: 'ab'.repeat(20), topic: 'cd'.repeat(32), index: 91n, target: CID }
    expect(pointerChainVerdict([swarm, feed])).toEqual({ verified: true })
  })

  it('not verified through a DNSLink, naming that hop, even behind a proven contenthash', () => {
    expect(pointerChainVerdict([onChainDnslink, dnslink])).toEqual({ verified: false, unverified: dnslink })
  })

  it('not verified through an IPNS record a source says it followed: the source\'s word is not a signature', () => {
    const followed: PointerStep = { ...ipnsRecord, viaSource: 'Example source' }
    expect(pointerChainVerdict([onChainIpns, followed])).toEqual({ verified: false, unverified: followed })
  })

  it('not verified through a DNSLink a source says it followed, as for any DNSLink', () => {
    const followed: PointerStep = { ...dnslink, viaSource: 'Example source' }
    expect(pointerChainVerdict([onChainDnslink, followed])).toEqual({ verified: false, unverified: followed })
  })

  it('not verified when the contenthash itself came from DNS', () => {
    const fromDns: PointerStep = { ...onChainIpfs, provenance: { via: 'dns', domain: 'example.com' } }
    expect(pointerChainVerdict([fromDns])).toEqual({ verified: false, unverified: fromDns })
  })

  it('not verified when a node that cannot prove its answers said where the name points', () => {
    const unproven: PointerStep = { ...onChainIpfs, provenance: { via: 'chain', block: 20_000_000, offchain: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } } }
    expect(pointerChainVerdict([unproven])).toEqual({ verified: false, unverified: unproven })
  })

  it('names the first unverified hop of several', () => {
    const dnsIpns: PointerStep = { step: 'dnslink', domain: 'a.example', target: `/ipns/${KEY}` }
    expect(pointerChainVerdict([onChainDnslink, dnsIpns, ipnsRecord])).toEqual({ verified: false, unverified: dnsIpns })
  })

  it('an empty chain proves nothing', () => {
    expect(pointerChainVerdict([])).toEqual({ verified: false, unverified: undefined })
  })
})

describe('pointerChainVerdict, for a name an installed resolver said', () => {
  const said: PointerStep = { ...onChainIpfs, provenance: { via: 'integration', provider: 'Fixture names', proven: false } }

  it('is not verified when the resolver did not say it proved the name', () => {
    expect(pointerChainVerdict([said])).toEqual({ verified: false, unverified: said })
  })

  it('is verified when the resolver says it proved the name, whatever it is called and at whatever block it says', () => {
    for (const provider of ['Fixture names', 'Helios']) {
      expect(pointerChainVerdict([{ ...said, provenance: { via: 'integration', provider, proven: true } }]), provider).toEqual({ verified: true })
    }
    expect(pointerChainVerdict([{ ...said, provenance: { via: 'integration', provider: 'Fixture names', proven: true, block: 18_000_000 } }])).toEqual({ verified: true })
  })
})
