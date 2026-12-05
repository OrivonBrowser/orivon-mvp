import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, GatheredFile, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { DEFAULT_LOAD_ORDER, setMode } from '../../../resolution/load-order.js'
import type { LoadRow } from '../../../resolution/load-order.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import type { LoadChoice } from '../../protocol.js'
import { SITE_TTL_MS, Sites } from '../sites.js'

const P = 'https://top.example'
/** The row of the Swarm package, an installed-style row, and an order that holds it On after the IPFS node. */
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
const WITH_SWARM: readonly LoadRow[] = DEFAULT_LOAD_ORDER.flatMap((row) => row.id === 'ipfs-node' ? [row, { id: SWARM_ROW, mode: 'on' as const }] : [row])
const ON: LoadChoice = { crossCheck: true }
const ipfsRecord: NameRecord = { type: 'contenthash', pointer: { kind: 'ipfs', cid: 'bafkqaaa' }, provenance: { via: 'fixture' } }
const swarmRecord: NameRecord = { type: 'bzz', key: 'content.bzz', pointer: { kind: 'swarm', cid: 'bafkqaab' }, provenance: { via: 'fixture' } }
const httpsRecord: NameRecord = { type: 'https', key: 'content.https', pointer: { kind: 'url', scheme: 'https', url: 'https://site.example/' }, provenance: { via: 'fixture' } }
const sitesWithSwarm = (registry: ProtocolRegistry, now?: () => number): Sites => new Sites(registry, now, undefined, undefined, undefined, undefined, WITH_SWARM)
const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex')

/** What a gatherer was asked to mount, and the files its sites hold. */
interface Rig {
  readonly mounts: Array<{ row: string, record: NameRecord, partition: string | undefined }>
  readonly files: Record<string, Record<string, string>>
}

function rig (records: readonly NameRecord[], rows: readonly string[]) {
  const state: Rig = { mounts: [], files: { 'ipfs-node': { '/a.js': 'one' }, [SWARM_ROW]: { '/a.js': 'one' }, 'ipfs-gateways': { '/a.js': 'one' }, https: { '/a.js': 'one' } } }
  const gatherer = (row: string): DataGatherer => ({
    id: row,
    supports: () => true,
    mount: async (_name, mounted, _signal, partition) => {
      state.mounts.push({ row, record: mounted[0] as NameRecord, partition })
      const site: MountedSite = {
        gatherer: row,
        root: undefined,
        pointers: [],
        ddoc: () => ({ status: 'met', refusals: [] }),
        open: async (path): Promise<GatheredFile> => ({ servedPath: path, size: 3, body: (async function * () { yield new TextEncoder().encode(state.files[row]?.[path] ?? '') })() })
      }
      return site
    }
  })
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [...records] }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: rows.map((row) => ({ row, gatherer: gatherer(row), ...(row === SWARM_ROW && { installed: { type: 'bzz' as const, name: 'Swarm node' } }) })) })])
  return { state, registry }
}

const settled = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)) }

