// A load an Ethereum node that does not prove its answers pointed at is held back from a site that holds permissions given while its files were
// checked, whatever the row that would serve it: the node chose the content, so nothing a source checks says anything about the name.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SourceHeld } from '../resolution/records.js'
import type { ContentPointer, NameRecord, RecordType } from '../resolution/records.js'
import type { DataGatherer, MountedSite } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import type { WalkRequest } from '../registry.js'
import { DEFAULT_WITH_IPFS, NODE_ROW_ID as IPFS_NODE, asHashingIpfsRow } from '../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ipfsContent } from '../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

/** The rows the walk announced as loading: a held row is never announced. */
const events: string[] = []

beforeEach(() => { vi.useFakeTimers(); events.length = 0 })
afterEach(() => { vi.useRealTimers() })

const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
const contenthash = (): NameRecord => ({ type: 'contenthash', key: 'contenthash', pointer: ipfsContent(CID), provenance: chain })
const typed = (type: RecordType, pointer: ContentPointer): NameRecord => ({ type, key: `content.${type}`, pointer, provenance: chain })
const server = (type: 'https' | 'http'): NameRecord => typed(type, { kind: 'url', scheme: type, url: `${type}://example.com/` })
const anchor = typed('ddoc', { kind: 'ddoc-root', bundleHash: `sha256:${'a'.repeat(64)}` })
const signal = (): AbortSignal => new AbortController().signal

/** `root: null` is a source that vouches for no identity. */
const mounted = (row: string, root: MountedSite['root'] | null = { identity: `cid:${CID}` }): MountedSite =>
  ({ gatherer: row, root: root ?? undefined, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) })

type Source = DataGatherer & { readonly calls: unknown[] }

function source (row: string, behaviour: () => Promise<MountedSite> = async () => mounted(row)): Source {
  const calls: unknown[] = []
  return { id: row, calls, supports: () => true, async mount () { calls.push(row); return await behaviour() } }
}

const registryOf = (sources: Record<string, Source>): ProtocolRegistry =>
  new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, { sources: Object.entries(sources).map(([row, gatherer]) => ({ row, gatherer, ...asHashingIpfsRow(row) })) })])

const request = (overrides: Partial<WalkRequest> = {}): WalkRequest =>
  ({ order: DEFAULT_WITH_IPFS, signal: signal(), deadlineAt: Date.now() + 10_000, loading: (row) => { events.push(`loading ${row}`) }, ...overrides })

