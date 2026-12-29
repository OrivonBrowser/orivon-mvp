// The observer of a mount is told which row loads a host, before that row has mounted anything; a mount the deadline ended tells it nothing.
import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { setMode } from '../../../resolution/load-order.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const P = 'https://top.example'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }
const found: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
const GATEWAYS_ON = setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'on')

describe('the observer of a mount', () => {
  it('is told before the row has mounted anything, so a mount that never settles still reports', async () => {
    const gatherer: DataGatherer = { id: 'slow', supports: () => true, mount: async () => await new Promise<MountedSite>(() => {}) }
    const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [found], sources: [rowOf(gatherer)] })])
    const seen: string[] = []
    const sites = sitesOf(r, Date.now, 50, (host, chosen) => { seen.push(`${host} ${chosen ?? 'no row'}`) })
    await expect(sites.get('a.eth', P)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(seen).toEqual([`a.eth ${NODE_ROW_ID}`])
  })

  it('is told of each row tried, in order, when one fails and the next takes over', async () => {
    const failing: DataGatherer = { id: 'first', supports: () => true, mount: async () => { throw new ResolutionError('unavailable', 'down') } }
    const working: DataGatherer = { id: 'second', supports: () => true, mount: async () => site }
    const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [found], sources: [rowOf(failing), rowOf(working, GATEWAYS_ROW_ID)] })])
    const seen: string[] = []
    await sitesOf(r, Date.now, 50, (host, chosen) => { seen.push(`${host} ${chosen ?? 'no row'}`) }, () => false, () => false, GATEWAYS_ON).get('a.eth', P)
    expect(seen).toEqual([`a.eth ${NODE_ROW_ID}`, `a.eth ${GATEWAYS_ROW_ID}`])
  })

  it('is told nothing when the deadline ends the proof of the name: no records were found missing, so what the name is shown under stays', async () => {
    const waits: NameResolver = {
      id: 'stub',
      namespaces: ['.eth'],
      resolve: async (_name, signal) => await new Promise<NameRecord[]>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }) })
    }
    const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
    const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [waits], sources: [rowOf(gatherer)] })])
    const seen: string[] = []
    await expect(sitesOf(r, Date.now, 50, (host, chosen) => { seen.push(`${host} ${chosen ?? 'no row'}`) }).get('a.eth', P)).rejects.toBeInstanceOf(ResolutionError)
    // The resolver's own refusal reaches the mount after the deadline's, so give it the time to.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(seen).toEqual([])
  })
})
