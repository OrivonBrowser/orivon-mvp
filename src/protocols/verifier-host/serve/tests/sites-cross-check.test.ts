import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, GatheredFile, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { setMode } from '../../../resolution/load-order.js'
import type { LoadRow } from '../../../resolution/load-order.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import type { LoadChoice } from '../../protocol.js'
import { SITE_TTL_MS } from '../sites.js'
import type { Sites } from '../sites.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { SWARM_ROW, WITH_SWARM, rowOf, sitesOf, swarmRowOf } from './ipfs-row.test-helpers.js'
import { ipfsContent, swarmContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const P = 'https://top.example'
const ON: LoadChoice = { crossCheck: true }
const ipfsRecord: NameRecord = { type: 'contenthash', pointer: ipfsContent('bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'), provenance: { via: 'fixture' } }
const swarmRecord: NameRecord = { type: 'bzz', key: 'content.bzz', pointer: swarmContent('bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'), provenance: { via: 'fixture' } }
const httpsRecord: NameRecord = { type: 'https', key: 'content.https', pointer: { kind: 'url', scheme: 'https', url: 'https://site.example/' }, provenance: { via: 'fixture' } }
const sitesWithSwarm = (registry: ProtocolRegistry, now?: () => number): Sites => sitesOf(registry, now, undefined, undefined, undefined, undefined, WITH_SWARM)
const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex')

/** What a gatherer was asked to mount, and the files its sites hold. */
interface Rig {
  readonly mounts: Array<{ row: string, record: NameRecord, partition: string | undefined }>
  readonly files: Record<string, Record<string, string>>
}

function rig (records: readonly NameRecord[], rows: readonly string[]) {
  const state: Rig = { mounts: [], files: { [NODE_ROW_ID]: { '/a.js': 'one' }, [SWARM_ROW]: { '/a.js': 'one' }, [GATEWAYS_ROW_ID]: { '/a.js': 'one' }, https: { '/a.js': 'one' } } }
  const gatherer = (row: string): DataGatherer => ({
    id: row,
    supports: () => true,
    mount: async (_name, mounted, _signal, partition) => {
      state.mounts.push({ row, record: mounted[0] as NameRecord, partition })
      const pointer = mounted[0]?.pointer
      const site: MountedSite = {
        gatherer: row,
        // Content read through its row is named by the record; a server's files are not.
        root: pointer?.kind === 'content' ? { identity: pointer.identity } : undefined,
        pointers: [],
        ddoc: () => ({ status: 'met', refusals: [] }),
        open: async (path): Promise<GatheredFile> => ({ servedPath: path, size: 3, body: (async function * () { yield new TextEncoder().encode(state.files[row]?.[path] ?? '') })() })
      }
      return site
    }
  })
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [...records] }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: rows.map((row) => row === SWARM_ROW ? swarmRowOf(gatherer(row)) : rowOf(gatherer(row), row)) })])
  return { state, registry }
}

const settled = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)) }

