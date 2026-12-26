// The row an integration declares for the records of a contract a name names, in the walk: the integration that declared it loads them, the row is held like a
// server nothing checks, and it stands below every source that checks its bytes.

import { describe, expect, it } from 'vitest'
import { setMode } from '../resolution/load-order.js'
import type { LoadRow } from '../resolution/load-order.js'
import { NoIntegrationNow, ResolutionError, SourceHeld } from '../resolution/records.js'
import type { ContentPointer, NameRecord, RecordType, ResolutionFailure } from '../resolution/records.js'
import type { DataGatherer, MountedSite } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import type { WalkRequest } from '../registry.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE, asHashingIpfsRow } from '../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ipfsContent } from '../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
const typed = (type: RecordType, pointer: ContentPointer): NameRecord => ({ type, key: `content.${type}`, pointer, provenance: chain })
const ipfsRecord = (): NameRecord => typed('ipfs', ipfsContent(CID))

const mounted = (row: string, root: MountedSite['root']): MountedSite =>
  ({ gatherer: row, root, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) })

type Source = DataGatherer & { readonly calls: unknown[] }

function source (row: string, behaviour: () => Promise<MountedSite> = async () => mounted(row, { identity: `cid:${CID}` })): Source {
  const calls: unknown[] = []
  return { id: row, calls, supports: () => true, async mount () { calls.push(row); return await behaviour() } }
}

const fails = (failure: ResolutionFailure): (() => Promise<MountedSite>) => async () => { throw new ResolutionError(failure, `${failure} here`, false) }

/** The row the integration declared, as an installed row of the person's order: the registry's id for it, with the words its declaration gave it. */
const WEB3 = 'https://reader.example#reader@web3'
const DECLARED = { type: 'web3', name: 'Reader', source: 'Sites on Ethereum', note: 'not checked: the integration reads the contract', integration: 'Reader' } as const

const registryOf = (sources: Record<string, Source>): ProtocolRegistry =>
  new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, { sources: Object.entries(sources).map(([row, gatherer]) => ({ row, gatherer, ...asHashingIpfsRow(row), ...(row === WEB3 ? { installed: DECLARED } : {}) })) })])

/** The order a fresh profile has once the integration is installed: its row lands after the gateways. */
const ORDER: readonly LoadRow[] = [...DEFAULT_WITH_IPFS.slice(0, 5), { id: WEB3, mode: 'on' }, ...DEFAULT_WITH_IPFS.slice(5)]
const GATEWAYS_ON = setMode(ORDER, IPFS_GATEWAYS, 'on')

const request = (overrides: Partial<WalkRequest> = {}): WalkRequest =>
  ({ order: ORDER, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, loading: () => {}, ...overrides })

