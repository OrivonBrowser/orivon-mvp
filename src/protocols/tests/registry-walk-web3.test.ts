// The Web3 row in the walk: the integration that serves web3:// addresses loads a contract a name's record names, it is held like a server nothing
// checks, and it stands below every source that checks its bytes.

import { describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, setMode } from '../resolution/load-order.js'
import { ResolutionError, SourceHeld } from '../resolution/records.js'
import type { ContentPointer, NameRecord, RecordType, ResolutionFailure } from '../resolution/records.js'
import type { DataGatherer, MountedSite } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import type { WalkRequest } from '../registry.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
const typed = (type: RecordType, pointer: ContentPointer): NameRecord => ({ type, key: `content.${type}`, pointer, provenance: chain })
const ipfsRecord = (): NameRecord => typed('ipfs', { kind: 'ipfs', cid: CID })

const mounted = (row: string, root: MountedSite['root']): MountedSite =>
  ({ gatherer: row, root, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) })

type Source = DataGatherer & { readonly calls: unknown[] }

function source (row: string, behaviour: () => Promise<MountedSite> = async () => mounted(row, { kind: 'ipfs', cid: CID })): Source {
  const calls: unknown[] = []
  return { id: row, calls, supports: () => true, async mount () { calls.push(row); return await behaviour() } }
}

const fails = (failure: ResolutionFailure): (() => Promise<MountedSite>) => async () => { throw new ResolutionError(failure, `${failure} here`, false) }

const registryOf = (sources: Record<string, Source>): ProtocolRegistry =>
  new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, { sources: Object.entries(sources).map(([row, gatherer]) => ({ row, gatherer })) })])

const GATEWAYS_ON = setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'on')

const request = (overrides: Partial<WalkRequest> = {}): WalkRequest =>
  ({ order: DEFAULT_LOAD_ORDER, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, loading: () => {}, ...overrides })

describe('the Web3 row, which asks the integration that serves web3:// addresses', () => {
  const contract = typed('web3', { kind: 'web3', address: `0x${'ab'.repeat(20)}`, chain: 'eth' })
  const identity = { identity: `eip155:1:0x${'ab'.repeat(20)}@19000000` }
  const readsContract = (): Source => source('web3', async () => mounted('web3', identity))

  it('ends in SourceHeld, naming that integration where a server would be, and asks it nothing', async () => {
    const web3 = readsContract()
    const error = await registryOf({ web3 }).walk('a.eth', [contract], request({ holdUnchecked: ['https'] })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceHeld)
    expect(error).toMatchObject({ failure: 'unavailable', row: 'web3', server: 'the integration that serves web3:// addresses' })
    expect(web3.calls).toEqual([])
  })

  it('is held by a DDOC record no more than a web server is: nothing in the record is the page\'s hash', async () => {
    const anchor = typed('ddoc', { kind: 'ddoc-root', bundleHash: `sha256:${'a'.repeat(64)}` })
    const web3 = readsContract()
    const error = await registryOf({ web3 }).walk('a.eth', [contract, anchor], request({ holdUnchecked: ['https'] })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SourceHeld)
    expect(web3.calls).toEqual([])
  })

  it('is held over https alone, not over http or a node', async () => {
    for (const transport of ['http', 'node'] as const) {
      const web3 = readsContract()
      expect((await registryOf({ web3 }).walk('a.eth', [contract], request({ holdUnchecked: [transport] }))).site.servedFrom?.source).toBe('web3')
      expect(web3.calls).toHaveLength(1)
    }
  })

  it('loads when nothing is held, and says its bytes were not checked, whatever it reports', async () => {
    const walked = await registryOf({ web3: readsContract() }).walk('a.eth', [contract], request())
    expect(walked.site.servedFrom).toMatchObject({ source: 'web3', record: 'web3', checks: 'unchecked' })
  })

  it('stands below the gateways: a name with a record of IPFS and one of a contract, whose node cannot serve, opens through the gateways and the contract is never asked', async () => {
    const web3 = readsContract()
    const gateways = source('ipfs-gateways')
    const walked = await registryOf({ 'ipfs-node': source('ipfs-node', fails('unavailable')), 'ipfs-gateways': gateways, web3 }).walk('a.eth', [contract, ipfsRecord()], request({ order: GATEWAYS_ON }))
    expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-gateways', record: 'ipfs', checks: 'verified' })
    expect(gateways.calls).toHaveLength(1)
    expect(web3.calls).toEqual([])
  })

  it('is tried when every source that checks its bytes could not serve, and then serves with its bytes unchecked', async () => {
    const walked = await registryOf({ 'ipfs-node': source('ipfs-node', fails('unavailable')), 'ipfs-gateways': source('ipfs-gateways', fails('unavailable')), web3: readsContract() }).walk('a.eth', [contract, ipfsRecord()], request({ order: GATEWAYS_ON }))
    expect(walked.site.servedFrom).toMatchObject({ source: 'web3', record: 'web3', checks: 'unchecked' })
    expect(walked.site.servedFrom?.failed?.map((failure) => failure.source)).toEqual(['ipfs-node', 'ipfs-gateways'])
  })
})
