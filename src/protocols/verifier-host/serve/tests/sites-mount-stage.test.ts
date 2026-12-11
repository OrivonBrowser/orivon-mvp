import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { MAX_CONCURRENT_MOUNTS, PAGE_MOUNT_ROOM } from '../sites.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const P = 'https://top.example'
/** A CID an IPFS source may report: the walk refuses a report of any other shape. */
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

function registry (resolve: () => Promise<NameRecord[]>): ProtocolRegistry {
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => await resolve() }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
  return new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
}

describe('a mount that runs out of time says where it was, and not which name', () => {
  const hanging = (): Promise<never> => new Promise<never>(() => {})
  const lines = (spy: { mock: { calls: unknown[][] } }): string[] => spy.mock.calls.map((call) => String(call[0]))
  afterEach(() => { vi.restoreAllMocks() })

  it('names proving the name, when the name never resolves', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = registry(hanging)
    await expect(sitesOf(r, Date.now, 50).get('slow.eth', P)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(lines(spy)).toEqual(['[verifier] a name was not verified within 0.05 s while proving the name'])
  })

  it('names loading its content, when the gatherer never finishes mounting', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
    const gatherer: DataGatherer = { id: 'slow', supports: () => true, mount: hanging }
    const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
    await expect(sitesOf(r, Date.now, 50).get('slow.eth', P)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(lines(spy)).toEqual(['[verifier] a name was not verified within 0.05 s while loading its content'])
  })

  it('names waiting for a free slot, for a name queued behind a full set of mounts', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = registry(hanging)
    const sites = sitesOf(r, Date.now, 50)
    const proving = MAX_CONCURRENT_MOUNTS - PAGE_MOUNT_ROOM
    const names = Array.from({ length: proving + 1 }, (_, i) => `n${String(i)}.eth`)
    await Promise.allSettled(names.map(async (name) => await sites.get(name, P)))
    const said = lines(spy)
    expect(said.filter((line) => line.endsWith('while proving the name'))).toHaveLength(proving)
    expect(said.filter((line) => line.endsWith('while waiting for a free slot'))).toEqual(['[verifier] a name was not verified within 0.05 s while waiting for a free slot'])
    expect(said.join(' ')).not.toMatch(/\.eth/)
  })
})
