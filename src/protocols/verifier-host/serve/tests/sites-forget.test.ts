import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

function world () {
  const mounted: string[] = []
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async (names) => { mounted.push(String((names as { name?: unknown }).name ?? '')); return site } }
  const sites = sitesOf(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]))
  return { sites, mounted }
}

describe('Sites: forgetting a name', () => {
  it('drops the name in every partition and keeps the others, so only its next request proves it again', async () => {
    const { sites, mounted } = world()
    await sites.get('a.eth', 'https://one.example')
    await sites.get('a.eth', 'https://two.example')
    await sites.get('b.eth', 'https://one.example')
    expect(mounted).toHaveLength(3)
    expect(sites.forgetHost('a.eth')).toBe(2)
    await sites.get('b.eth', 'https://one.example')
    expect(mounted, 'b.eth is still kept').toHaveLength(3)
    await sites.get('a.eth', 'https://one.example')
    await sites.get('a.eth', 'https://two.example')
    expect(mounted, 'a.eth proved again in each partition').toHaveLength(5)
  })

  it('has nothing to drop for a name that was not mounted, and does not match a name that only contains it', async () => {
    const { sites, mounted } = world()
    await sites.get('sub.a.eth', 'https://one.example')
    expect(sites.forgetHost('a.eth')).toBe(0)
    expect(sites.forgetHost('nothing.eth')).toBe(0)
    await sites.get('sub.a.eth', 'https://one.example')
    expect(mounted).toHaveLength(1)
  })
})

describe('Sites: forgetting what an integration read for the Web3 row', () => {
  const READER = 'p0123456789ab'
  const OTHER = 'pbbbbbbbbbbbb'
  const readThrough = (id: string): MountedSite => ({ ...site, servedFrom: { via: { id, name: 'Reader' } } })

  function names (through: Record<string, string | undefined>) {
    const mounted: string[] = []
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async (name) => { mounted.push(name); return [record] } }
    const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
    const reading: DataGatherer = { id: 'stub', supports: () => true, mount: async (name) => { const id = through[name]; return id === undefined ? site : readThrough(id) } }
    const sites = sitesOf(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(Object.keys(through).length === 0 ? gatherer : reading)] })]))
    return { sites, mounted }
  }

  it('drops the mounts read through the rows named, in every partition, whatever the name, and keeps every other', async () => {
    const { sites, mounted } = names({ 'a.eth': READER, 'b.eth': OTHER, 'c.eth': undefined })
    for (const name of ['a.eth', 'b.eth', 'c.eth']) await sites.get(name, 'https://one.example')
    await sites.get('a.eth', 'https://two.example')
    expect(mounted).toHaveLength(4)
    expect(sites.forgetServedVia(new Set([READER]))).toBe(2)
    for (const name of ['a.eth', 'b.eth', 'c.eth']) await sites.get(name, 'https://one.example')
    await sites.get('a.eth', 'https://two.example')
    expect(mounted, 'only the mounts read through the reader are proved again').toHaveLength(6)
  })

  it('has nothing to drop when no mount was read through an integration of the set, or the set is empty', async () => {
    const { sites } = names({ 'a.eth': READER })
    await sites.get('a.eth', 'https://one.example')
    expect(sites.forgetServedVia(new Set([OTHER]))).toBe(0)
    expect(sites.forgetServedVia(new Set())).toBe(0)
  })
})
