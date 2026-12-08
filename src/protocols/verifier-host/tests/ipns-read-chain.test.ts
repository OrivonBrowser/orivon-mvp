// A read of an IPNS name takes only a record whose every hop the browser proved and whose value is a path of content: a value that points through DNS or another key is refused, and no
// record of it is ever handed to the keeper.

import { describe, expect, it, vi } from 'vitest'
import type { MountedSite } from '../../resolution/providers.js'
import type { PointerStep } from '../../resolution/records.js'
import type { SiteRecord } from '../serve/sites.js'
import type { CodeReply, TunnelRoute } from '../protocol.js'
import { ipnsGet, ipnsResolve } from '../ipns-reads.js'
import type { NameSites } from '../ipns-reads.js'

const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
const OTHER_KEY = 'k51qzi5uqu5dgj0mkxlzwkn9ui8wbtv3jhbxmcwx3z4etzr4mljzk9nrdpa0m4'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const PARTITION = 'code:app.example'

const address: PointerStep = { step: 'contenthash', name: `${KEY}.ipns.orivon`, pointer: { kind: 'ipns-key', key: KEY }, provenance: { via: 'address' } }
const hop = (key: string, target: string, extra: Partial<Extract<PointerStep, { step: 'ipns-record' }>> = {}): PointerStep => ({ step: 'ipns-record', key, sequence: 7n, target, ...extra })

function sitesFor (pointers: readonly PointerStep[]): { readonly sites: NameSites, readonly keep: ReturnType<typeof vi.fn<(partition: string, route: TunnelRoute | undefined, name: string, sequence: bigint) => void>> } {
  const site = { gatherer: 'stub', root: { kind: 'ipfs', cid: CID }, pointers, servedFrom: { checks: 'verified' }, open: async () => { throw new Error('no file is read') }, ddoc: () => ({ status: 'met', refusals: [] }) } as unknown as MountedSite
  const keep = vi.fn<(partition: string, route: TunnelRoute | undefined, name: string, sequence: bigint) => void>()
  return { sites: { proveNow: async () => ({ site } as unknown as SiteRecord), keep }, keep }
}

const resolve = async (sites: NameSites): Promise<CodeReply<{ readonly cid: string }>> => await ipnsResolve({ kind: 'ipns-resolve', name: KEY, partition: PARTITION }, sites) as CodeReply<{ readonly cid: string }>

describe('a read of an IPNS name whose record points at something other than content', () => {
  it('takes a record that names content, and tells the keeper', async () => {
    const { sites, keep } = sitesFor([address, hop(KEY, `/ipfs/${CID}`)])
    expect(await resolve(sites)).toMatchObject({ ok: true, cid: CID, sequence: 7 })
    expect(keep).toHaveBeenCalledWith(PARTITION, undefined, KEY, 7n)
  })

  it('refuses a record whose value is a DNS name that DNS then answered, and keeps nothing', async () => {
    const { sites, keep } = sitesFor([address, hop(KEY, '/ipns/example.com'), { step: 'dnslink', domain: 'example.com', target: `/ipfs/${CID}` }])
    expect(await resolve(sites)).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(await ipnsGet({ kind: 'ipns-get', name: KEY, partition: PARTITION, maxBytes: 100 }, sites)).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(keep).not.toHaveBeenCalled()
  })

  it('refuses a record whose value is another key, whose own record was checked', async () => {
    const { sites, keep } = sitesFor([address, hop(KEY, `/ipns/${OTHER_KEY}`), hop(OTHER_KEY, `/ipfs/${CID}`)])
    expect(await resolve(sites)).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(keep).not.toHaveBeenCalled()
  })

  it('refuses a chain with a hop that no one proved, even when the record of the key names content', async () => {
    const { sites, keep } = sitesFor([{ ...address, provenance: { via: 'chain', answeredBy: { proven: false } } } as unknown as PointerStep, hop(KEY, `/ipfs/${CID}`)])
    expect(await resolve(sites)).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(keep).not.toHaveBeenCalled()
  })

  it('still refuses, as before, a record that a source vouched for without the browser checking it', async () => {
    const { sites, keep } = sitesFor([address, hop(KEY, `/ipfs/${CID}`, { viaSource: 'a page' })])
    expect(await resolve(sites)).toMatchObject({ ok: false, failure: 'unverifiable' })
    expect(keep).not.toHaveBeenCalled()
  })
})