describe('a load an Ethereum node that does not prove its answers pointed at', () => {
  const by = (provider: string, proven: boolean): NameRecord['provenance'] => ({ via: 'chain', block: 1, offchain: false, answeredBy: { id: 'n1', provider, proven } })
  const unproven = (record: NameRecord, provider = 'dRPC'): NameRecord => ({ ...record, provenance: by(provider, false) })
  const nodeHeld = request({ holdUnchecked: ['node'] })

  it('ends in SourceHeld naming the node at a source that is checked in itself, and fetches nothing from it', async () => {
    const ipfs = source(IPFS_NODE)
    const error = await registryOf({ [IPFS_NODE]: ipfs }).walk('a.eth', [unproven(contenthash())], nodeHeld).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceHeld)
    expect(error).toMatchObject({ failure: 'unavailable', row: IPFS_NODE, node: 'dRPC' })
    expect((error as SourceHeld).message).toContain('dRPC')
    expect(ipfs.calls).toEqual([])
    expect(events).toEqual([])
  })

  it('holds an https row a DDOC record covers, for the node chose the record that covers it', async () => {
    const https = source('https', async () => mounted('https', null))
    const error = await registryOf({ https }).walk('a.eth', [unproven(server('https')), unproven(anchor)], nodeHeld).catch((e: unknown) => e)
    expect(error).toMatchObject({ row: 'https', node: 'dRPC', server: 'example.com' })
    expect(https.calls).toEqual([])
  })

  it('names the node, not a server, for an https server it pointed at: the hold is of the node', async () => {
    const https = source('https', async () => mounted('https', null))
    const walkHeld = request({ holdUnchecked: ['https', 'http', 'node'] })
    const error = await registryOf({ https }).walk('a.eth', [unproven(server('https'))], walkHeld).catch((e: unknown) => e)
    expect(error).toMatchObject({ row: 'https', node: 'dRPC' })
  })

  it('loads what the light client proved, a fixed address, and a node when the node is not held', async () => {
    const ipfs = source(IPFS_NODE)
    const proved = contenthash()
    expect((await registryOf({ [IPFS_NODE]: ipfs }).walk('a.eth', [proved], nodeHeld)).site.servedFrom?.source).toBe(IPFS_NODE)
    const address: NameRecord = { ...contenthash(), provenance: { via: 'address' } }
    expect((await registryOf({ [IPFS_NODE]: source(IPFS_NODE) }).walk('a.eth', [address], nodeHeld)).site.servedFrom?.source).toBe(IPFS_NODE)
    const unheld = source(IPFS_NODE)
    expect((await registryOf({ [IPFS_NODE]: unheld }).walk('a.eth', [unproven(contenthash())], request({ holdUnchecked: ['https', 'http'] }))).site.servedFrom?.source).toBe(IPFS_NODE)
    expect((await registryOf({ [IPFS_NODE]: source(IPFS_NODE) }).walk('a.eth', [unproven(contenthash())], request())).site.servedFrom?.source).toBe(IPFS_NODE)
  })

  it('holds a record an installed name resolver said the same way, and says that a resolver, not a node, chose it', async () => {
    const ipfs = source(IPFS_NODE)
    const said: NameRecord = { ...contenthash(), provenance: { via: 'integration', provider: 'Fixture names', proven: false } }
    const error = await registryOf({ [IPFS_NODE]: ipfs }).walk('a.eth', [said], nodeHeld).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceHeld)
    expect(error).toMatchObject({ row: IPFS_NODE, node: 'Fixture names', resolver: true })
    expect((error as SourceHeld).message).toContain('name resolver Fixture names')
    expect((error as SourceHeld).message).not.toContain('Ethereum node')
    expect(ipfs.calls).toEqual([])
    expect((await registryOf({ [IPFS_NODE]: source(IPFS_NODE) }).walk('a.eth', [said], request({ holdUnchecked: ['https', 'http'] }))).site.servedFrom?.source).toBe(IPFS_NODE)
  })

  it('says which resolver row the hold is for, and the handles of the nodes its reads went through, as main gave them', async () => {
    const said: NameRecord = { ...contenthash(), provenance: { via: 'integration', provider: 'Fixture names', proven: false, provedBy: ['nabc'] } }
    const error = await registryOf({ [IPFS_NODE]: source(IPFS_NODE) }).walk('a.eth', [said], { ...nodeHeld, nameRow: 'r1' }).catch((e: unknown) => e)
    expect((error as SourceHeld).through).toEqual({ row: 'r1', nodes: ['nabc'] })
    const bare = await registryOf({ [IPFS_NODE]: source(IPFS_NODE) }).walk('a.eth', [{ ...said, provenance: { via: 'integration', provider: 'Fixture names', proven: false } }], nodeHeld).catch((e: unknown) => e)
    expect((bare as SourceHeld).through).toEqual({ nodes: [] })
    const node = await registryOf({ [IPFS_NODE]: source(IPFS_NODE) }).walk('a.eth', [unproven(contenthash())], nodeHeld).catch((e: unknown) => e)
    expect((node as SourceHeld).through).toBeUndefined()
  })

  it('holds the cross-check\'s second source the same way', async () => {
    const ipfs = source(IPFS_NODE)
    const record = unproven(contenthash())
    await expect(registryOf({ [IPFS_NODE]: ipfs }).mountCandidate('a.eth', { row: IPFS_NODE, record }, [record], { signal: signal(), holdUnchecked: ['node'] })).rejects.toMatchObject({ node: 'dRPC' })
    expect(ipfs.calls).toEqual([])
    await registryOf({ [IPFS_NODE]: ipfs }).mountCandidate('a.eth', { row: IPFS_NODE, record }, [record], { signal: signal(), holdUnchecked: ['https', 'http'] })
    expect(ipfs.calls).toHaveLength(1)
  })
})
