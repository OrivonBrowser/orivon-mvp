import { loadedUnderOf } from '../resolution/loaded-under.js'
import { describe, expect, it } from 'vitest'
import type { LoadRow } from '../resolution/load-order.js'
import type { ContentPointer, NameRecord, PointerStep, RecordType } from '../resolution/records.js'
import type { DataGatherer, MountedSite, ServedFrom } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import { SourceHeld } from '../resolution/records.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE, asIpfsRow } from '../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { arweaveContent, dnslinkName, ipfsContent, ipnsKey } from '../resolution/tests/content-pointers.test-helpers.js'

// An identity an installed reader reports for IPFS or Swarm content is its own word: no hash of the host covers those bytes. The walk takes it as the check only for a reader that says it hashes
// every block itself (`InstalledRow.checksIdentity`), and names that reader on the answer, so that what the reader is rated at limits the page and the read that rest on it.
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ARWEAVE_ID = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U'
const READER = 'https://reader.example#reader@ipfs'
const MIRROR = 'https://arweave.example#mirror'
const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
const typed = (type: RecordType, pointer: ContentPointer): NameRecord => ({ type, key: `content.${type}`, pointer, provenance: chain })
const ipfsRecord = typed('ipfs', ipfsContent(CID))

function reports (root: MountedSite['root'], servedFrom?: ServedFrom, pointers: readonly PointerStep[] = []): DataGatherer {
  return {
    id: 'test',
    supports: () => true,
    mount: async () => ({ gatherer: 'test', root, pointers, ...(servedFrom === undefined ? {} : { servedFrom }), open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) })
  }
}

type Installed = Record<string, { type: RecordType, name: string, checksIdentity?: true }>
const registryOf = (sources: Record<string, DataGatherer>, installed: Installed = {}): ProtocolRegistry =>
  new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, {
    sources: Object.entries(sources).map(([row, gatherer]) => ({ row, gatherer, ...(installed[row] === undefined ? asIpfsRow(row) : { installed: installed[row] }) }))
  })])

const HOST_ROWS = [IPFS_NODE, IPFS_GATEWAYS, 'https', 'http']
const order = (row: string): LoadRow[] => [{ id: 'owner', mode: 'on' }, ...(HOST_ROWS.includes(row) ? [] : [{ id: row, mode: 'on' as const }]), ...HOST_ROWS.map((id) => ({ id, mode: id === row ? 'on' as const : 'off' as const }))]
const walk = async (registry: ProtocolRegistry, record: NameRecord, row: string) =>
  await registry.walk('a.eth', [record], { order: order(row), signal: new AbortController().signal, deadlineAt: Date.now() + 10_000 })

describe('an installed reader that says it hashes the content of IPFS records itself', () => {
  const installed: Installed = { [READER]: { type: 'ipfs', name: 'Mynet reader', checksIdentity: true } }

  it('is believed for the identity it reports, and the answer names the reader whose word it is', async () => {
    const walked = await walk(registryOf({ [READER]: reports({ identity: `cid:${CID}` }) }, installed), ipfsRecord, READER)
    expect(walked.site.servedFrom).toMatchObject({ source: READER, record: 'ipfs', checks: 'verified', checkedBy: { id: READER, name: 'IPFS Mynet reader' } })
  })

  it('names the reader on a record of a type the host hashes no better, whose identity it also reports', async () => {
    const record = typed('arw', arweaveContent(ARWEAVE_ID))
    const walked = await walk(registryOf({ [MIRROR]: reports({ identity: `arw:${ARWEAVE_ID}` }) }, { [MIRROR]: { type: 'arw', name: 'Arweave mirror' } }), record, MIRROR)
    expect(walked.site.servedFrom).toMatchObject({ source: MIRROR, checks: 'verified', checkedBy: { id: MIRROR, name: expect.stringContaining('Arweave mirror') } })
  })

  it('leaves the integration a row said it read through as it was said, beside the reader', async () => {
    const through = { id: 'https://other.example#hop', name: 'Hop' }
    const walked = await walk(registryOf({ [READER]: reports({ identity: `cid:${CID}` }, { via: through }) }, installed), ipfsRecord, READER)
    expect(walked.site.servedFrom).toMatchObject({ via: through, checkedBy: { id: READER } })
  })

  it('names nobody for an identity that is not the record\'s: the row fails and nothing is served', async () => {
    const error = await walk(registryOf({ [READER]: reports({ identity: 'cid:bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354' }) }, installed), ipfsRecord, READER).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })
})

