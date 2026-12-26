// A typed DNS name of a scheme an integration claims is the records its values are: one per usable DNSLink value, in the order the values sort, and the name's DDOC record after them.
// The walk tries each value through the person's rows, so a value nobody serves is passed over for the next, as a name's records are.
import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { setMode } from '../../../resolution/load-order.js'
import { ResolutionError, SourceHeld } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite } from '../../../resolution/providers.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, asHashingIpfsRow, asIpfsRow } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { Sites } from '../sites.js'
import type { DnsRecordsOf } from '../scheme-mount.js'
import { dnslinkName } from '../../../resolution/tests/content-pointers.test-helpers.js'

const CLAIM: SchemeClaim = { scheme: 'dnsproto', identity: 'ipfs', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }
const HOST = 'docs-example.dnsproto.orivon'
const value = (target: string, index: number): NameRecord => ({
  type: index === 0 ? 'contenthash' : 'ipfs',
  key: 'dnslink',
  pointer: dnslinkName('docs.example', target),
  provenance: { via: 'address' }
})
const ddoc: NameRecord = { type: 'ddoc', key: 'ddoc-txt', pointer: { kind: 'ddoc-root', bundleHash: `sha256:${'ab'.repeat(32)}` }, provenance: { via: 'dns', domain: 'docs.example' } }
const cids = (await Promise.all(['one', 'two', 'three'].map(async (word) => CID.createV1(0x55, await sha256.digest(new TextEncoder().encode(word))).toString()))).sort()
/** The three values of a name, in the order they sort. */
const CIDS = { a: `/ipfs/${cids[0] as string}`, b: `/ipfs/${cids[1] as string}`, c: `/ipfs/${cids[2] as string}` }

/** A row that serves the values it is not told to refuse, and writes down each record it is asked to load, in order. */
function harness (values: readonly string[], unserved: readonly string[] = [], read?: DnsRecordsOf, identified = true) {
  const asked: string[] = []
  const looked: { domain: string, scheme: string }[] = []
  const gatherer: DataGatherer = {
    id: 'rows',
    supports: (records) => records.some((record) => record.pointer.kind === 'dnslink'),
    async mount (_name, records): Promise<MountedSite> {
      const target = records[0]?.pointer.kind === 'dnslink' ? records[0].pointer.target as string : ''
      asked.push(target)
      if (unserved.includes(target)) throw new ResolutionError('unavailable', `no source served ${target}`)
      return { gatherer: 'rows', root: identified ? { identity: `cid:${target.slice('/ipfs/'.length)}` } : undefined, pointers: identified ? [{ step: 'dnslink' as const, domain: 'docs.example', target }] : [], open: async () => { throw new Error('not read here') }, ddoc: () => ({ status: 'unchecked', refusals: [] }) }
    }
  }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [], sources: [{ row: GATEWAYS_ROW_ID, gatherer, ...(identified ? asHashingIpfsRow(GATEWAYS_ROW_ID) : asIpfsRow(GATEWAYS_ROW_ID)) }] })])
  registry.addresses.claimSchemes([CLAIM])
  const dns: DnsRecordsOf = read ?? (async (domain, _signal, scheme) => {
    looked.push({ domain, scheme })
    return [...values.map(value), ddoc]
  })
  const order = setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'on')
  const sites = new Sites(registry, Date.now, 5_000, undefined, undefined, undefined, order, undefined, undefined, undefined, { mount: async () => { throw new Error('a DNS name is walked, never mounted by the scheme') } }, undefined, dns)
  return { sites, asked, looked }
}

describe('a typed DNS name of a claimed scheme', () => {
  it('is held for a site that holds grants when nothing checked what was mounted, and loads when something did', async () => {
    const hold = { crossCheck: false, holdUnchecked: ['https'] as const }
    const load = async (identified: boolean) => await harness([CIDS.a], [], undefined, identified).sites.get(HOST, `https://${HOST}`, false, false, hold)
    await expect(load(false)).rejects.toBeInstanceOf(SourceHeld)
    await expect(load(true)).resolves.toBeDefined()
  })

  it('is read once for the domain and the scheme, and each of its values is a record the walk tries in the order the values sort', async () => {
    const { sites, asked, looked } = harness([CIDS.a, CIDS.b, CIDS.c], [CIDS.a, CIDS.b])
    const mounted = await sites.get(HOST, 'https://page.example')
    expect(looked).toEqual([{ domain: 'docs.example', scheme: 'dnsproto' }])
    expect(asked).toEqual([CIDS.a, CIDS.b, CIDS.c])
    expect(mounted.site.root).toEqual({ identity: `cid:${CIDS.c.slice('/ipfs/'.length)}` })
  })

  it('takes the first value that serves, and asks nothing of the ones after it', async () => {
    const { sites, asked } = harness([CIDS.a, CIDS.b])
    const mounted = await sites.get(HOST, 'https://page.example')
    expect(asked).toEqual([CIDS.a])
    expect(mounted.site.root).toEqual({ identity: `cid:${CIDS.a.slice('/ipfs/'.length)}` })
  })

  it('loads a name with one value as it always did', async () => {
    const { sites, asked } = harness([CIDS.b])
    expect((await sites.get(HOST, 'https://page.example')).site.root).toEqual({ identity: `cid:${CIDS.b.slice('/ipfs/'.length)}` })
    expect(asked).toEqual([CIDS.b])
  })

  it('says why the first value was passed over once the next serves', async () => {
    const { sites } = harness([CIDS.a, CIDS.b], [CIDS.a])
    const mounted = await sites.get(HOST, 'https://page.example')
    expect(mounted.site.servedFrom?.failed).toEqual([expect.objectContaining({ failure: 'unavailable', message: `no source served ${CIDS.a}` })])
  })

  it('fails as the lookup says when the name publishes no value, and asks no row', async () => {
    const { sites, asked } = harness([], [], async () => { throw new ResolutionError('not-found', 'docs.example publishes no DNSLink') })
    await expect(sites.get(HOST, 'https://page.example')).rejects.toMatchObject({ failure: 'not-found', message: 'docs.example publishes no DNSLink' })
    expect(asked).toEqual([])
  })

  it('is one record with no value, for the row to read itself, in a table that reads no DNS name', async () => {
    const asked: NameRecord[][] = []
    const gatherer: DataGatherer = { id: 'rows', supports: () => true, mount: async (_name, records) => { asked.push([...records]); throw new ResolutionError('unavailable', 'stop here') } }
    const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [], sources: [{ row: GATEWAYS_ROW_ID, gatherer, ...asIpfsRow(GATEWAYS_ROW_ID) }] })])
    registry.addresses.claimSchemes([CLAIM])
    const sites = new Sites(registry, Date.now, 5_000, undefined, undefined, undefined, setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'on'), undefined, undefined, undefined, { mount: async () => { throw new Error('never mounted by the scheme') } })
    await expect(sites.get(HOST, 'https://page.example')).rejects.toBeDefined()
    expect(asked.map((records) => records.map((record) => record.pointer))).toEqual([[dnslinkName('docs.example')]])
  })
})
