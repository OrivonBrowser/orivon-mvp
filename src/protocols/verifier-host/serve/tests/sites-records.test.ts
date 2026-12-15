// A load of records the caller fixed (a page's fetch of a record by its address): no name is resolved, the sources are asked for the party the
// caller names, only a row whose content was checked serves, and the mount is kept in the partition that asked, apart from any name's.

import { describe, expect, it } from 'vitest'
import { defineProtocol } from '../../../protocol.js'
import { ProtocolRegistry } from '../../../registry.js'
import type { DataGatherer, GatheredFile, MountHints, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { setMode } from '../../../resolution/load-order.js'
import type { NameRecord } from '../../../resolution/records.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import type { Sites } from '../sites.js'
import { RoutedSites } from '../routed-sites.js'
import type { FixedLoad } from '../sites.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const PAGE = 'code:https://app.example'
const OTHER = 'code:https://other.example'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'address' } }
const load: FixedLoad = { names: { name: CID, resolver: 'address', records: [record] }, party: 'fetch for app.example', readerCounts: async () => true }
const LABEL = `record:ipfs:cid:${CID}`

interface Mount { readonly name: string, readonly partition: string | undefined, readonly hints: MountHints | undefined }

function rig (root: MountedSite['root'] | null = { identity: `cid:${CID}` }) {
  const mounts: Mount[] = []
  const resolved: string[] = []
  const gatherer: DataGatherer = {
    id: 'ipfs-gateways',
    supports: () => true,
    mount: async (name, _records, _signal, partition, hints) => {
      mounts.push({ name, partition, hints })
      const site: MountedSite = {
        gatherer: 'ipfs-gateways',
        root: root ?? undefined,
        pointers: [],
        ddoc: () => ({ status: 'met', refusals: [] }),
        open: async (path): Promise<GatheredFile> => ({ servedPath: path, size: 1, body: (async function * () { yield new Uint8Array([1]) })() })
      }
      return site
    }
  }
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async (name) => { resolved.push(name); return [record] } }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer, GATEWAYS_ROW_ID)] })])
  return { mounts, resolved, registry }
}

const ORDER = setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'on')
function sites (registry: ProtocolRegistry): Sites {
  const made = sitesOf(registry)
  made.setOrder(ORDER)
  return made
}

describe('Sites, for records the caller fixed', () => {
  it('resolves no name, and asks the source for the party the caller names, in the partition that asked', async () => {
    const { mounts, resolved, registry } = rig()
    const loaded = await sites(registry).getRecords(LABEL, load, PAGE)
    expect(loaded.site.servedFrom).toMatchObject({ source: GATEWAYS_ROW_ID, checks: 'verified' })
    expect(resolved).toEqual([])
    expect(mounts).toEqual([{ name: CID, partition: PAGE, hints: expect.objectContaining({ party: 'fetch for app.example' }) }])
  })

  it('serves nothing from a source that vouched for no identity, where a load of a name serves it unchecked', async () => {
    const { registry } = rig(null)
    await expect(sites(registry).getRecords(LABEL, load, PAGE)).rejects.toMatchObject({ failure: 'unavailable' })
    expect((await sites(registry).get('a.eth', PAGE)).site.servedFrom?.checks).toBe('unchecked')
  })

  it('keeps the mount in the partition that asked: the same page reads it once, another page mounts it again, and a name is never served it', async () => {
    const { mounts, registry } = rig()
    const held = sites(registry)
    await held.getRecords(LABEL, load, PAGE)
    await held.getRecords(LABEL, load, PAGE)
    expect(mounts.map((mount) => mount.partition)).toEqual([PAGE])
    await held.getRecords(LABEL, load, OTHER)
    expect(mounts.map((mount) => mount.partition)).toEqual([PAGE, OTHER])
    await held.get('a.eth', PAGE)
    expect(mounts.map((mount) => mount.name)).toEqual([CID, CID, 'a.eth'])
  })

  it('is routed to the tunnel\'s own sites when the caller is in a tunnel\'s profile, and never to the direct ones', async () => {
    const direct = rig()
    const tunnel = rig()
    const routed = new RoutedSites(sites(direct.registry), () => sites(tunnel.registry))
    await routed.getRecords(LABEL, load, PAGE, 'nym')
    expect([direct.mounts.length, tunnel.mounts.length]).toEqual([0, 1])
    await routed.getRecords(LABEL, load, PAGE)
    expect([direct.mounts.length, tunnel.mounts.length]).toEqual([1, 1])
  })
})