describe('a record that names a DNS name, whose published value the browser read', () => {
  const installed: Installed = { [READER]: { type: 'ipfs', name: 'Mynet reader', checksIdentity: true } }
  const named = typed('ipfs', dnslinkName('example.org'))
  const hop = (target: string, viaSource?: string): PointerStep => ({ step: 'dnslink', domain: 'example.org', target, ...(viaSource === undefined ? {} : { viaSource }) })
  const first: PointerStep = { step: 'contenthash', name: 'a.eth', pointer: dnslinkName('example.org', `/ipfs/${CID}`), provenance: chain, record: 'ipfs' }
  const served = async (identity: string, hops: readonly PointerStep[]) => await walk(registryOf({ [READER]: reports({ identity }, undefined, [first, ...hops]) }, installed), named, READER)

  it('names the content that value names, so the reader is believed for the identity it reports, as for a record that names it', async () => {
    const walked = await served(`cid:${CID}`, [hop(`/ipfs/${CID}`)])
    expect(walked.site.servedFrom).toMatchObject({ source: READER, checks: 'verified', checkedBy: { id: READER } })
  })

  it('names it in the canonical form, whatever form the value wrote it in', async () => {
    const v0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    const walked = await served('cid:bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34', [hop(`/ipfs/${v0}`)])
    expect(walked.site.servedFrom).toMatchObject({ checks: 'verified' })
  })

  it('refuses an identity that is not the one the value names: the row fails and nothing is served', async () => {
    const error = await served('cid:bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354', [hop(`/ipfs/${CID}`)]).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('leaves the content unchecked when the hop is one a source said it followed, since the value is then the source\'s choice', async () => {
    const walked = await served(`cid:${CID}`, [hop(`/ipfs/${CID}`, READER)])
    expect(walked.site.servedFrom).toMatchObject({ checks: 'unchecked' })
  })

  it('leaves the content unchecked when no hop says what the browser read', async () => {
    const walked = await served(`cid:${CID}`, [])
    expect(walked.site.servedFrom).toMatchObject({ checks: 'unchecked' })
  })
})

describe('a record that names a key, whose latest value only a reader could read', () => {
  const installed: Installed = { [READER]: { type: 'ipfs', name: 'Mynet reader', checksIdentity: true } }
  const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
  const keyed = typed('ipfs', ipnsKey(KEY))

  it('is no check of the bytes, whatever it says: the answer stays unchecked, and names the reader whose word the key\'s CID is', async () => {
    const walked = await walk(registryOf({ [READER]: reports({ identity: `cid:${CID}` }) }, installed), keyed, READER)
    expect(walked.site.servedFrom).toMatchObject({ source: READER, checks: 'unchecked', keyedBy: { id: READER } })
    expect(walked.site.servedFrom).not.toHaveProperty('checkedBy')
  })

  it('is no check for any reader of the bytes: not for a service worker\'s script (`checks` is read as `unchecked`), not for a load (`unchecked-https`), not for a read that wants only checked content', async () => {
    const registry = registryOf({ [READER]: reports({ identity: `cid:${CID}` }) }, installed)
    const walked = await walk(registry, keyed, READER)
    expect(walked.site.servedFrom?.checks).toBe('unchecked')
    expect(loadedUnderOf({ pointers: [], servedFrom: walked.site.servedFrom })).toBe('unchecked-https')
    const only = await registry.walk('a.eth', [keyed], { order: order(READER), signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, checkedOnly: true }).catch((e: unknown) => e)
    expect(only).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('vouched for no identity') })
  })

  it('is not believed when it does not say so, and names nobody', async () => {
    const walked = await walk(registryOf({ [READER]: reports({ identity: `cid:${CID}` }) }, { [READER]: { type: 'ipfs', name: 'Mynet reader' } }), keyed, READER)
    expect(walked.site.servedFrom).toMatchObject({ checks: 'unchecked' })
    expect(walked.site.servedFrom).not.toHaveProperty('checkedBy')
    expect(walked.site.servedFrom).not.toHaveProperty('keyedBy')
  })

  it('is refused for an identity a record of this type does not allow, as for any record', async () => {
    const error = await walk(registryOf({ [READER]: reports({ identity: `arw:${ARWEAVE_ID}` }) }, installed), keyed, READER).catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('leaves a record that names a DNS name unchecked when the browser read no value, since the choice is then the source\'s, and names the reader whose word it is', async () => {
    const walked = await walk(registryOf({ [READER]: reports({ identity: `cid:${CID}` }) }, installed), typed('ipfs', dnslinkName('example.org')), READER)
    expect(walked.site.servedFrom).toMatchObject({ checks: 'unchecked', keyedBy: { id: READER } })
  })
})

describe('an installed reader that does not say so', () => {
  it('is never verified for IPFS content, and names no reader on an answer nothing checked', async () => {
    const walked = await walk(registryOf({ [READER]: reports({ identity: `cid:${CID}` }) }, { [READER]: { type: 'ipfs', name: 'Mynet reader' } }), ipfsRecord, READER)
    expect(walked.site.servedFrom).toMatchObject({ source: READER, checks: 'unchecked' })
    expect(walked.site.servedFrom).not.toHaveProperty('checkedBy')
  })
})

describe('a source that names the reader whose word its answer rests on', () => {
  const claimed = { checkedBy: { id: 'https://other.example#x', name: 'Someone' } }
  const sources = { [READER]: reports({ identity: `cid:${CID}` }, claimed) }

  it('is not believed: only the walk names a reader, and none for a row that does not say it hashes the content', async () => {
    const walked = await walk(registryOf(sources, { [READER]: { type: 'ipfs', name: 'Mynet reader' } }), ipfsRecord, READER)
    expect(walked.site.servedFrom).not.toHaveProperty('checkedBy')
  })

  it('is not believed for a row that says it hashes the content either: the walk names the row itself', async () => {
    const walked = await walk(registryOf(sources, { [READER]: { type: 'ipfs', name: 'Mynet reader', checksIdentity: true } }), ipfsRecord, READER)
    expect(walked.site.servedFrom).toMatchObject({ checks: 'verified', checkedBy: { id: READER } })
  })
})

describe('a site that holds back sources nothing can check, when what was mounted turns out unchecked', () => {
  const installed: Installed = { [READER]: { type: 'ipfs', name: 'Mynet reader', checksIdentity: true }, [MIRROR]: { type: 'arw', name: 'Arweave mirror' } }
  const walkHeld = async (registry: ProtocolRegistry, record: NameRecord, row: string, held: readonly ('https' | 'http' | 'node')[], readerCounts?: (row: string) => Promise<boolean>) =>
    await registry.walk('a.eth', [record], { order: order(row), signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, holdUnchecked: held, ...(readerCounts !== undefined && { readerCounts }) })
  const arw = typed('arw', arweaveContent(ARWEAVE_ID))
  const keyed = typed('ipfs', ipnsKey('k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'))

  it('is held, for a source that reports no identity and for a record that names a key when no word of its reader counts, whichever row would have served it', async () => {
    const mirror = registryOf({ [MIRROR]: reports(undefined) }, installed)
    await expect(walkHeld(mirror, arw, MIRROR, ['https'], async () => true)).rejects.toBeInstanceOf(SourceHeld)
    const reader = registryOf({ [READER]: reports({ identity: `cid:${CID}` }) }, installed)
    await expect(walkHeld(reader, keyed, READER, ['https'])).rejects.toMatchObject({ row: READER })
    await expect(walkHeld(reader, keyed, READER, ['https'], async () => false)).rejects.toMatchObject({ row: READER })
  })

  it('is not held for a record that names a key, read by a reader that hashes every block and whose word counts, asked about that row', async () => {
    const asked: string[] = []
    const walked = await walkHeld(registryOf({ [READER]: reports({ identity: `cid:${CID}` }) }, installed), keyed, READER, ['https'], async (row) => { asked.push(row); return true })
    expect(walked.site.servedFrom).toMatchObject({ source: READER, checks: 'unchecked', keyedBy: { id: READER } })
    expect(asked).toEqual([READER])
  })

  it('is held all the same for a key read by a reader that does not say it hashes every block, a key a name resolver that proves nothing named, and a DNS name the reader looked up itself', async () => {
    const counts = async (): Promise<boolean> => true
    const source = { [READER]: reports({ identity: `cid:${CID}` }) }
    await expect(walkHeld(registryOf(source, { [READER]: { type: 'ipfs', name: 'Mynet reader' } }), keyed, READER, ['https'], counts)).rejects.toBeInstanceOf(SourceHeld)
    const unproven: NameRecord = { ...keyed, provenance: { ...chain, answeredBy: { id: 'mine', provider: 'My node', proven: false } } as NameRecord['provenance'] }
    await expect(walkHeld(registryOf(source, installed), unproven, READER, ['https', 'node'], counts)).rejects.toBeInstanceOf(SourceHeld)
    await expect(walkHeld(registryOf(source, installed), typed('ipfs', dnslinkName('example.org')), READER, ['https'], counts)).rejects.toBeInstanceOf(SourceHeld)
  })

  it('loads when the mount was checked, when no transport is held, and when only a node is held', async () => {
    const mirror = registryOf({ [MIRROR]: reports(undefined) }, installed)
    expect((await walk(mirror, arw, MIRROR)).site.servedFrom?.checks).toBe('unchecked')
    expect((await walkHeld(mirror, arw, MIRROR, ['node'])).site.servedFrom?.checks).toBe('unchecked')
    const reader = registryOf({ [READER]: reports({ identity: `cid:${CID}` }) }, installed)
    expect((await walkHeld(reader, ipfsRecord, READER, ['https', 'http', 'node'])).site.servedFrom?.checks).toBe('verified')
  })
})