describe('Sites, for a site the person compares with a second source', () => {
  it('gives a site no cross-check unless the person asked for one', async () => {
    const { registry } = rig([ipfsRecord, swarmRecord], [NODE_ROW_ID, SWARM_ROW])
    expect((await sitesWithSwarm(registry).get('a.eth', P)).crossCheck).toBeUndefined()
  })

  it("compares with the next source of the person's order that has a record, and mounts it at the first file, with no space of the page's: main stamps a page's space only while the page's load is in flight, and the comparison runs once the response is over", async () => {
    const { registry, state } = rig([ipfsRecord, swarmRecord], [NODE_ROW_ID, SWARM_ROW])
    const loaded = await sitesWithSwarm(registry).get('a.eth', P, false, false, ON)
    expect(loaded.site.servedFrom?.source).toBe(NODE_ROW_ID)
    expect(loaded.crossCheck?.report()).toEqual({ with: SWARM_ROW, compared: 0, differed: [] })
    expect(state.mounts.map((m) => m.row)).toEqual([NODE_ROW_ID])

    loaded.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => [m.row, m.record.type, m.partition])).toEqual([[NODE_ROW_ID, 'contenthash', P], [SWARM_ROW, 'bzz', undefined]])
    expect(loaded.crossCheck?.report()).toEqual({ with: SWARM_ROW, compared: 1, differed: [] })
  })

  it('records a file whose bytes differ between the two sources', async () => {
    const { registry, state } = rig([ipfsRecord, swarmRecord], [NODE_ROW_ID, SWARM_ROW])
    state.files[SWARM_ROW] = { '/a.js': 'two' }
    const loaded = await sitesWithSwarm(registry).get('a.eth', P, false, false, ON)
    loaded.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(loaded.crossCheck?.report()).toEqual({ with: SWARM_ROW, compared: 1, differed: [{ path: '/a.js' }] })
  })

  it('follows the order: with the gateways row On it is the second source of the same record', async () => {
    const { registry, state } = rig([ipfsRecord], [NODE_ROW_ID, GATEWAYS_ROW_ID])
    const sites = sitesOf(registry, Date.now, 5_000, () => {}, () => false, () => false, setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'on'))
    const loaded = await sites.get('a.eth', P, false, false, ON)
    loaded.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual([NODE_ROW_ID, GATEWAYS_ROW_ID])
  })

  it('never takes the gateways row while the order has it on Ask, and then has no second source to say', async () => {
    const { registry, state } = rig([ipfsRecord], [NODE_ROW_ID, GATEWAYS_ROW_ID])
    expect(DEFAULT_WITH_IPFS.find((row) => row.id === GATEWAYS_ROW_ID)?.mode).toBe('ask')
    const loaded = await sitesOf(registry).get('a.eth', P, false, false, ON)
    loaded.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual([NODE_ROW_ID])
    expect(loaded.crossCheck?.report()).toEqual({ compared: 0, differed: [] })
  })

  it('does not read from a server the site has permissions held back from, and says why', async () => {
    const { registry, state } = rig([ipfsRecord, httpsRecord], [NODE_ROW_ID, 'https'])
    const held = await sitesOf(registry).get('a.eth', P, false, false, { crossCheck: true, holdUnchecked: ['https', 'http'] })
    held.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual([NODE_ROW_ID])
    expect(held.crossCheck?.report().failed).toContain('held back')

    const free = await sitesOf(registry).get('b.eth', P, false, false, ON)
    free.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual([NODE_ROW_ID, NODE_ROW_ID, 'https'])
  })

  it('does not read from a plain http server nothing can check for a site that keeps data, and says why', async () => {
    const httpRecord: NameRecord = { type: 'http', key: 'content.http', pointer: { kind: 'url', scheme: 'http', url: 'http://site.example/' }, provenance: { via: 'fixture' } }
    const { registry, state } = rig([ipfsRecord, httpRecord], [NODE_ROW_ID, 'http'])
    const sites = sitesOf(registry, Date.now, 5_000, () => {}, () => false, () => false, setMode(DEFAULT_WITH_IPFS, 'http', 'on'))
    const keeps = await sites.get('a.eth', P, false, false, { crossCheck: true, holdsSiteData: true })
    keeps.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual([NODE_ROW_ID])
    expect(keeps.crossCheck?.report().failed).toContain('keeps data')

    const free = await sites.get('b.eth', P, false, false, ON)
    free.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual([NODE_ROW_ID, NODE_ROW_ID, 'http'])
  })

  it('keeps what it found when the same bytes are proved again in the background', async () => {
    const clock = { now: 0 }
    const { registry, state } = rig([ipfsRecord, swarmRecord], [NODE_ROW_ID, SWARM_ROW])
    state.files[SWARM_ROW] = { '/a.js': 'two' }
    const sites = sitesWithSwarm(registry, () => clock.now)
    const first = await sites.get('a.eth', P, false, false, ON)
    first.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()

    clock.now = SITE_TTL_MS + 1
    await sites.get('a.eth', P, false, false, ON)
    await settled()
    const kept = await sites.current('a.eth', P, ON)
    expect(kept).not.toBe(first)
    expect(kept?.crossCheck).toBe(first.crossCheck)
    expect(kept?.crossCheck?.report().differed).toEqual([{ path: '/a.js' }])
  })

  it('makes no cross-check for a mount that keeps nothing, since nothing would read what it found', async () => {
    const { registry } = rig([ipfsRecord, swarmRecord], [NODE_ROW_ID, SWARM_ROW])
    expect((await sitesWithSwarm(registry).get('a.eth', undefined, false, false, ON)).crossCheck).toBeUndefined()
  })

  it('keeps a mount under the cross-check apart from the same site mounted without it', async () => {
    const { registry } = rig([ipfsRecord, swarmRecord], [NODE_ROW_ID, SWARM_ROW])
    const sites = sitesWithSwarm(registry)
    expect((await sites.get('a.eth', P)).crossCheck).toBeUndefined()
    expect((await sites.get('a.eth', P, false, false, ON)).crossCheck).toBeDefined()
    expect((await sites.get('a.eth', P)).crossCheck).toBeUndefined()
  })
})
