import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResolutionError, SourceOffered } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { setMode } from '../../../resolution/load-order.js'
import type { LoadRow } from '../../../resolution/load-order.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { referenceCid } from '../../../../packages/swarm/library/reference.js'
import { FAILURE_TTL_MS, MAX_CONCURRENT_CODE_MOUNTS, MAX_CONCURRENT_MOUNTS, MAX_MOUNTS_PER_PRINCIPAL, MAX_SITES, PAGE_MOUNT_ROOM, SITE_TTL_MS, STALE_SERVE_MS, Sites, failedLoadingContent, timedOutLoadingContent } from '../sites.js'
import { bytesArrived, whileNodeStarts } from '../../mount-progress.js'

/** The mounts that serve anything but a page the person opened may prove at once: the rest of `MAX_CONCURRENT_MOUNTS` is kept for that page. */
const OTHER_MOUNTS = MAX_CONCURRENT_MOUNTS - PAGE_MOUNT_ROOM
/** The same, in the table a principal's reads are made in. */
const OTHER_CODE_MOUNTS = MAX_CONCURRENT_CODE_MOUNTS - PAGE_MOUNT_ROOM
import { mustRemount } from '../site-facts.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { SWARM_ROW, WITH_SWARM, rowOf, sitesOf, swarmRowOf } from './ipfs-row.test-helpers.js'
import { NOT_CONTENT, cidOf, ipfsContent, swarmContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const P = 'https://top.example'
/** Two CIDs of each kind that a source of that kind may report: the walk refuses a report of any other shape. */
const CID_A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const CID_B = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
const SWARM_A = referenceCid('ca6357a08e317d15ec560fef34e4c45f8f19f01c372aa70f169edb7a2c9e5d5e')
const SWARM_B = referenceCid('ab'.repeat(32))
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID_A), provenance: { via: 'fixture' } }
const GATEWAYS_ON = setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'on')
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID_A}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

function registry (resolve: () => Promise<NameRecord[]>): { registry: ProtocolRegistry, calls: { n: number } } {
  const calls = { n: 0 }
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => { calls.n++; return await resolve() } }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
  return { registry: new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]), calls }
}

