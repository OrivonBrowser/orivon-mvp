import { describe, expect, it, vi } from 'vitest'
import { ResolutionError, rootId } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { DEFAULT_LOAD_ORDER } from '../../../resolution/load-order.js'
import type { LoadRow } from '../../../resolution/load-order.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { referenceCid } from '../../../swarm/reference.js'
import { FAILURE_TTL_MS, MAX_CONCURRENT_MOUNTS, Sites, SITE_TTL_MS, STALE_SERVE_MS } from '../sites.js'

const P = 'https://top.example'
/** A CID of each kind a source may report: the walk refuses a report of any other shape. */
const CID_A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const CID_B = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'
const SWARM_B = referenceCid('ab'.repeat(32))
const record: NameRecord = { type: 'contenthash', pointer: { kind: 'ipfs', cid: CID_A }, provenance: { via: 'fixture' } }
const rowOf = (gatherer: DataGatherer, row = 'ipfs-node'): { row: string, gatherer: DataGatherer } => ({ row, gatherer })
/** The row of the Swarm package: an installed-style row, and an order that holds it On after the IPFS node. */
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
const swarmRowOf = (gatherer: DataGatherer): { row: string, gatherer: DataGatherer, installed: { type: 'bzz', name: string } } => ({ row: SWARM_ROW, gatherer, installed: { type: 'bzz', name: 'Swarm node' } })
const WITH_SWARM: readonly LoadRow[] = DEFAULT_LOAD_ORDER.flatMap((row) => row.id === 'ipfs-node' ? [row, { id: SWARM_ROW, mode: 'on' as const }] : [row])
const site: MountedSite = { gatherer: 'stub', root: { kind: 'ipfs', cid: CID_A }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

/** A registry whose resolve behaviour can be swapped mid-test, against the SAME name. */
function switchableRegistry (): { registry: ProtocolRegistry, resolve: { current: () => Promise<NameRecord[]> }, calls: { n: number } } {
  const calls = { n: 0 }
  const resolve = { current: async () => [record] }
  const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => { calls.n++; return await resolve.current() } }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
  return { registry: new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]), resolve, calls }
}

describe('Sites.proveNow: whether a name moved', () => {
  it('asks the name although a fresh record is kept, and keeps the answer for the requests that follow', async () => {
    const clock = { now: 0 }
    const { registry: r, calls } = switchableRegistry()
    const sites = new Sites(r, () => clock.now)
    await sites.get('a.eth', P)
    expect(calls.n).toBe(1)

    clock.now = 1
    const proven = await sites.proveNow('a.eth', P)
    expect(calls.n).toBe(2)
    expect(proven.mountedAt).toBe(1)
    expect(await sites.get('a.eth', P)).toBe(proven)
    expect(calls.n).toBe(2)
  })

  it('waits for the name past the fresh window, where a page load is served what is kept', async () => {
    const clock = { now: 0 }
    const { registry: r, calls } = switchableRegistry()
    const sites = new Sites(r, () => clock.now)
    await sites.get('a.eth', P)

    clock.now = SITE_TTL_MS + 1
    expect((await sites.proveNow('a.eth', P)).mountedAt).toBe(SITE_TTL_MS + 1)
    expect(calls.n).toBe(2)
  })

  it('joins a re-prove already running, and starts none of its own', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve, calls } = switchableRegistry()
    const sites = new Sites(r, () => clock.now)
    await sites.get('a.eth', P)

    clock.now = SITE_TTL_MS + 1
    let answer!: () => void
    resolve.current = async () => await new Promise<NameRecord[]>((resolve) => { answer = () => { resolve([record]) } })
    await sites.get('a.eth', P)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const asked = sites.proveNow('a.eth', P)
    await new Promise((resolve) => setTimeout(resolve, 0))
    answer()
    expect((await asked).mountedAt).toBe(SITE_TTL_MS + 1)
    expect(calls.n).toBe(2)
  })

  it('joins the mount running for a name too old to serve, and starts none of its own', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve, calls } = switchableRegistry()
    const sites = new Sites(r, () => clock.now)
    await sites.get('a.eth', P)

    clock.now = STALE_SERVE_MS + 1
    let answer!: () => void
    resolve.current = async () => await new Promise<NameRecord[]>((resolve) => { answer = () => { resolve([record]) } })
    const loading = sites.get('a.eth', P)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const asked = sites.proveNow('a.eth', P)
    await new Promise((resolve) => setTimeout(resolve, 0))
    answer()
    expect(await asked).toBe(await loading)
    expect(calls.n).toBe(2)
  })

  it('paces a name that cannot be proven, as a stale page load does', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve, calls } = switchableRegistry()
    const sites = new Sites(r, () => clock.now)
    await sites.get('a.eth', P)

    clock.now = 1
    resolve.current = async () => { throw new Error('down') }
    await expect(sites.proveNow('a.eth', P)).rejects.toThrow('down')
    await expect(sites.proveNow('a.eth', P)).rejects.toThrow(ResolutionError)
    expect(calls.n).toBe(2)

    clock.now = 1 + FAILURE_TTL_MS
    await expect(sites.proveNow('a.eth', P)).rejects.toThrow('down')
    expect(calls.n).toBe(3)
  })

  it('asks one name at a time, so a page load never waits behind a round of checks', async () => {
    const { registry: r, resolve, calls } = switchableRegistry()
    const sites = new Sites(r)
    const hosts = Array.from({ length: MAX_CONCURRENT_MOUNTS + 2 }, (_, index) => `name${String(index)}.eth`)
    for (const host of hosts) await sites.get(host, P)

    calls.n = 0
    const answers: Array<() => void> = []
    resolve.current = async () => await new Promise<NameRecord[]>((resolve) => { answers.push(() => { resolve([record]) }) })
    const asked = Promise.all(hosts.map(async (host) => await sites.proveNow(host, P)))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls.n).toBe(1)

    const page = sites.get('cold.eth', P)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls.n).toBe(2)

    answers[1]?.()
    await page
    answers[0]?.()
    for (let done = 2; done <= hosts.length; done++) {
      await vi.waitFor(() => { expect(calls.n).toBe(done + 1) })
      answers[done]?.()
    }
    await asked
  })

  it('mounts a name nothing holds, and keeps it', async () => {
    const { registry: r, calls } = switchableRegistry()
    const sites = new Sites(r)
    const proven = await sites.proveNow('a.eth', P)
    expect(await sites.get('a.eth', P)).toBe(proven)
    expect(calls.n).toBe(1)
  })

  it('fails when the name cannot be proven, and leaves what is kept to serve', async () => {
    const clock = { now: 0 }
    const { registry: r, resolve } = switchableRegistry()
    const sites = new Sites(r, () => clock.now)
    const kept = await sites.get('a.eth', P)

    clock.now = 1
    resolve.current = async () => { throw new Error('down') }
    await expect(sites.proveNow('a.eth', P)).rejects.toThrow('down')
    expect(await sites.get('a.eth', P)).toBe(kept)
  })
})

