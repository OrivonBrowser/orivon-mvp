import { describe, expect, it } from 'vitest'
import type { LoadRow } from '../resolution/load-order.js'
import { DEFAULT_LOAD_ORDER, setMode } from '../resolution/load-order.js'
import type { ContentPointer, NameRecord, RecordType } from '../resolution/records.js'
import type { DataGatherer, MountedSite } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'

// What a source says it loaded is checked against the record it was asked to load (`../../standards/record-identity.ts`): a report the record does
// not allow is a source that sent what failed its check, and the walk goes on to the next row.
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER_CID = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
const ARWEAVE_ID = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U'
const MIRROR = 'https://arweave.example#mirror'
const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
const typed = (type: RecordType, pointer: ContentPointer): NameRecord => ({ type, key: `content.${type}`, pointer, provenance: chain })

function reports (root: MountedSite['root']): DataGatherer {
  return {
    id: 'test',
    supports: () => true,
    mount: async () => ({ gatherer: 'test', root, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) })
  }
}

function registryOf (sources: Record<string, DataGatherer>, installed: Record<string, { type: RecordType, name: string }> = {}): ProtocolRegistry {
  return new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, {
    sources: Object.entries(sources).map(([row, gatherer]) => ({ row, gatherer, ...(installed[row] === undefined ? {} : { installed: installed[row] }) }))
  })])
}

const walk = async (registry: ProtocolRegistry, records: NameRecord[], order: readonly LoadRow[]) =>
  await registry.walk('a.eth', records, { order, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000 })

const GATEWAYS_ON = setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'on')

describe('a source that reports an identity the record does not name', () => {
  it('is a source fault, and the next row loads the site', async () => {
    const registry = registryOf({ 'ipfs-node': reports({ kind: 'ipfs', cid: OTHER_CID }), 'ipfs-gateways': reports({ kind: 'ipfs', cid: CID }) })
    const walked = await walk(registry, [typed('ipfs', { kind: 'ipfs', cid: CID })], GATEWAYS_ON)
    expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-gateways', checks: 'verified' })
    expect(walked.site.servedFrom?.failed).toEqual([expect.objectContaining({ source: 'ipfs-node', failure: 'unverifiable', sourceFault: true })])
    expect(walked.site.servedFrom?.failed?.[0]?.message).toContain(`the record names cid:${CID}`)
  })

  it('ends the load as a source fault when no row reports what the record names', async () => {
    const registry = registryOf({ 'ipfs-node': reports({ kind: 'ipfs', cid: OTHER_CID }), 'ipfs-gateways': reports({ kind: 'swarm', cid: CID }) })
    const error = await walk(registry, [typed('ipfs', { kind: 'ipfs', cid: CID })], GATEWAYS_ON).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('refuses an identity that is not text a score provider files, before any form is looked at', async () => {
    const registry = registryOf({ 'ipfs-node': reports({ identity: 'cid:bafy"\r\nx' }) })
    const error = await walk(registry, [typed('ipfs', { kind: 'ipfs', cid: CID })], DEFAULT_LOAD_ORDER).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('lets a source that reports nothing load, as one that vouches for no identity', async () => {
    const registry = registryOf({ 'ipfs-node': reports(undefined) })
    const walked = await walk(registry, [typed('ipfs', { kind: 'ipfs', cid: CID })], DEFAULT_LOAD_ORDER)
    expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-node', checks: 'unchecked' })
  })
})

describe('a source that vouches for IPFS or Swarm content by an identity alone', () => {
  const claimed = (identity: string) => registryOf({ 'ipfs-node': reports({ identity }) })
  const ipfsRecord = typed('ipfs', { kind: 'ipfs', cid: CID })

  it('is never verified, for the host hashes these blocks itself and a claim that someone did is not that check', async () => {
    const walked = await walk(claimed(`cid:${CID}`), [ipfsRecord], DEFAULT_LOAD_ORDER)
    expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-node', checks: 'unchecked' })
  })

  it('is refused for a page, which is answered only with content that was checked', async () => {
    const error = await claimed(`cid:${CID}`).walk('a.eth', [ipfsRecord], { order: DEFAULT_LOAD_ORDER, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, checkedOnly: true }).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('vouched for no identity') })
  })
})

describe('an installed source that reports an identity of its own kind', () => {
  const order: LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: 'ipfs-node', mode: 'off' }, { id: 'ipfs-gateways', mode: 'off' }, { id: MIRROR, mode: 'on' }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }]
  const installed = { [MIRROR]: { type: 'arw', name: 'Arweave mirror' } } as const
  const record = typed('arw', { kind: 'arweave', id: ARWEAVE_ID })

  it('is verified once the identity is the one the record names, and not otherwise', async () => {
    const same = await walk(registryOf({ [MIRROR]: reports({ identity: `arw:${ARWEAVE_ID}` }) }, installed), [record], order)
    expect(same.site.servedFrom).toMatchObject({ source: MIRROR, record: 'arw', checks: 'verified' })
    const other = await walk(registryOf({ [MIRROR]: reports({ identity: `arw:${ARWEAVE_ID.toLowerCase()}` }) }, installed), [record], order).catch((e: unknown) => e)
    expect(other).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('cannot report an IPFS content id a provider has rated', async () => {
    const error = await walk(registryOf({ [MIRROR]: reports({ kind: 'ipfs', cid: CID }) }, installed), [record], order).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('stays unchecked under a record that leaves the identity to the source: the core has not seen the pointer it followed', async () => {
    const pointer = typed('arw', { kind: 'ipns-key', key: 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8' })
    const walked = await walk(registryOf({ [MIRROR]: reports({ identity: `arw:${ARWEAVE_ID}` }) }, installed), [pointer], order)
    expect(walked.site.servedFrom).toMatchObject({ source: MIRROR, checks: 'unchecked' })
  })
})