describe('Sites', () => {
  it('mounts a host once while it is fresh, and again once it is stale', async () => {
    const clock = { now: 0 }
    const { registry: r, calls } = registry(async () => [record])
    const sites = sitesOf(r, () => clock.now)
    await sites.get('a.eth', P)
    await sites.get('a.eth', P)
    expect(calls.n).toBe(1)
    clock.now = SITE_TTL_MS + 1
    await sites.get('a.eth', P)
    expect(calls.n).toBe(2)
  })

  it('tells the observer which row is chosen, and a throwing observer does not fail the mount', async () => {
    const { registry: r } = registry(async () => [record])
    const seen: string[] = []
    const sites = sitesOf(r, Date.now, 50, (host, row) => { seen.push(`${host} ${row ?? 'no row'}`); throw new Error('observer bug') })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await sites.get('a.eth', P)).site).toMatchObject({ root: site.root, servedFrom: { source: NODE_ROW_ID } })
    expect(seen).toEqual([`a.eth ${NODE_ROW_ID}`])
    errors.mockRestore()
  })

  it('tells the observer that no row is tried when the name has no records, once for each load that finds none, and a throwing observer does not change the failure', async () => {
    const seen: string[] = []
    const found = { current: false }
    const { registry: r } = registry(async () => {
      if (!found.current) throw new ResolutionError('not-found', 'no such name')
      return [record]
    })
    const sites = sitesOf(r, Date.now, 50, (host, row) => { seen.push(`${host} ${row ?? 'no row'}`); throw new Error('observer bug') })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(sites.get('a.eth', P)).rejects.toMatchObject({ failure: 'not-found' })
    found.current = true
    await sites.get('b.eth', P)
    expect(seen).toEqual(['a.eth no row', `b.eth ${NODE_ROW_ID}`])
    errors.mockRestore()
  })

  it('tells the observer no row for a name that does not resolve, and nothing for one whose records no row can load', async () => {
    const unsupported: NameRecord = { type: 'contenthash', pointer: { kind: 'unsupported', protocol: 'odd' }, provenance: { via: 'fixture' } }
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async (name) => name === 'none.eth' ? [] : [unsupported] }
    const picky: DataGatherer = { id: 'picky', supports: () => true, mount: async () => site }
    const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(picky)] })])
    const seen: string[] = []
    const sites = sitesOf(r, Date.now, 50, (host, chosen) => { seen.push(`${host} ${chosen ?? 'no row'}`) })
    await expect(sites.get('a.eth', P)).rejects.toMatchObject({ failure: 'unsupported' })
    expect(seen).toEqual([])
    await expect(sites.get('none.eth', P)).rejects.toMatchObject({ failure: 'not-found' })
    expect(seen).toEqual(['none.eth no row'])
  })

  it('gives up on a mount that takes too long, as unavailable', async () => {
    const { registry: r } = registry(async () => await new Promise<NameRecord[]>(() => {}))
    await expect(sitesOf(r, Date.now, 50).get('slow.eth', P)).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringMatching(/within 0.05 s/) })
  })

  it('reads the wait for a mount when the mount starts, so a route that has grown more patient is waited on for longer', async () => {
    const { registry: r } = registry(async () => await new Promise<NameRecord[]>(() => {}))
    let wait = 30
    const sites = sitesOf(r, Date.now, () => wait)
    await expect(sites.get('slow.eth', P)).rejects.toMatchObject({ message: expect.stringMatching(/within 0.03 s/) })
    wait = 60
    await expect(sites.get('slow.eth', 'https://other')).rejects.toMatchObject({ message: expect.stringMatching(/within 0.06 s/) })
  })

  it('has nothing current for a host it never mounted, or one whose mount failed', async () => {
    const { registry: r } = registry(async () => { throw new Error('down') })
    const sites = sitesOf(r)
    expect(await sites.current('a.eth', P)).toBeUndefined()
    await sites.get('a.eth', P).catch(() => {})
    expect(await sites.current('a.eth', P)).toBeUndefined()
  })

  it('keeps at most its cap of names, dropping the least recently used first', async () => {
    const { registry: r } = registry(async () => [record])
    const sites = sitesOf(r)
    await sites.get('first.eth', P)
    for (let i = 0; i < MAX_SITES; i++) {
      await sites.get(`n${String(i)}.eth`, P)
      if (i === 0) await sites.get('first.eth', P)
    }
    expect(await sites.current('first.eth', P)).toBeDefined()
    expect(await sites.current('n0.eth', P)).toBeUndefined()
    expect(await sites.current(`n${String(MAX_SITES - 1)}.eth`, P)).toBeDefined()
  })

  it('forgets a failure once it has expired, rather than keeping it', async () => {
    const clock = { now: 0 }
    const { registry: r, calls } = registry(async () => { throw new Error('down') })
    const sites = sitesOf(r, () => clock.now)
    await sites.get('gone.eth', P).catch(() => {})
    clock.now = FAILURE_TTL_MS + 1
    await sites.get('other.eth', P).catch(() => {})
    expect((sites as unknown as { entries: Map<string, unknown> }).entries.has('gone.eth')).toBe(false)
    expect(calls.n).toBe(2)
  })

  it('remembers a failure for a request that is not a person\'s own, and tries again for one that is', async () => {
    const clock = { now: 0 }
    let up = false
    const { registry: r, calls } = registry(async () => { if (!up) throw new Error('down'); return [record] })
    const sites = sitesOf(r, () => clock.now)
    await expect(sites.get('flaky.eth', P)).rejects.toMatchObject({ failure: 'unavailable' })
    await expect(sites.get('flaky.eth', P)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(calls.n).toBe(1)
    up = true
    await expect(sites.get('flaky.eth', P)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(calls.n).toBe(1)
    expect((await sites.get('flaky.eth', P, true)).site).toMatchObject({ root: site.root, servedFrom: { source: NODE_ROW_ID } })
    expect(calls.n).toBe(2)
    expect((await sites.get('flaky.eth', P)).site).toMatchObject({ root: site.root, servedFrom: { source: NODE_ROW_ID } })
    expect(calls.n).toBe(2)
  })

  it('joins a mount that is still running for a person\'s own request, never restarts it', async () => {
    let release: () => void = () => {}
    const { registry: r, calls } = registry(async () => { await new Promise<void>((resolve) => { release = resolve }); return [record] })
    const sites = sitesOf(r)
    const first = sites.get('slow.eth', P)
    const again = sites.get('slow.eth', P, true)
    await new Promise((resolve) => setTimeout(resolve, 5))
    release()
    await Promise.all([first, again])
    expect(calls.n).toBe(1)
  })

  it('proves only a few names at once, and the rest wait their turn', async () => {
    let running = 0
    let peak = 0
    const { registry: r } = registry(async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, 10))
      running--
      return [record]
    })
    const sites = sitesOf(r)
    await Promise.all(Array.from({ length: MAX_CONCURRENT_MOUNTS * 3 }, async (_, i) => await sites.get(`c${String(i)}.eth`, P)))
    expect(peak).toBe(OTHER_MOUNTS)
  })

  it('mounts a name once per partition, and never answers one partition from another', async () => {
    const { registry: r, calls } = registry(async () => [record])
    const sites = sitesOf(r)
    await sites.get('a.eth', 'https://one.example')
    expect(await sites.current('a.eth', 'https://two.example')).toBeUndefined()
    await sites.get('a.eth', 'https://two.example')
    await sites.get('a.eth', 'https://one.example')
    expect(calls.n).toBe(2)
  })

  it('mounts a request with no partition every time, and keeps none of those mounts', async () => {
    const { registry: r, calls } = registry(async () => [record])
    const sites = sitesOf(r)
    await sites.get('kept.eth', P)
    for (let i = 0; i < MAX_SITES + 5; i++) await sites.get('loose.eth', undefined)
    expect(calls.n).toBe(MAX_SITES + 6)
    expect(await sites.current('kept.eth', P)).toBeDefined()
  })
})

/** A registry whose resolve behaviour can be swapped mid-test, for the
 * stale-while-revalidate scenarios below (success, then failure, then
 * success again, all against the SAME name). */
function switchableRegistry (): { registry: ProtocolRegistry, resolve: { current: () => Promise<NameRecord[]> }, calls: { n: number } } {
  const calls = { n: 0 }
  const resolve = { current: async () => [record] }
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => { calls.n++; return await resolve.current() } }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
  return { registry: new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]), resolve, calls }
}

