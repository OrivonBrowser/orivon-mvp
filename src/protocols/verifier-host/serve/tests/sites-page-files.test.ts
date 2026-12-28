import { afterEach, describe, expect, it, vi } from 'vitest'
import { FILES_COUNTED_FOR_MS } from '../../../resolution/progress.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import type { Sites } from '../sites.js'
import { MAX_DOCUMENT_LOADS } from '../page-load-steps.js'
import { RoutedSites } from '../routed-sites.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const P = 'https://a.eth'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

/** A table whose page loads are posted to nobody, or to nobody at all when `tells` is false. */
function table (tells = true): { sites: Sites, clock: { now: number } } {
  const clock = { now: 0 }
  const resolver: NameResolver = { id: 'stub', title: 'ENS', namespaces: ['.eth'], resolve: async () => [record] }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
  const sites = sitesOf(registry, () => clock.now, undefined, undefined, undefined, undefined, undefined, undefined, tells ? () => {} : undefined)
  return { sites, clock }
}

describe('Sites: the load a page\'s own files are counted on', () => {
  afterEach(() => { vi.useRealTimers() })

  it('is the load the latest document of the host was served under, from the moment the document is answered', async () => {
    const { sites } = table()
    expect(sites.documentLoad('a.eth', P)).toBeUndefined()
    const document = await sites.get('a.eth', P, false, true)
    expect(document.progress).toBeDefined()
    expect(sites.documentLoad('a.eth', P)).toBe(document.progress)
  })

  it('is still the document\'s load while it streams: the load is open and counts a file asked then', async () => {
    const { sites } = table()
    const document = await sites.get('a.eth', P, false, true)
    const load = sites.documentLoad('a.eth', P)
    expect(load?.snapshot().ended).toBeUndefined()
    load?.file('/preloaded.js').done()
    expect(document.progress?.snapshot().files).toMatchObject({ asked: 1, served: 1 })
  })

  it('is the page-only load a document served from a kept mount was given, not the load that made the mount', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { sites, clock } = table()
    const read = await sites.latest('a.eth', P)
    vi.setSystemTime(1_000_000 + 90_000)
    clock.now = 90_000
    const document = await sites.get('a.eth', P, false, true)
    expect(document.progress).not.toBe(read.progress)
    expect(sites.documentLoad('a.eth', P)).toBe(document.progress)
  })

  it('is none for another partition or another host, which the latest document of this one does not answer for', async () => {
    const { sites } = table()
    await sites.get('a.eth', P, false, true)
    expect(sites.documentLoad('a.eth', 'https://other.example')).toBeUndefined()
    expect(sites.documentLoad('b.eth', P)).toBeUndefined()
  })

  it('is none for a file the shell read or a subresource fetched without a document, which opens no load', async () => {
    const { sites } = table()
    await sites.get('a.eth', P)
    await sites.latest('a.eth', P)
    expect(sites.documentLoad('a.eth', P)).toBeUndefined()
  })

  it('is replaced by a newer document of the same host and partition', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { sites, clock } = table()
    const first = await sites.get('a.eth', P, false, true)
    first.progress?.end('loaded')
    vi.setSystemTime(1_000_000 + 10_000)
    clock.now = 10_000
    const second = await sites.get('a.eth', P, false, true)
    expect(second.progress).not.toBe(first.progress)
    expect(sites.documentLoad('a.eth', P)).toBe(second.progress)
  })

  it('is dropped once the files have been counted for a minute after its load ended, and kept until then', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { sites } = table()
    const document = await sites.get('a.eth', P, false, true)
    document.progress?.end('loaded')
    vi.setSystemTime(1_000_000 + FILES_COUNTED_FOR_MS - 1)
    expect(sites.documentLoad('a.eth', P)).toBe(document.progress)
    vi.setSystemTime(1_000_000 + FILES_COUNTED_FOR_MS)
    expect(sites.documentLoad('a.eth', P)).toBeUndefined()
  })

  it('is dropped for a load that failed', async () => {
    const { sites } = table()
    const document = await sites.get('a.eth', P, false, true)
    document.progress?.end('failed')
    expect(sites.documentLoad('a.eth', P)).toBeUndefined()
  })

  it('remembers at most 64 documents, the oldest dropped first', async () => {
    const { sites } = table()
    const loads = []
    for (let index = 0; index <= MAX_DOCUMENT_LOADS; index++) loads.push((await sites.get(`site${String(index)}.eth`, `https://site${String(index)}.eth`, false, true)).progress)
    expect(sites.documentLoad('site0.eth', 'https://site0.eth')).toBeUndefined()
    expect(sites.documentLoad('site1.eth', 'https://site1.eth')).toBe(loads[1])
    expect(sites.documentLoad(`site${String(MAX_DOCUMENT_LOADS)}.eth`, `https://site${String(MAX_DOCUMENT_LOADS)}.eth`)).toBe(loads[MAX_DOCUMENT_LOADS])
  })

  it('is none in a table that tells main nothing: it records no load', async () => {
    const { sites } = table(false)
    await sites.get('a.eth', P, false, true)
    expect(sites.documentLoad('a.eth', P)).toBeUndefined()
  })

  it('is asked of the table of the route the request travels', async () => {
    const direct = table().sites
    const tunnelled = table().sites
    const routed = new RoutedSites(direct, () => tunnelled)
    const document = await routed.get('a.eth', P, 'direct', false, true)
    expect(routed.documentLoad('a.eth', P, 'direct')).toBe(document.progress)
    expect(routed.documentLoad('a.eth', P, 'nym')).toBeUndefined()
    expect(routed.documentLoad('a.eth', P)).toBe(document.progress)
  })
})