describe('Sites.proveNow: a name that moves to other content', () => {
  const swarmRecord: NameRecord = { type: 'bzz', key: 'content.bzz', pointer: { kind: 'swarm', cid: SWARM_B }, provenance: { via: 'fixture' } }

  /** A name with an IPFS record and a Swarm record, whose node row can stop answering. */
  function movable () {
    const clock = { now: 0 }
    const mounts = { node: true }
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record, swarmRecord] }
    const node: DataGatherer = { id: 'node', supports: () => true, mount: async () => { if (!mounts.node) throw new ResolutionError('unavailable', 'the node did not answer'); return site } }
    const swarm: DataGatherer = { id: 'swarm', supports: () => true, mount: async () => ({ ...site, root: { kind: 'swarm', cid: SWARM_B } }) }
    const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(node), swarmRowOf(swarm)] })])
    return { clock, mounts, sites: new Sites(r, () => clock.now, undefined, undefined, undefined, undefined, WITH_SWARM) }
  }

  it('proves the name again for a check although a record is fresh, and answers the other mount while the open document goes on describing what it runs', async () => {
    const { clock, mounts, sites } = movable()
    const first = await sites.get('a.eth', P, false, true)
    clock.now = 1
    mounts.node = false
    expect((await sites.proveNow('a.eth', P)).site.servedFrom?.source).toBe(SWARM_ROW)
    expect(await sites.get('a.eth', P)).toBe(first)
    expect(await sites.current('a.eth', P)).toBe(first)
  })

  it('asks the name at the next check although the last one found it moved, and clears the wait when it comes back', async () => {
    const { clock, mounts, sites } = movable()
    const first = await sites.get('a.eth', P, false, true)
    clock.now = 1
    mounts.node = false
    expect((await sites.proveNow('a.eth', P)).site.servedFrom?.source).toBe(SWARM_ROW)
    clock.now = 2
    mounts.node = true
    const back = await sites.proveNow('a.eth', P)
    expect(back.site.servedFrom?.source).toBe('ipfs-node')
    expect(back).not.toBe(first)
    expect(await sites.get('a.eth', P)).toBe(back)
  })

  it('proves a mount held to one record under its own choice, apart from the page\'s', async () => {
    const { clock, sites } = movable()
    const page = await sites.get('a.eth', P, false, true)
    const held = await sites.proveNow('a.eth', P, { crossCheck: false, only: 'contenthash' })
    clock.now = 1
    const again = await sites.proveNow('a.eth', P, { crossCheck: false, only: 'contenthash' })
    expect(again).not.toBe(held)
    expect(await sites.get('a.eth', P)).toBe(page)
    expect(await sites.held('a.eth', P, rootId(again.site.root!))).toBe(again)
  })

  it('answers the reads of the root a check found the name moved to from what the check proved, which the page\'s mount does not lead to', async () => {
    const clock = { now: 0 }
    const current = { cid: CID_A }
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [{ ...record, pointer: { kind: 'ipfs', cid: current.cid } }] }
    const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => ({ ...site, root: { kind: 'ipfs', cid: current.cid } }) }
    const sites = new Sites(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]), () => clock.now)
    const choice = { crossCheck: false, only: 'contenthash' } as const
    const before = await sites.proveNow('a.eth', P, choice)
    expect(await sites.held('a.eth', P, CID_A)).toBe(before)

    clock.now = 1
    current.cid = CID_B
    const moved = await sites.proveNow('a.eth', P, choice)
    expect(moved.site.root).toEqual({ kind: 'ipfs', cid: CID_B })
    expect(await sites.held('a.eth', P, CID_B)).toBe(moved)
    expect(await sites.held('a.eth', P, CID_A)).toBe(before)
  })
})