describe('Sites -- stale-while-revalidate', () => {
  it('serves the last good record past SITE_TTL_MS, without waiting on a re-prove', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve, calls } = switchableRegistry()
    const sites = sitesOf(r, () => clock.now)
    await sites.get('a.eth', P)
    expect(calls.n).toBe(1)

    clock.now = SITE_TTL_MS + 1
    resolve.current = async () => await new Promise(() => {}) // a re-prove that never settles during this test
    const record2 = await sites.get('a.eth', P)
    expect(record2).toBeDefined() // returned immediately, not hung waiting on the never-settling re-prove
    expect(calls.n).toBe(2) // the re-prove was still started, just not waited on
  })

  it('a successful revalidation replaces the served record and resets the TTL', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve, calls } = switchableRegistry()
    const sites = sitesOf(r, () => clock.now)
    await sites.get('a.eth', P)

    clock.now = SITE_TTL_MS + 1
    let resolveRevalidation!: () => void
    resolve.current = async () => await new Promise<NameRecord[]>((resolve) => { resolveRevalidation = () => { resolve([record]) } })
    await sites.get('a.eth', P) // starts the revalidation, serves stale
    resolveRevalidation()
    await new Promise((resolve) => setTimeout(resolve, 0)) // let the revalidation's own .then() run

    clock.now = SITE_TTL_MS + 1 // still within a FRESH window relative to the just-completed revalidation
    resolve.current = async () => { throw new Error('must not be called -- should be fresh again') }
    await sites.get('a.eth', P)
    expect(calls.n).toBe(2) // no third resolve: the revalidated mount is fresh
  })

  it('a burst of stale requests starts exactly one revalidation, not one each', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve, calls } = switchableRegistry()
    const sites = sitesOf(r, () => clock.now)
    await sites.get('a.eth', P)

    clock.now = SITE_TTL_MS + 1
    resolve.current = async () => await new Promise(() => {})
    await Promise.all(Array.from({ length: 5 }, async () => await sites.get('a.eth', P)))
    expect(calls.n).toBe(2) // the first mount, plus exactly one revalidation
  })

  it('a failed revalidation keeps the old good record, and paces the next attempt', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve, calls } = switchableRegistry()
    const sites = sitesOf(r, () => clock.now)
    const first = await sites.get('a.eth', P)

    clock.now = SITE_TTL_MS + 1
    resolve.current = async () => { throw new Error('down') }
    const stale = await sites.get('a.eth', P)
    expect(stale).toEqual(first) // the old good record, not a throw
    await new Promise((resolve) => setTimeout(resolve, 0)) // let the failed revalidation's own .then() run
    expect(calls.n).toBe(2)

    // Immediately after: still paced, no second revalidation attempt yet.
    await sites.get('a.eth', P)
    expect(calls.n).toBe(2)

    clock.now = SITE_TTL_MS + 1 + FAILURE_TTL_MS + 1
    resolve.current = async () => [record]
    await sites.get('a.eth', P)
    expect(calls.n).toBe(3)
  })

  describe('a revalidation that lands somewhere else than the open document came from', () => {
    const swarmRecord: NameRecord = { type: 'bzz', key: 'content.bzz', pointer: swarmContent(SWARM_B), provenance: { via: 'fixture' } }
    const NODE_FIRST = { from: NODE_ROW_ID, crossCheck: false }

    function movable () {
      const clock = { now: 0 }
      const mounts = { node: true }
      const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record, swarmRecord] }
      const node: DataGatherer = { id: 'node', supports: () => true, mount: async () => { if (!mounts.node) throw new ResolutionError('unavailable', 'the node did not answer'); return site } }
      const swarm: DataGatherer = { id: 'swarm', supports: () => true, mount: async () => ({ ...site, root: { identity: `cid:${SWARM_B}` } }) }
      const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(node), swarmRowOf(swarm)] })])
      return { clock, mounts, sites: sitesOf(r, () => clock.now, undefined, undefined, undefined, undefined, WITH_SWARM) }
    }

    /** A request past the TTL, which serves the last mount and re-proves in the background; waits for that re-prove to end. */
    async function revalidated (sites: Sites, choice?: { from: string, crossCheck: boolean }): Promise<void> {
      await sites.get('a.eth', P, false, false, choice)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    it("leaves what the page shows as it was: current() keeps naming the row and root the open document was served from", async () => {
      const { clock, mounts, sites } = movable()
      const first = await sites.get('a.eth', P, false, true)
      expect(first.site.servedFrom?.source).toBe(NODE_ROW_ID)
      clock.now = SITE_TTL_MS + 1
      mounts.node = false
      await revalidated(sites)
      const shown = await sites.current('a.eth', P)
      expect(shown).toBe(first)
      expect(shown?.site.servedFrom?.source).toBe(NODE_ROW_ID)
      expect((await sites.get('a.eth', P)).site.servedFrom?.source).toBe(NODE_ROW_ID)
    })

    it('takes the new mount for the next page load the person starts, and shows it from then on', async () => {
      const { clock, mounts, sites } = movable()
      await sites.get('a.eth', P, false, true)
      clock.now = SITE_TTL_MS + 1
      mounts.node = false
      await revalidated(sites)
      const reloaded = await sites.get('a.eth', P, false, true)
      expect(reloaded.site.servedFrom?.source).toBe(SWARM_ROW)
      expect((await sites.current('a.eth', P))?.site.servedFrom?.source).toBe(SWARM_ROW)
    })

    it('tells a reader that asks where the name points now, while the open document goes on describing what it runs', async () => {
      const { clock, mounts, sites } = movable()
      const first = await sites.get('a.eth', P, false, true)
      clock.now = SITE_TTL_MS + 1
      mounts.node = false
      await revalidated(sites)
      expect((await sites.latest('a.eth', P)).site.servedFrom?.source).toBe(SWARM_ROW)
      expect((await sites.get('a.eth', P))).toBe(first)
      expect(await sites.current('a.eth', P)).toBe(first)
    })

    it('refuses a request past the stale window that would swap in other content, and keeps naming the open document', async () => {
      const { clock, mounts, sites } = movable()
      const first = await sites.get('a.eth', P, false, true)
      clock.now = STALE_SERVE_MS + 1
      mounts.node = false
      await expect(sites.get('a.eth', P)).rejects.toThrow('now loads from other content')
      expect(await sites.current('a.eth', P)).not.toBeDefined()
      expect((await sites.latest('a.eth', P)).site.servedFrom?.source).toBe(SWARM_ROW)
      expect(first.site.servedFrom?.source).toBe(NODE_ROW_ID)
    })

    it('answers a reader that asks where the name points with what `get` gives, when nothing has moved', async () => {
      const { sites } = movable()
      const first = await sites.get('a.eth', P, false, true)
      expect(await sites.latest('a.eth', P)).toBe(first)
      expect((await sites.latest('a.eth', undefined)).site.servedFrom?.source).toBe(NODE_ROW_ID)
    })

    it('does not re-prove on every request while it waits for that load', async () => {
      const { clock, mounts, sites } = movable()
      await sites.get('a.eth', P, false, true)
      clock.now = SITE_TTL_MS + 1
      mounts.node = false
      await revalidated(sites)
      const mounted = vi.spyOn(sites as unknown as { mount: () => unknown }, 'mount')
      for (let i = 0; i < 5; i++) await sites.get('a.eth', P)
      expect(mounted).not.toHaveBeenCalled()
    })

    it('swaps in a revalidation that lands on the same row and root, and one that comes back to it clears the wait', async () => {
      const { clock, mounts, sites } = movable()
      const first = await sites.get('a.eth', P, false, true)
      clock.now = SITE_TTL_MS + 1
      mounts.node = false
      await revalidated(sites)
      clock.now = 2 * SITE_TTL_MS + FAILURE_TTL_MS
      mounts.node = true
      await revalidated(sites)
      const again = await sites.current('a.eth', P)
      expect(again?.site.servedFrom?.source).toBe(NODE_ROW_ID)
      expect(again).not.toBe(first)
      expect((await sites.get('a.eth', P, false, true))).toBe(again)
    })

    it('keeps a choice for the site apart: the same move under a choice leaves that mount as it was too', async () => {
      const { clock, mounts, sites } = movable()
      const first = await sites.get('a.eth', P, false, true, NODE_FIRST)
      clock.now = SITE_TTL_MS + 1
      mounts.node = false
      await revalidated(sites, NODE_FIRST)
      expect(await sites.current('a.eth', P, NODE_FIRST)).toBe(first)
      expect((await sites.get('a.eth', P, false, true, NODE_FIRST)).site.servedFrom?.source).toBe(SWARM_ROW)
    })
  })

  it('current() also serves a stale-but-servable record without resolving anything', async () => {
    const clock = { now: 0 }
    const { registry: r, calls } = switchableRegistry()
    const sites = sitesOf(r, () => clock.now)
    await sites.get('a.eth', P)
    clock.now = SITE_TTL_MS + 1
    expect(await sites.current('a.eth', P)).toBeDefined()
    expect(calls.n).toBe(1) // current() never itself triggers a re-prove
  })

  it('past STALE_SERVE_MS, a request waits on a fresh mount instead of serving the old one', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve, calls } = switchableRegistry()
    const sites = sitesOf(r, () => clock.now)
    await sites.get('a.eth', P)

    clock.now = STALE_SERVE_MS + 1
    resolve.current = async () => [record]
    await sites.get('a.eth', P)
    expect(calls.n).toBe(2) // waited on this mount, not the (now too old) stale one
  })

  it('past STALE_SERVE_MS, current() has nothing to show once the fresh mount fails', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve } = switchableRegistry()
    const sites = sitesOf(r, () => clock.now)
    await sites.get('a.eth', P)
    clock.now = STALE_SERVE_MS + 1
    expect(await sites.current('a.eth', P)).toBeUndefined() // get() would not serve it either
    resolve.current = async () => { throw new Error('down') }
    await expect(sites.get('a.eth', P)).rejects.toThrow()
    expect(await sites.current('a.eth', P)).toBeUndefined()
  })

  it('answers for the offer of any row when the deadline ends a mount, not only the gateways', async () => {
    const swarmRecord: NameRecord = { type: 'contenthash', pointer: swarmContent(SWARM_A), provenance: { via: 'fixture' } }
    const ipfsRecord: NameRecord = { type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent(CID_A), provenance: { via: 'fixture' } }
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [swarmRecord, ipfsRecord] }
    const searching: DataGatherer = { id: 'swarm', supports: () => true, mount: async (_name, _records, signal) => await new Promise<MountedSite>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) }) }
    const never: DataGatherer = { id: 'ipfs', supports: () => true, mount: async () => { throw new Error('asked before the person said so') } }
    const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [swarmRowOf(searching), rowOf(never)] })])
    const order = setMode(setMode(setMode(WITH_SWARM, NODE_ROW_ID, 'ask'), GATEWAYS_ROW_ID, 'off'), 'https', 'off')
    const failure = await sitesOf(r, Date.now, 50, () => {}, () => false, () => false, order).get('a.eth', P).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(SourceOffered)
    expect(failure).toMatchObject({ row: NODE_ROW_ID })
  })

  describe('under a changed order', () => {
    it('mounts again once the order changes, and not before', async () => {
      const { registry: r, calls } = registry(async () => [record])
      const sites = sitesOf(r, Date.now, 50)
      await sites.get('a.eth', P)
      await sites.get('a.eth', P)
      expect(calls.n).toBe(1)
      sites.setOrder(GATEWAYS_ON)
      await sites.get('a.eth', P)
      expect(calls.n).toBe(2)
      expect(await sites.current('a.eth', P)).toBeDefined()
    })

    it('does not serve, as current, a mount the old order made', async () => {
      const { registry: r } = registry(async () => [record])
      const sites = sitesOf(r, Date.now, 50)
      await sites.get('a.eth', P)
      sites.setOrder(GATEWAYS_ON)
      expect(await sites.current('a.eth', P)).toBeUndefined()
    })

    it('loads by the new order: a row set to Off is not tried', async () => {
      const { registry: r } = registry(async () => [record])
      const seen: string[] = []
      const sites = sitesOf(r, Date.now, 50, (_host, row) => { seen.push(row ?? 'none') })
      await sites.get('a.eth', P)
      sites.setOrder(setMode(DEFAULT_WITH_IPFS, NODE_ROW_ID, 'off'))
      await expect(sites.get('a.eth', P)).rejects.toBeInstanceOf(ResolutionError)
      expect(seen).toEqual([NODE_ROW_ID])
    })
  })

  describe("under the person's choice for the site", () => {
    function twoRows () {
      const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => { calls.n++; return [record] } }
      const calls = { n: 0 }
      const mounted: string[] = []
      const gatherer = (id: string): DataGatherer => ({ id, supports: () => true, mount: async () => { mounted.push(id); return site } })
      const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer('node')), rowOf(gatherer('gateways'), GATEWAYS_ROW_ID)] })])
      return { sites: sitesOf(r, Date.now, 50), calls, mounted }
    }

    it("tries the chosen row first, even though the person's order has it set to Ask", async () => {
      const { sites, mounted } = twoRows()
      const loaded = await sites.get('a.eth', P, false, false, { from: GATEWAYS_ROW_ID, crossCheck: false })
      expect(mounted).toEqual(['gateways'])
      expect(loaded.site.servedFrom?.source).toBe(GATEWAYS_ROW_ID)
    })

    it("follows the person's order for a site with no choice", async () => {
      const { sites, mounted } = twoRows()
      expect((await sites.get('a.eth', P)).site.servedFrom?.source).toBe(NODE_ROW_ID)
      expect(mounted).toEqual(['node'])
    })

    it('keeps the mount made under a choice apart from the same site mounted under another', async () => {
      const { sites, calls } = twoRows()
      const gateways = { from: GATEWAYS_ROW_ID, crossCheck: false }
      expect((await sites.get('a.eth', P)).site.servedFrom?.source).toBe(NODE_ROW_ID)
      expect((await sites.get('a.eth', P, false, false, gateways)).site.servedFrom?.source).toBe(GATEWAYS_ROW_ID)
      expect((await sites.get('a.eth', P)).site.servedFrom?.source).toBe(NODE_ROW_ID)
      expect((await sites.get('a.eth', P, false, false, gateways)).site.servedFrom?.source).toBe(GATEWAYS_ROW_ID)
      expect((await sites.get('a.eth', P, false, false, { crossCheck: true })).site.servedFrom?.source).toBe(NODE_ROW_ID)
      expect(calls.n).toBe(3)
    })

    it('names, as current, only the mount made under the same choice', async () => {
      const { sites } = twoRows()
      const gateways = { from: GATEWAYS_ROW_ID, crossCheck: false }
      await sites.get('a.eth', P, false, false, gateways)
      expect(await sites.current('a.eth', P)).toBeUndefined()
      expect((await sites.current('a.eth', P, gateways))?.site.servedFrom?.source).toBe(GATEWAYS_ROW_ID)
    })

    it("tells the observer which row serves a page load answered from an earlier mount, so the address follows a choice taken back", async () => {
      const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
      const gatherer = (id: string): DataGatherer => ({ id, supports: () => true, mount: async () => site })
      const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer('node')), rowOf(gatherer('gateways'), GATEWAYS_ROW_ID)] })])
      const told: string[] = []
      const sites = sitesOf(r, Date.now, 50, (_host, row) => { told.push(row ?? 'none') })
      const gateways = { from: GATEWAYS_ROW_ID, crossCheck: false }
      await sites.get('a.eth', P, false, true)
      await sites.get('a.eth', P, false, true, gateways)
      await sites.get('a.eth', P, false, true)
      await sites.get('a.eth', P, false, false)
      expect(told).toEqual([NODE_ROW_ID, GATEWAYS_ROW_ID, NODE_ROW_ID])
    })

    it('offers the http row of a site the shell says keeps data, fetching nothing, and keeps that mount apart from one that does not', async () => {
      const httpRecord: NameRecord = { type: 'http', key: 'content.http', pointer: { kind: 'url', scheme: 'http', url: 'http://example.com/' }, provenance: { via: 'fixture' } }
      const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [httpRecord] }
      const fetched: string[] = []
      const http: DataGatherer = { id: 'http', supports: () => true, mount: async () => { fetched.push('http'); return { ...site, root: undefined } } }
      const sites = sitesOf(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(http, 'http')] })]), Date.now, 50)
      sites.setOrder(setMode(DEFAULT_WITH_IPFS, 'http', 'on'))
      await expect(sites.get('a.eth', P, false, false, { crossCheck: false, holdsSiteData: true })).rejects.toMatchObject({ row: 'http' })
      expect(fetched).toEqual([])
      expect((await sites.get('a.eth', P)).site.servedFrom?.source).toBe('http')
      expect(fetched).toEqual(['http'])
    })

    it('holds a mount to the record asked for, and keeps it apart from the same site mounted without it', async () => {
      const textRecord: NameRecord = { type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent(CID_A), provenance: { via: 'fixture' } }
      const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [{ ...record, pointer: ipfsContent(CID_B) }, textRecord] }
      const asked: string[] = []
      const node: DataGatherer = { id: 'node', supports: () => true, mount: async (_name, records) => { asked.push(records.map((r) => r.type).join()); return { ...site, root: cidOf(records[0]?.pointer ?? NOT_CONTENT, 'ipfs') !== undefined ? { identity: `cid:${cidOf(records[0]?.pointer ?? NOT_CONTENT, 'ipfs')}` } : site.root } } }
      const sites = sitesOf(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(node)] })]), Date.now, 50)
      await sites.get('a.eth', P)
      await sites.get('a.eth', P, false, false, { crossCheck: false, only: 'ipfs' })
      await sites.get('a.eth', P, false, false, { crossCheck: false, only: 'contenthash' })
      await sites.get('a.eth', P, false, false, { crossCheck: false, only: 'ipfs' })
      expect(asked).toEqual(['contenthash', 'ipfs', 'contenthash'])
      await expect(sites.get('a.eth', P, false, false, { crossCheck: false, only: 'bzz' })).rejects.toMatchObject({ failure: 'not-found' })
    })

    describe('found by the root it serves', () => {
      const mounted = (cid: string): MountedSite => ({ ...site, root: { identity: `cid:${cid}` } })
      function held () {
        const textRecord: NameRecord = { type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent(CID_A), provenance: { via: 'fixture' } }
        const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [{ ...record, pointer: ipfsContent(CID_B) }, textRecord] }
        const node: DataGatherer = { id: 'node', supports: () => true, mount: async (_name, records) => mounted(cidOf(records[0]?.pointer ?? NOT_CONTENT, 'ipfs') ?? '') }
        const clock = { now: 0 }
        return { sites: sitesOf(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(node)] })]), () => clock.now, 50), clock }
      }

      it('is the mount held to a record, in the partition that made it, and no mount made without one', async () => {
        const { sites } = held()
        await sites.get('a.eth', P)
        await sites.get('a.eth', P, false, false, { crossCheck: false, only: 'ipfs' })
        expect((await sites.held('a.eth', P, CID_A))?.site.root).toEqual({ identity: `cid:${CID_A}` })
        expect(await sites.held('a.eth', P, CID_B)).toBeUndefined()
        expect(await sites.held('a.eth', 'https://other.example', CID_A)).toBeUndefined()
        expect(await sites.held('b.eth', P, CID_A)).toBeUndefined()
      })

      it('is nothing once the mount is older than a stale one is served', async () => {
        const { sites, clock } = held()
        await sites.get('a.eth', P, false, false, { crossCheck: false, only: 'ipfs' })
        clock.now = STALE_SERVE_MS + 1
        expect(await sites.held('a.eth', P, CID_A)).toBeUndefined()
      })
    })

    it('is followed by a load kept in no partition too', async () => {
      const { sites, mounted } = twoRows()
      await sites.get('a.eth', undefined, false, false, { from: GATEWAYS_ROW_ID, crossCheck: false })
      expect(mounted).toEqual(['gateways'])
    })
  })

  describe('with the person\'s yes', () => {
    function world () {
      const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
      const node: DataGatherer = { id: 'node', supports: () => true, mount: async () => { throw new ResolutionError('unavailable', 'no peer') } }
      const gateways: DataGatherer = { id: 'gateways', supports: () => true, mount: async () => site }
      const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(node), rowOf(gateways, GATEWAYS_ROW_ID)] })])
      const asked: string[] = []
      return { r, asked, sites: (yes: boolean) => sitesOf(r, Date.now, 50, () => {}, () => false, (partition, row) => { asked.push(`${partition} ${row}`); return yes }) }
    }

    it('offers the gateways when the node could not serve and there is no yes', async () => {
      const { sites, asked } = world()
      const offered = await sites(false).get('a.eth', P).catch((e: unknown) => e)
      expect(offered).toBeInstanceOf(SourceOffered)
      expect(offered).toMatchObject({ row: GATEWAYS_ROW_ID })
      expect(asked).toEqual([`${P} ${GATEWAYS_ROW_ID}`])
    })

    it('loads from the gateways, and says the person chose them, when the walk takes a yes for that row', async () => {
      const { sites } = world()
      const loaded = await sites(true).get('a.eth', P)
      expect(loaded.site.servedFrom).toMatchObject({ source: GATEWAYS_ROW_ID, record: 'ipfs', checks: 'verified' })
      expect(loaded.site.servedFrom?.reason).toBeDefined()
      expect(loaded.candidates.map((candidate) => candidate.row)).toEqual([GATEWAYS_ROW_ID, NODE_ROW_ID])
    })

    it('asks no yes for a mount that has no partition', async () => {
      const { sites, asked } = world()
      const offered = await sites(true).get('a.eth', undefined).catch((e: unknown) => e)
      expect(offered).toBeInstanceOf(SourceOffered)
      expect(offered).toMatchObject({ row: GATEWAYS_ROW_ID })
      expect(asked).toEqual([])
    })
  })

  describe('a site loaded by the person\'s yes for one load', () => {
    const byYes: MountedSite = { ...site, servedFrom: { source: GATEWAYS_ROW_ID, reason: 'the person said yes' } }
    function world () {
      const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
      const mounts = { n: 0 }
      const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => { mounts.n++; return byYes } }
      const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
      return { sites: sitesOf(r, Date.now, 50, () => {}, (mounted) => mounted.servedFrom?.reason !== undefined), mounts }
    }

    it('serves the page\'s own files without mounting again, and mounts again for a page load the person starts', async () => {
      const { sites, mounts } = world()
      await sites.get('a.eth', P, true, true)
      await sites.get('a.eth', P)
      await sites.get('a.eth', P, true)
      expect(mounts.n).toBe(1)
      await sites.get('a.eth', P, true, true)
      expect(mounts.n).toBe(2)
    })

    it('does not mount again for the page load of a site the node served', async () => {
      const { registry: r, calls } = registry(async () => [record])
      const sites = sitesOf(r, Date.now, 50, () => {}, () => false)
      await sites.get('a.eth', P, true, true)
      await sites.get('a.eth', P, true, true)
      expect(calls.n).toBe(1)
    })
  })

  describe('consent pending for another row than the one that served', () => {
    function world () {
      const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
      const mounts = { n: 0 }
      const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => { mounts.n++; return site } }
      const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
      const pending: { current: string | undefined } = { current: undefined }
      return { sites: sitesOf(r, Date.now, 50, () => {}, (mounted) => mustRemount(mounted, pending.current)), mounts, pending }
    }

    it('mounts again for a page load the person starts, so a node-served root is not reused after a yes to the gateways', async () => {
      const { sites, mounts, pending } = world()
      await sites.get('a.eth', P, true, true)
      expect(mounts.n).toBe(1)
      pending.current = GATEWAYS_ROW_ID
      await sites.get('a.eth', P, true, true)
      expect(mounts.n).toBe(2)
    })

    it('does not mount again when the pending row is the one that served, or when none is pending', async () => {
      const { sites, mounts, pending } = world()
      await sites.get('a.eth', P, true, true)
      pending.current = NODE_ROW_ID
      await sites.get('a.eth', P, true, true)
      pending.current = undefined
      await sites.get('a.eth', P, true, true)
      expect(mounts.n).toBe(1)
    })

    it('never mounts again for a file of the page, however the consent stands', async () => {
      const { sites, mounts, pending } = world()
      await sites.get('a.eth', P, true, true)
      pending.current = GATEWAYS_ROW_ID
      await sites.get('a.eth', P)
      await sites.get('a.eth', P, true)
      expect(mounts.n).toBe(1)
    })
  })

  describe('a node that runs out of time under the default order', () => {
    it('keeps its own words in the offer, whichever timer is first', async () => {
      const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
      const stalled: DataGatherer = {
        id: 'stalled',
        supports: () => true,
        mount: async (_name, _records, signal) => await new Promise<MountedSite>((_resolve, reject) => {
          signal?.addEventListener('abort', () => { reject(new ResolutionError('unavailable', 'aborted')) }, { once: true })
        })
      }
      const never: DataGatherer = { id: 'gateways', supports: () => true, mount: async () => { throw new Error('asked before the person said yes') } }
      // A node that cannot serve says so in its own words, which the offer carries.
      const node: DataGatherer = { id: 'ipfs-node', supports: stalled.supports, mount: async (name, records, signal, partition, hints) => await stalled.mount(name, records, signal, partition, hints).catch(() => { throw new ResolutionError('unavailable', "Orivon's IPFS node did not find this site in time") }) }
      const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(node), rowOf(never, GATEWAYS_ROW_ID)] })])
      for (let attempt = 0; attempt < 5; attempt++) {
        const error = await sitesOf(r, Date.now, 50).get('a.eth', P).catch((e: unknown) => e)
        expect(error).toBeInstanceOf(SourceOffered)
        expect(error).toMatchObject({ row: GATEWAYS_ROW_ID })
        expect((error as SourceOffered).message).toContain("Orivon's IPFS node did not find this site in time")
      }
    })
  })
})

