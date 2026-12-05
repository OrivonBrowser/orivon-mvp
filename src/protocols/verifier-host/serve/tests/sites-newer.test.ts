import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { Sites } from '../sites.js'

const P = 'https://top.example'
/** A CID an IPFS source may report: the walk refuses a report of any other shape. */
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'fixture' } }
const rowOf = (gatherer: DataGatherer, row = 'ipfs-node'): { row: string, gatherer: DataGatherer } => ({ row, gatherer })
const site: MountedSite = { gatherer: 'stub', root: { kind: 'ipfs', cid: CID }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

describe('Sites: a site that holds a newer version', () => {
  it('mounts again for a page load the person starts once the site holds a newer version, and keeps serving the one it has to every other request', async () => {
    let newer = false
    const mounted: MountedSite[] = []
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
    const gatherer: DataGatherer = {
      id: 'stub',
      supports: () => true,
      mount: async () => {
        const made: MountedSite = { ...site, hasNewer: () => newer }
        mounted.push(made)
        return made
      }
    }
    const sites = new Sites(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]))
    const first = (await sites.get('a.eth', P)).site
    newer = true
    expect((await sites.get('a.eth', P)).site).toBe(first)
    expect((await sites.get('a.eth', P, true)).site).toBe(first)
    expect((await sites.get('a.eth', P, false, false)).site).toBe(first)
    expect(mounted).toHaveLength(1)
    newer = false
    expect((await sites.get('a.eth', P, true, true)).site).toBe(first)
    newer = true
    const second = (await sites.get('a.eth', P, true, true)).site
    expect(second).not.toBe(first)
    expect(mounted).toHaveLength(2)
    newer = false
    expect((await sites.get('a.eth', P, true, true)).site).toBe(second)
    expect(mounted).toHaveLength(2)
  })
})