describe('Sites, for a site the person compares with a second source', () => {
  it('gives a site no cross-check unless the person asked for one', async () => {
    const { registry } = rig([ipfsRecord, swarmRecord], ['ipfs-node', SWARM_ROW])
    expect((await sitesWithSwarm(registry).get('a.eth', P)).crossCheck).toBeUndefined()
  })

  it("compares with the next source of the person's order that has a record, and mounts it at the first file, in the page's partition", async () => {
    const { registry, state } = rig([ipfsRecord, swarmRecord], ['ipfs-node', SWARM_ROW])
    const loaded = await sitesWithSwarm(registry).get('a.eth', P, false, false, ON)
    expect(loaded.site.servedFrom?.source).toBe('ipfs-node')
    expect(loaded.crossCheck?.report()).toEqual({ with: SWARM_ROW, compared: 0, differed: [] })
    expect(state.mounts.map((m) => m.row)).toEqual(['ipfs-node'])

    loaded.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => [m.row, m.record.type, m.partition])).toEqual([['ipfs-node', 'contenthash', P], [SWARM_ROW, 'bzz', P]])
    expect(loaded.crossCheck?.report()).toEqual({ with: SWARM_ROW, compared: 1, differed: [] })
  })

  it('records a file whose bytes differ between the two sources', async () => {
    const { registry, state } = rig([ipfsRecord, swarmRecord], ['ipfs-node', SWARM_ROW])
    state.files[SWARM_ROW] = { '/a.js': 'two' }
    const loaded = await sitesWithSwarm(registry).get('a.eth', P, false, false, ON)
    loaded.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(loaded.crossCheck?.report()).toEqual({ with: SWARM_ROW, compared: 1, differed: [{ path: '/a.js' }] })
  })

  it('follows the order: with the gateways row On it is the second source of the same record', async () => {
    const { registry, state } = rig([ipfsRecord], ['ipfs-node', 'ipfs-gateways'])
    const sites = new Sites(registry, Date.now, 5_000, () => {}, () => false, () => false, setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'on'))
    const loaded = await sites.get('a.eth', P, false, false, ON)
    loaded.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual(['ipfs-node', 'ipfs-gateways'])
  })

  it('never takes the gateways row while the order has it on Ask, and then has no second source to say', async () => {
    const { registry, state } = rig([ipfsRecord], ['ipfs-node', 'ipfs-gateways'])
    expect(DEFAULT_LOAD_ORDER.find((row) => row.id === 'ipfs-gateways')?.mode).toBe('ask')
    const loaded = await new Sites(registry).get('a.eth', P, false, false, ON)
    loaded.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual(['ipfs-node'])
    expect(loaded.crossCheck?.report()).toEqual({ compared: 0, differed: [] })
  })

  it('does not read from a server the site has permissions held back from, and says why', async () => {
    const { registry, state } = rig([ipfsRecord, httpsRecord], ['ipfs-node', 'https'])
    const held = await new Sites(registry).get('a.eth', P, false, false, { crossCheck: true, holdUnchecked: ['https', 'http'] })
    held.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual(['ipfs-node'])
    expect(held.crossCheck?.report().failed).toContain('held back')

    const free = await new Sites(registry).get('b.eth', P, false, false, ON)
    free.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual(['ipfs-node', 'ipfs-node', 'https'])
  })

  it('does not read from a plain http server nothing can check for a site that keeps data, and says why', async () => {
    const httpRecord: NameRecord = { type: 'http', key: 'content.http', pointer: { kind: 'url', scheme: 'http', url: 'http://site.example/' }, provenance: { via: 'fixture' } }
    const { registry, state } = rig([ipfsRecord, httpRecord], ['ipfs-node', 'http'])
    const sites = new Sites(registry, Date.now, 5_000, () => {}, () => false, () => false, setMode(DEFAULT_LOAD_ORDER, 'http', 'on'))
    const keeps = await sites.get('a.eth', P, false, false, { crossCheck: true, holdsSiteData: true })
    keeps.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual(['ipfs-node'])
    expect(keeps.crossCheck?.report().failed).toContain('keeps data')

    const free = await sites.get('b.eth', P, false, false, ON)
    free.crossCheck?.compare('/a.js', digestOf('one'))
    await settled()
    expect(state.mounts.map((m) => m.row)).toEqual(['ipfs-node', 'ipfs-node', 'http'])
  })

  it('keeps what it found when the same bytes are proved again in the background', async () => {
    const clock = { now: 0 }
    const { registry, state } = rig([ipfsRecord, swarmRecord], ['ipfs-node', SWARM_ROW])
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
    const { registry } = rig([ipfsRecord, swarmRecord], ['ipfs-node', SWARM_ROW])
    expect((await sitesWithSwarm(registry).get('a.eth', undefined, false, false, ON)).crossCheck).toBeUndefined()
  })

  it('keeps a mount under the cross-check apart from the same site mounted without it', async () => {
    const { registry } = rig([ipfsRecord, swarmRecord], ['ipfs-node', SWARM_ROW])
    const sites = sitesWithSwarm(registry)
    expect((await sites.get('a.eth', P)).crossCheck).toBeUndefined()
    expect((await sites.get('a.eth', P, false, false, ON)).crossCheck).toBeDefined()
    expect((await sites.get('a.eth', P)).crossCheck).toBeUndefined()
  })
})
