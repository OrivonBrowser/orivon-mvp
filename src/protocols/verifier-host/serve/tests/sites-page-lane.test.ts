import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver, ResolveOptions } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { MAX_CONCURRENT_MOUNTS, PAGE_MOUNT_ROOM } from '../sites.js'
import type { Sites } from '../sites.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const P = 'https://top.example'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }
/** The places for mounts that are not for a page the person opened. */
const OTHER_PLACES = MAX_CONCURRENT_MOUNTS - PAGE_MOUNT_ROOM

interface Rig {
  readonly sites: Sites
  /** What each resolution was handed, in the order the names reached the resolver. */
  readonly seen: Array<{ readonly name: string, readonly options: ResolveOptions | undefined }>
  /** Lets every name that waits go on. */
  release: () => void
}

/** A resolver that answers at once, except for names that start with `slow-`, which wait until `release`. */
function rig (timeoutMs = 60_000): Rig {
  const seen: Rig['seen'] = []
  let release: () => void = () => {}
  const released = new Promise<void>((resolve) => { release = resolve })
  const resolver: NameResolver = {
    id: 'stub',
    namespaces: ['.eth'],
    resolve: async (name, _signal, _report, options) => {
      seen.push({ name, options })
      if (name.startsWith('slow-')) await released
      return [record]
    }
  }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
  return { sites: sitesOf(registry, Date.now, timeoutMs), seen, release: () => { release() } }
}

const flush = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
const names = (r: Rig): string[] => r.seen.map((each) => each.name)

afterEach(() => { vi.useRealTimers() })

describe('the mount of a page the person asked to open', () => {
  it('hands the resolver the lane, and a mount for anything else hands it none', async () => {
    const r = rig()
    await r.sites.get('page.eth', P, false, true, undefined, undefined, 'page')
    await r.sites.get('file.eth', P)
    expect(r.seen).toEqual([{ name: 'page.eth', options: { lane: 'page' } }, { name: 'file.eth', options: undefined }])
  })

  it('hands the resolver the lane for the loader\'s first look at a name, which reads where the name points before the document is asked for', async () => {
    const r = rig()
    await r.sites.latest('page.eth', P, false, undefined, 'page')
    await r.sites.latest('file.eth', P)
    await r.sites.latest('bare.eth', undefined, false, undefined, 'page')
    expect(r.seen).toEqual([{ name: 'page.eth', options: { lane: 'page' } }, { name: 'file.eth', options: undefined }, { name: 'bare.eth', options: { lane: 'page' } }])
  })

  it('keeps the lane it started with for a request that joins a mount which holds its place: the resolver is asked once', async () => {
    const r = rig()
    const first = r.sites.get('page.eth', P, false, true, undefined, undefined, 'page')
    const second = r.sites.get('page.eth', P)
    await Promise.all([first, second])
    expect(r.seen).toEqual([{ name: 'page.eth', options: { lane: 'page' } }])
  })

  it('proves its name while the other mounts hold every place they may, however many more wait', async () => {
    vi.useFakeTimers()
    const r = rig()
    const others = Array.from({ length: OTHER_PLACES + 5 }, (_, index) => r.sites.get(`slow-${String(index)}.eth`, P).catch(() => undefined))
    await flush()
    expect(names(r)).toHaveLength(OTHER_PLACES)
    const page = r.sites.get('page.eth', P, false, true, undefined, undefined, 'page')
    await flush()
    expect(names(r)).toContain('page.eth')
    await page
    r.release()
    await Promise.all(others)
  })

  it('has the same wait as before when the lane is not named: a mount of any other kind waits for a place the lane keeps', async () => {
    vi.useFakeTimers()
    const r = rig()
    const others = Array.from({ length: OTHER_PLACES }, (_, index) => r.sites.get(`slow-${String(index)}.eth`, P).catch(() => undefined))
    await flush()
    const waiting = r.sites.get('late.eth', P)
    await flush()
    expect(names(r)).not.toContain('late.eth')
    r.release()
    await waiting
    expect(names(r)).toContain('late.eth')
    await Promise.all(others)
  })

  it('takes over a mount that still waits for a place of the other mounts when a page asks for the same name, and asks the resolver as a page', async () => {
    vi.useFakeTimers()
    const r = rig()
    const others = Array.from({ length: OTHER_PLACES }, (_, index) => r.sites.get(`slow-${String(index)}.eth`, P).catch(() => undefined))
    await flush()
    const read = r.sites.get('page.eth', P)
    await flush()
    expect(names(r)).not.toContain('page.eth')
    const page = r.sites.get('page.eth', P, false, true, undefined, undefined, 'page')
    await flush()
    expect(r.seen.filter((each) => each.name === 'page.eth')).toEqual([{ name: 'page.eth', options: { lane: 'page' } }])
    expect((await Promise.all([read, page]))[0]).toBe(await page)
    r.release()
    await Promise.all(others)
  })

  it('leaves a mount that waits for a place of the others waiting when the request that joins it is not for a page', async () => {
    vi.useFakeTimers()
    const r = rig()
    const others = Array.from({ length: OTHER_PLACES }, (_, index) => r.sites.get(`slow-${String(index)}.eth`, P).catch(() => undefined))
    await flush()
    const first = r.sites.get('late.eth', P)
    const second = r.sites.get('late.eth', P, false, true)
    await flush()
    expect(names(r)).not.toContain('late.eth')
    r.release()
    await Promise.all([first, second])
    await Promise.all(others)
  })

  it('may take any of the places, so pages the person opened are held to MAX_CONCURRENT_MOUNTS and no more', async () => {
    vi.useFakeTimers()
    const r = rig()
    const pages = Array.from({ length: MAX_CONCURRENT_MOUNTS + 2 }, (_, index) => r.sites.get(`slow-${String(index)}.eth`, P, false, true, undefined, undefined, 'page').catch(() => undefined))
    await flush()
    expect(names(r)).toHaveLength(MAX_CONCURRENT_MOUNTS)
    r.release()
    await Promise.all(pages)
    expect(names(r)).toHaveLength(MAX_CONCURRENT_MOUNTS + 2)
  })
})
