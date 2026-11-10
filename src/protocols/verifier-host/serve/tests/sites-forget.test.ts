import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import { Sites } from '../sites.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { kind: 'ipfs', cid: CID }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

function world () {
  const mounted: string[] = []
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async (names) => { mounted.push(String((names as { name?: unknown }).name ?? '')); return site } }
  const sites = new Sites(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [{ row: 'ipfs-node', gatherer }] })]))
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