describe('the row the integration reading a contract declares', () => {
  const contract = typed('web3', { kind: 'web3', address: `0x${'ab'.repeat(20)}`, chain: 'eth' })
  const identity = { identity: `eip155:1:0x${'ab'.repeat(20)}@19000000` }
  const readsContract = (): Source => source(WEB3, async () => mounted(WEB3, identity))

  it('ends in SourceHeld, naming that integration where a server would be, and asks it nothing', async () => {
    const web3 = readsContract()
    const error = await registryOf({ [WEB3]: web3 }).walk('a.eth', [contract], request({ holdUnchecked: ['https'] })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceHeld)
    expect(error).toMatchObject({ failure: 'unavailable', row: WEB3, server: 'the integration Reader' })
    expect(web3.calls).toEqual([])
  })

  it('is held by a DDOC record no more than a web server is: nothing in the record is the page\'s hash', async () => {
    const anchor = typed('ddoc', { kind: 'ddoc-root', bundleHash: `sha256:${'a'.repeat(64)}` })
    const web3 = readsContract()
    const error = await registryOf({ [WEB3]: web3 }).walk('a.eth', [contract, anchor], request({ holdUnchecked: ['https'] })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceHeld)
    expect(web3.calls).toEqual([])
  })

  it('is held over https alone, not over http or a node', async () => {
    for (const transport of ['http', 'node'] as const) {
      const web3 = readsContract()
      expect((await registryOf({ [WEB3]: web3 }).walk('a.eth', [contract], request({ holdUnchecked: [transport] }))).site.servedFrom?.source).toBe(WEB3)
      expect(web3.calls).toHaveLength(1)
    }
  })

  it('loads when nothing is held, and says its bytes were not checked, whatever it reports', async () => {
    const walked = await registryOf({ [WEB3]: readsContract() }).walk('a.eth', [contract], request())
    expect(walked.site.servedFrom).toMatchObject({ source: WEB3, record: 'web3', checks: 'unchecked' })
  })

  it('stands below the gateways: a name with a record of IPFS and one of a contract, whose node cannot serve, opens through the gateways and the contract is never asked', async () => {
    const web3 = readsContract()
    const gateways = source(IPFS_GATEWAYS)
    const walked = await registryOf({ [IPFS_NODE]: source(IPFS_NODE, fails('unavailable')), [IPFS_GATEWAYS]: gateways, [WEB3]: web3 }).walk('a.eth', [contract, ipfsRecord()], request({ order: GATEWAYS_ON }))
    expect(walked.site.servedFrom).toMatchObject({ source: IPFS_GATEWAYS, record: 'ipfs', checks: 'verified' })
    expect(gateways.calls).toHaveLength(1)
    expect(web3.calls).toEqual([])
  })

  it('is tried when every source that checks its bytes could not serve, and then serves with its bytes unchecked', async () => {
    const walked = await registryOf({ [IPFS_NODE]: source(IPFS_NODE, fails('unavailable')), [IPFS_GATEWAYS]: source(IPFS_GATEWAYS, fails('unavailable')), [WEB3]: readsContract() }).walk('a.eth', [contract, ipfsRecord()], request({ order: GATEWAYS_ON }))
    expect(walked.site.servedFrom).toMatchObject({ source: WEB3, record: 'web3', checks: 'unchecked' })
    expect(walked.site.servedFrom?.failed?.map((failure) => failure.source)).toEqual([IPFS_NODE, IPFS_GATEWAYS])
  })

  it('is held when it vouches for no identity of what it loaded, for a record type that promised a check', async () => {
    const reader = source(WEB3, async () => mounted(WEB3, undefined))
    const record = typed('arw', { kind: 'content', type: 'arw', identity: 'arw:x' })
    const rows = new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, { sources: [{ row: WEB3, gatherer: reader, installed: { ...DECLARED, type: 'arw' } }] })])
    const error = await rows.walk('a.eth', [record], request({ holdUnchecked: ['https'] })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceHeld)
    expect((await rows.walk('a.eth', [record], request())).site.servedFrom).toMatchObject({ checks: 'unchecked' })
  })

  describe('with its integration not on', () => {
    const idle = (): Source => source(WEB3, async () => { throw new NoIntegrationNow('web3') })

    it('is the page that says no integration is on when it is the only row that loads the name, in the integration\'s own words and not those of a kind of content this build cannot load', async () => {
      const error = await registryOf({ [WEB3]: idle() }).walk('a.eth', [contract], request()).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(NoIntegrationNow)
      expect(error).toMatchObject({ failure: 'unavailable', message: 'no integration is on for web3:// addresses' })
    })

    it('is told with the other rows\' reasons when one of them was asked too, and the name opens through the row that can', async () => {
      const node = source(IPFS_NODE, fails('unavailable'))
      const error = await registryOf({ [IPFS_NODE]: node, [WEB3]: idle() }).walk('a.eth', [contract, ipfsRecord()], request()).catch((e: unknown) => e)
      expect(error).not.toBeInstanceOf(NoIntegrationNow)
      expect((error as ResolutionError).message).toContain('no integration is on for web3:// addresses')
      const walked = await registryOf({ [IPFS_NODE]: source(IPFS_NODE), [WEB3]: idle() }).walk('a.eth', [contract, ipfsRecord()], request())
      expect(walked.site.servedFrom).toMatchObject({ source: IPFS_NODE, checks: 'verified' })
    })
  })
})