describe('Sites, when each partition has a share of the proofs', () => {
  const EVIL = 'code:evil.example'
  const VICTIM = 'code:victim.example'

  /** Names starting `dead` are never answered until the mount's deadline aborts them; the others answer after `delayMs`. `running` counts the names starting `evil` being proved now, and `peak` the most at once. */
  function world (options: { delayMs?: number, perPartition?: number | undefined } = {}) {
    const state = { running: 0, peak: 0 }
    const resolver: NameResolver = {
      id: 'stub',
      namespaces: ['.eth'],
      resolve: async (name, signal) => {
        if (name.startsWith('dead')) await new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }, { once: true }) })
        const counted = name.startsWith('evil')
        if (counted) { state.running++; state.peak = Math.max(state.peak, state.running) }
        await new Promise((resolve) => setTimeout(resolve, options.delayMs ?? 0))
        if (counted) state.running--
        return [record]
      }
    }
    const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
    const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
    // The table a principal's reads are made in: its pool holds several shares.
    const sites = sitesOf(r, Date.now, 400, () => {}, () => false, () => false, DEFAULT_WITH_IPFS, 'perPartition' in options ? options.perPartition : MAX_MOUNTS_PER_PRINCIPAL, undefined, undefined, undefined, MAX_CONCURRENT_CODE_MOUNTS)
    return { sites, state }
  }

  it('does not queue another partition\'s mount behind a partition that keeps every proof waiting', async () => {
    const { sites } = world()
    const hostile = Array.from({ length: 16 }, async (_, i) => await sites.get(`dead${String(i)}.eth`, EVIL).catch((error: unknown) => error))
    const began = Date.now()
    await expect(sites.get('good.eth', VICTIM)).resolves.toBeDefined()
    expect(Date.now() - began).toBeLessThan(300)
    expect((await Promise.all(hostile)).every((outcome) => outcome instanceof ResolutionError)).toBe(true)
  })

  it('holds a partition to its share, and still gives its other names their turns in its own queue', async () => {
    const { sites, state } = world({ delayMs: 10 })
    const names = Array.from({ length: 6 }, (_, i) => `evil${String(i)}.eth`)
    await Promise.all(names.map(async (name) => await sites.get(name, EVIL)))
    expect(state.peak).toBe(MAX_MOUNTS_PER_PRINCIPAL)
    for (const name of names) expect(await sites.current(name, EVIL)).toBeDefined()
  })

  it('holds a partition to a share above one while a mount of it is still running', async () => {
    const { sites, state } = world({ delayMs: 10, perPartition: 2 })
    await Promise.all(Array.from({ length: 6 }, async (_, i) => await sites.get(`evil${String(i)}.eth`, EVIL)))
    expect(state.peak).toBe(2)
  })

  it('lets several partitions prove at once, each within its share', async () => {
    const { sites, state } = world({ delayMs: 20 })
    const partitions = Array.from({ length: MAX_CONCURRENT_CODE_MOUNTS + 2 }, (_, i) => `code:p${String(i)}.example`)
    await Promise.all(partitions.flatMap((partition) => [0, 1].map(async (n) => await sites.get(`evil-${partition}-${String(n)}.eth`, partition))))
    expect(state.peak).toBe(OTHER_CODE_MOUNTS)
  })

  it('keeps no queue for a partition that has nothing waiting', async () => {
    const { sites } = world()
    for (let i = 0; i < 20; i++) await sites.get('good.eth', `code:p${String(i)}.example`)
    await expect(sites.get('dead.eth', EVIL)).rejects.toBeInstanceOf(ResolutionError)
    expect((sites as unknown as { turns: Map<string, unknown> }).turns.size).toBe(0)
  })

  it('lets a mount kept in no partition, and a table made without a share, fill the shared slots', async () => {
    const shared = world({ delayMs: 10, perPartition: undefined })
    await Promise.all(Array.from({ length: OTHER_CODE_MOUNTS + 4 }, async (_, i) => await shared.sites.get(`evil${String(i)}.eth`, EVIL)))
    expect(shared.state.peak).toBe(OTHER_CODE_MOUNTS)
    const loose = world({ delayMs: 10 })
    await Promise.all(Array.from({ length: OTHER_CODE_MOUNTS + 4 }, async (_, i) => await loose.sites.get(`evil${String(i)}.eth`, undefined)))
    expect(loose.state.peak).toBe(OTHER_CODE_MOUNTS)
  })
})

