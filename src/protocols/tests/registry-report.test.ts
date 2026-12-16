import { describe, expect, it } from 'vitest'
import type { LoadRow } from '../resolution/load-order.js'
import { setMode } from '../resolution/load-order.js'
import type { ContentPointer, NameRecord, RecordType } from '../resolution/records.js'
import type { DataGatherer, MountedSite } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import { referenceCid } from '../../packages/swarm/library/reference.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID as IPFS_GATEWAYS, IPFS_HASHING_ROWS, NODE_ROW_ID as IPFS_NODE, asIpfsRow } from '../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { arweaveContent, ipfsContent, ipnsKey } from '../resolution/tests/content-pointers.test-helpers.js'

// What a source says it loaded is checked against the record it was asked to load (`../../standards/record-identity.ts`): a report the record does
// not allow is a source that sent what failed its check, and the walk goes on to the next row.
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER_CID = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
const SWARM_CID = referenceCid('ca6357a08e317d15ec560fef34e4c45f8f19f01c372aa70f169edb7a2c9e5d5e')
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
    sources: Object.entries(sources).map(([row, gatherer]) => ({ row, gatherer, ...(installed[row] === undefined ? asIpfsRow(row) : { installed: installed[row] }) }))
  })])
}

const walk = async (registry: ProtocolRegistry, records: NameRecord[], order: readonly LoadRow[]) =>
  await registry.walk('a.eth', records, { order, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000 })

const GATEWAYS_ON = setMode(DEFAULT_WITH_IPFS, IPFS_GATEWAYS, 'on')
/** Both rows of the package as readers that hash every block of the content themselves, whose report of `cid:<cid>` the walk takes as the check. */
const HASHING = IPFS_HASHING_ROWS

describe('a source that reports an identity the record does not name', () => {
  it('is a source fault, and the next row loads the site', async () => {
    const registry = registryOf({ [IPFS_NODE]: reports({ identity: `cid:${OTHER_CID}` }), [IPFS_GATEWAYS]: reports({ identity: `cid:${CID}` }) }, HASHING)
    const walked = await walk(registry, [typed('ipfs', ipfsContent(CID))], GATEWAYS_ON)
    expect(walked.site.servedFrom).toMatchObject({ source: IPFS_GATEWAYS, checks: 'verified' })
    expect(walked.site.servedFrom?.failed).toEqual([expect.objectContaining({ source: IPFS_NODE, failure: 'unverifiable', sourceFault: true })])
    expect(walked.site.servedFrom?.failed?.[0]?.message).toContain(`the record names cid:${CID}`)
  })

  it('ends the load as a source fault when no row reports what the record names', async () => {
    const registry = registryOf({ [IPFS_NODE]: reports({ identity: `cid:${OTHER_CID}` }), [IPFS_GATEWAYS]: reports({ identity: `cid:${SWARM_CID}` }) }, HASHING)
    const error = await walk(registry, [typed('ipfs', ipfsContent(CID))], GATEWAYS_ON).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('refuses an identity that is not text a score provider files, before any form is looked at', async () => {
    const registry = registryOf({ [IPFS_NODE]: reports({ identity: 'cid:bafy"\r\nx' }) })
    const error = await walk(registry, [typed('ipfs', ipfsContent(CID))], DEFAULT_WITH_IPFS).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('lets a source that reports nothing load, as one that vouches for no identity', async () => {
    const registry = registryOf({ [IPFS_NODE]: reports(undefined) })
    const walked = await walk(registry, [typed('ipfs', ipfsContent(CID))], DEFAULT_WITH_IPFS)
    expect(walked.site.servedFrom).toMatchObject({ source: IPFS_NODE, checks: 'unchecked' })
  })
})

describe('a source that vouches for IPFS or Swarm content by an identity alone', () => {
  const claimed = (identity: string) => registryOf({ [IPFS_NODE]: reports({ identity }) })
  const ipfsRecord = typed('ipfs', ipfsContent(CID))

  it('is never verified, for the host hashes these blocks itself and a claim that someone did is not that check', async () => {
    const walked = await walk(claimed(`cid:${CID}`), [ipfsRecord], DEFAULT_WITH_IPFS)
    expect(walked.site.servedFrom).toMatchObject({ source: IPFS_NODE, checks: 'unchecked' })
  })

  it('is refused for a page, which is answered only with content that was checked', async () => {
    const error = await claimed(`cid:${CID}`).walk('a.eth', [ipfsRecord], { order: DEFAULT_WITH_IPFS, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, checkedOnly: true }).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('vouched for no identity') })
  })
})

describe('an installed source that reports an identity of its own kind', () => {
  const order: LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: IPFS_NODE, mode: 'off' }, { id: IPFS_GATEWAYS, mode: 'off' }, { id: MIRROR, mode: 'on' }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }]
  const installed = { [MIRROR]: { type: 'arw', name: 'Arweave mirror' } } as const
  const record = typed('arw', arweaveContent(ARWEAVE_ID))

  it('is verified once the identity is the one the record names, and not otherwise', async () => {
    const same = await walk(registryOf({ [MIRROR]: reports({ identity: `arw:${ARWEAVE_ID}` }) }, installed), [record], order)
    expect(same.site.servedFrom).toMatchObject({ source: MIRROR, record: 'arw', checks: 'verified' })
    const other = await walk(registryOf({ [MIRROR]: reports({ identity: `arw:${ARWEAVE_ID.toLowerCase()}` }) }, installed), [record], order).catch((e: unknown) => e)
    expect(other).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('cannot report an IPFS content id a provider has rated', async () => {
    const error = await walk(registryOf({ [MIRROR]: reports({ identity: `cid:${CID}` }) }, installed), [record], order).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('stays unchecked under a record that leaves the identity to the source: the core has not seen the pointer it followed', async () => {
    const pointer = typed('arw', ipnsKey('k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'))
    const walked = await walk(registryOf({ [MIRROR]: reports({ identity: `arw:${ARWEAVE_ID}` }) }, installed), [pointer], order)
    expect(walked.site.servedFrom).toMatchObject({ source: MIRROR, checks: 'unchecked' })
  })
})
