import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { NO_CHOICE } from '../load-choice-of.js'
import { FAILURE_TTL_MS, SITE_TTL_MS, STALE_SERVE_MS } from '../sites.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

// A read the shell makes for itself, with no page behind it (`unspaced`), is served what a site's entry holds and mounts in no space otherwise:
// it never starts a mount under the site's space, never re-proves the site's record there, and leaves no failure under the site's key.

const P = 'https://top.example'
const CID_A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID_A), provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID_A}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

/** A name that proves, whose proof can be made to fail, and the partition each mount was asked for in order (`undefined` is a mount in no space). */
function rig () {
  const state = { down: false, resolved: 0 }
  const mounted: Array<string | undefined> = []
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => { state.resolved++; if (state.down) throw new Error('down'); return [record] } }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async (_name, _records, _signal, partition) => { mounted.push(partition); return site } }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
  const clock = { now: 0 }
  const sites = sitesOf(registry, () => clock.now)
  /** `Sites.get` as the server calls it for a read the shell made for itself. */
  const own = async (host: string, retry = false) => await sites.get(host, P, retry, false, NO_CHOICE, undefined, undefined, undefined, true)
  return { sites, clock, state, mounted, own }
}

describe('Sites.get for a read the shell makes for itself', () => {
  it('serves a good record whose entry has expired, and starts no mount and no re-prove under the site\'s space', async () => {
    const { sites, clock, state, mounted, own } = rig()
    const kept = await sites.get('a.eth', P)
    expect(mounted).toEqual([P])

    clock.now = SITE_TTL_MS + 1
    expect(await own('a.eth')).toBe(kept)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mounted).toEqual([P])
    expect(state.resolved).toBe(1)
  })

  it('leaves the re-prove to a page: the same stale record read for a page starts one in the site\'s space', async () => {
    const { sites, clock, mounted } = rig()
    await sites.get('a.eth', P)
    clock.now = SITE_TTL_MS + 1
    await sites.get('a.eth', P)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mounted).toEqual([P, P])
  })

  it('serves a fresh entry it joins, and mounts nothing', async () => {
    const { sites, mounted, own } = rig()
    const kept = await sites.get('a.eth', P)
    expect(await own('a.eth')).toBe(kept)
    expect(mounted).toEqual([P])
  })

  it('mounts a record too old to serve in no space, never in the site\'s', async () => {
    const { sites, clock, mounted, own } = rig()
    await sites.get('a.eth', P)

    clock.now = STALE_SERVE_MS + 1
    await own('a.eth')
    expect(mounted).toEqual([P, undefined])
  })

  it('remembers no failure under the site\'s key when the mount of a record too old to serve fails: the next page load is not refused for it', async () => {
    const { sites, clock, state, mounted, own } = rig()
    await sites.get('a.eth', P)

    clock.now = STALE_SERVE_MS + 1
    state.down = true
    await expect(own('a.eth')).rejects.toThrow('down')
    await expect(own('a.eth', true)).rejects.toThrow('down')
    expect(mounted).toEqual([P])

    // The proof comes back: a page of the site, within the window a failure under its key would have held it, is asked afresh and answered.
    state.down = false
    clock.now += Math.floor(FAILURE_TTL_MS / 2)
    expect(await sites.get('a.eth', P)).toMatchObject({ mountedAt: clock.now })
    expect(mounted).toEqual([P, P])
  })

  it('mounts a site it holds nothing of in no space, once each time and keeping nothing', async () => {
    const { sites, mounted, own } = rig()
    await own('a.eth')
    await own('a.eth')
    expect(mounted).toEqual([undefined, undefined])
    expect(await sites.current('a.eth', P)).toBeUndefined()
  })
})