describe('a mount whose content is slow', () => {
  afterEach(() => { vi.useRealTimers() })

  /** A registry whose gatherer gives nothing until `release`, or until the mount is aborted. */
  function slow (): { registry: ProtocolRegistry, release: () => void } {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
    const gatherer: DataGatherer = {
      id: 'stub',
      supports: () => true,
      mount: async (_name, _records, signal) => await new Promise<MountedSite>((resolve, reject) => {
        signal?.addEventListener('abort', () => { reject(new ResolutionError('unavailable', 'aborted')) })
        void held.then(() => { resolve(site) })
      })
    }
    return { registry: new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]), release: () => { release() } }
  }

  it('that gives nothing fails when the deadline ends, and says it was time that ran out', async () => {
    vi.useFakeTimers()
    const sites = sitesOf(slow().registry, Date.now, 45_000)
    const failed = sites.get('a.eth', P).then(() => undefined, (error: unknown) => error)
    await vi.advanceTimersByTimeAsync(45_000 + 500)
    const error = await failed
    expect(failedLoadingContent(error)).toBe(true)
    expect(timedOutLoadingContent(error)).toBe(true)
  })

  it('does not count the wait for a starting node, wherever in the mount it is made', async () => {
    vi.useFakeTimers()
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
    const gatherer: DataGatherer = {
      id: 'stub',
      supports: () => true,
      mount: async () => {
        await whileNodeStarts(new Promise<void>((resolve) => { setTimeout(resolve, 20_000) }))
        await new Promise<void>((resolve) => { setTimeout(resolve, 40_000) })
        return site
      }
    }
    const sites = sitesOf(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]), Date.now, 45_000)
    const mounted = sites.get('a.eth', P)
    await vi.advanceTimersByTimeAsync(60_000)
    expect((await mounted).site.root).toBe(site.root)
  })
})

describe('a row of the walk inside a slow mount', () => {
  afterEach(() => { vi.useRealTimers() })

  const after = async (ms: number): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) }
  /** `count` arrivals of bytes, ten seconds apart. */
  async function trickle (count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      await after(10_000)
      bytesArrived()
    }
  }
  /** A row that does `work` and then has the site, unless its limit ends it first. */
  function gathererOf (id: string, work: () => Promise<void>): DataGatherer & { readonly asked: () => number } {
    let asked = 0
    return {
      id,
      supports: () => true,
      asked: () => asked,
      mount: async (_name, _records, signal) => await new Promise<MountedSite>((resolve, reject) => {
        asked++
        signal?.addEventListener('abort', () => { reject(new ResolutionError('unavailable', 'aborted')) })
        void work().then(() => { resolve({ ...site, gatherer: id }) })
      })
    }
  }
  /** The mount of a name with one row, or with a second that would answer at once. */
  function mounting (first: DataGatherer, second?: DataGatherer): Promise<{ readonly servedBy?: string, readonly error?: unknown }> {
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
    const sources = [rowOf(first), ...(second === undefined ? [] : [rowOf(second, GATEWAYS_ROW_ID)])]
    const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources })])
    const sites = sitesOf(registry, Date.now, 45_000, undefined, undefined, undefined, GATEWAYS_ON)
    return sites.get('a.eth', P).then((mounted) => ({ servedBy: mounted.site.gatherer }), (error: unknown) => ({ error }))
  }
  const quick = (): ReturnType<typeof gathererOf> => gathererOf('second', async () => {})

  it('is waited on while bytes arrive, past the time a silent one has', async () => {
    vi.useFakeTimers()
    const done = mounting(gathererOf('first', async () => { await trickle(6) }))
    await vi.advanceTimersByTimeAsync(61_000)
    expect((await done).servedBy).toBe('first')
  })

  it('gives way at its share when it is silent', async () => {
    vi.useFakeTimers()
    const second = quick()
    const done = mounting(gathererOf('first', async () => { await new Promise<void>(() => {}) }), second)
    await vi.advanceTimersByTimeAsync(22_000)
    expect(second.asked()).toBe(0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect((await done).servedBy).toBe('second')
  })

  it('is not dropped for the next row while bytes arrive', async () => {
    vi.useFakeTimers()
    const second = quick()
    const done = mounting(gathererOf('first', async () => { await trickle(4) }), second)
    await vi.advanceTimersByTimeAsync(41_000)
    expect((await done).servedBy).toBe('first')
    expect(second.asked()).toBe(0)
  })

  it('ends at the hard limit of the mount, whatever still arrives', async () => {
    vi.useFakeTimers()
    let ended = false
    const done = mounting(gathererOf('first', async () => { await trickle(100) })).then((outcome) => { ended = true; return outcome })
    await vi.advanceTimersByTimeAsync(134_000)
    expect(ended).toBe(false)
    await vi.advanceTimersByTimeAsync(3_000)
    expect((await done).error).toMatchObject({ failure: 'unavailable' })
  })

  it('does not pay for the start of its node out of its share', async () => {
    vi.useFakeTimers()
    const second = quick()
    const done = mounting(gathererOf('first', async () => { await whileNodeStarts(after(20_000)); await after(10_000) }), second)
    await vi.advanceTimersByTimeAsync(31_000)
    expect((await done).servedBy).toBe('first')
    expect(second.asked()).toBe(0)
  })
})
