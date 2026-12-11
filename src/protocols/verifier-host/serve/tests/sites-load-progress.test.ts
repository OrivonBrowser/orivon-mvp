import { afterEach, describe, expect, it, vi } from 'vitest'
import { NO_PROGRESS, LoadProgress } from '../../../resolution/progress.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { SITE_TTL_MS, STALE_SERVE_MS } from '../sites.js'
import type { Sites } from '../sites.js'
import { JUST_OVER_MS } from '../page-load-steps.js'
import type { TunnelOfTable } from '../sites.js'
import { TunnelLatch } from '../../tunnel-latch.js'
import type { TunnelWatch } from '../../tunnel-latch.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const P = 'https://top.example'
const CID_A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID_A), provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID_A}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

interface Made { readonly host: string, readonly partition: string, readonly progress: LoadProgress, readonly stepsAtClaim: readonly string[] }

/** A table whose loads are recorded in a `LoadProgress`, and a note of each one a page load claimed (the loads told to main). The name resolves through one resolver and one source until told otherwise. */
function table (tunnel?: TunnelOfTable, mountsPerPartition?: number): { sites: Sites, made: Made[], control: { resolve: (name: string) => Promise<NameRecord[]> }, clock: { now: number } } {
  const made: Made[] = []
  const control = { resolve: async (_name: string): Promise<NameRecord[]> => [record] }
  const clock = { now: 0 }
  const resolver: NameResolver = { id: 'stub', title: 'ENS', namespaces: ['.eth'], resolve: async (name) => await control.resolve(name) }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
  const sites = sitesOf(registry, () => clock.now, undefined, undefined, undefined, undefined, undefined, mountsPerPartition, (progress, host, partition) => {
    made.push({ host, partition, progress, stepsAtClaim: progress.snapshot().steps.map((step) => step.stage) })
  }, tunnel)
  return { sites, made, control, clock }
}

const stagesOf = (progress: LoadProgress | undefined): string[] | undefined => progress?.snapshot().steps.map((step) => step.stage)
/** Lets the mounts that are waiting on a promise run to the point they wait at. */
const turn = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('Sites: the steps of a load', () => {
  afterEach(() => { vi.useRealTimers() })

  it('records the steps of a mount in a partition whoever asks, and tells nothing of them until a page load claims it', async () => {
    const { sites, made } = table()
    const found = await sites.latest('a.eth', P)
    expect(stagesOf(found.progress)).toEqual(['name', 'content'])
    expect(made).toEqual([])
  })

  it('claims the mount a page load starts, from its first step: its host and partition are the load\'s', async () => {
    const { sites, made } = table()
    const found = await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ host: 'a.eth', partition: P, stepsAtClaim: [] })
    expect(found.progress).toBe(made[0]?.progress)
    expect(stagesOf(found.progress)).toEqual(['name', 'content'])
    expect(found.progress?.snapshot().steps.map((step) => step.state)).toEqual(['done', 'done'])
  })

  it('leaves the load open once the site is mounted: the page step and the end are the server\'s', async () => {
    const { sites } = table()
    const found = await sites.get('a.eth', P, false, true)
    expect(found.progress?.snapshot().ended).toBeUndefined()
  })

  it('has the page load that joins a mount a shell read began claim it with the steps so far, and the steps after follow', async () => {
    const { sites, made, control } = table()
    let answer!: () => void
    control.resolve = async () => await new Promise<NameRecord[]>((resolve) => { answer = () => { resolve([record]) } })
    const ahead = sites.latest('a.eth', P)
    await turn()
    expect(made).toEqual([])
    const document = sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(1)
    expect(made[0]?.stepsAtClaim).toEqual(['name'])
    answer()
    const [first, second] = await Promise.all([ahead, document])
    expect(second.progress).toBe(made[0]?.progress)
    expect(first.progress).toBe(second.progress)
    expect(stagesOf(second.progress)).toEqual(['name', 'content'])
    expect(second.progress?.snapshot().steps.map((step) => step.state)).toEqual(['done', 'done'])
    expect(second.progress?.snapshot().ended).toBeUndefined()
  })

  it('leaves the load of a mount nobody claimed open when the mount is over, and tells nothing of it', async () => {
    const { sites, made } = table()
    const read = await sites.latest('a.eth', P)
    expect(read.progress?.snapshot().ended).toBeUndefined()
    expect(made).toEqual([])
  })

  it('has the page load that comes just after a shell read\'s mount is over claim its steps, name and content done', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { sites, made } = table()
    const read = await sites.latest('a.eth', P)
    vi.setSystemTime(1_000_000 + JUST_OVER_MS)
    const document = await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(1)
    expect(document.progress).toBe(read.progress)
    expect(made[0]?.stepsAtClaim).toEqual(['name', 'content'])
  })

  it('keeps sharing a load a page load claimed just after the mount was over with the page loads that follow while it goes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { sites, made } = table()
    const read = await sites.latest('a.eth', P)
    vi.setSystemTime(1_000_000 + 1_000)
    await sites.get('a.eth', P, false, true)
    vi.setSystemTime(1_000_000 + 2 * JUST_OVER_MS)
    const again = await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(1)
    expect(again.progress).toBe(read.progress)
  })

  it('gives a page load that comes more than a moment after a shell read\'s mount is over a load of its own, with the page step only, started with the page load', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { sites, made } = table()
    const read = await sites.latest('a.eth', P)
    vi.setSystemTime(1_000_000 + JUST_OVER_MS + 1)
    const document = await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(1)
    expect(document.progress).not.toBe(read.progress)
    expect(made[0]?.stepsAtClaim).toEqual([])
    expect(document.progress?.snapshot().startedAt).toBe(1_000_000 + JUST_OVER_MS + 1)
  })

  it('gives a page load served from a mount a shell read made and finished long before, within the freshness window, a load of its own, with the page step only, started with the page load', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { sites, made, clock } = table()
    const read = await sites.latest('a.eth', P)
    vi.setSystemTime(1_000_000 + 90_000)
    clock.now = 90_000
    const document = await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(1)
    expect(document.progress).not.toBe(read.progress)
    expect(document.progress).toBe(made[0]?.progress)
    expect(made[0]?.stepsAtClaim).toEqual([])
    expect(document.progress?.snapshot().startedAt).toBe(1_000_000 + 90_000)
    expect(document.site).toBe(read.site)
  })

  it('gives a page load served stale from a mount a shell read made and finished a load of its own, started with the page load', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { sites, made, clock } = table()
    const read = await sites.latest('a.eth', P)
    vi.setSystemTime(1_000_000 + 5 * 60_000)
    clock.now = 5 * 60_000
    const document = await sites.get('a.eth', P, false, true)
    await turn()
    expect(made).toHaveLength(1)
    expect(document.progress).not.toBe(read.progress)
    expect(document.progress).toBe(made[0]?.progress)
    expect(made[0]?.stepsAtClaim).toEqual([])
    expect(document.progress?.snapshot().startedAt).toBe(1_000_000 + 5 * 60_000)
  })

  it('shares one LoadProgress between page loads that join the same running mount, and claims it once', async () => {
    const { sites, made, control } = table()
    let answer!: () => void
    control.resolve = async () => await new Promise<NameRecord[]>((resolve) => { answer = () => { resolve([record]) } })
    const first = sites.get('a.eth', P, false, true)
    const second = sites.get('a.eth', P, false, true)
    await turn()
    answer()
    const [one, two] = await Promise.all([first, second])
    expect(made).toHaveLength(1)
    expect(one.progress).toBe(two.progress)
  })

  it('gives a page load served from a mount whose load already ended a progress of its own: claimed, with no step', async () => {
    const { sites, made } = table()
    const first = await sites.get('a.eth', P, false, true)
    first.progress?.end('loaded')
    const again = await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(2)
    expect(again.progress).not.toBe(first.progress)
    expect(again.progress).toBe(made[1]?.progress)
    expect(made[1]?.stepsAtClaim).toEqual([])
    expect(again.site).toBe(first.site)
  })

  it('shares the progress of a load still going with a page load that finds the mount kept', async () => {
    const { sites, made } = table()
    const first = await sites.get('a.eth', P, false, true)
    const second = await sites.get('a.eth', P, false, true)
    expect(second.progress).toBe(first.progress)
    expect(made).toHaveLength(1)
  })

  it('gives a page load served from a stale mount, while the name is proved again in the background, a progress of its own', async () => {
    const { sites, made, clock } = table()
    const first = await sites.get('a.eth', P, false, true)
    first.progress?.end('loaded')
    clock.now = SITE_TTL_MS + 1
    const again = await sites.get('a.eth', P, false, true)
    await turn()
    expect(made).toHaveLength(2)
    expect(again.progress).not.toBe(first.progress)
    expect(made[1]?.stepsAtClaim).toEqual([])
  })

  it('makes a progress for the page load of a name whose kept mount is too old to serve, and claims it', async () => {
    const { sites, made, clock } = table()
    await sites.get('a.eth', P, false, true)
    clock.now = STALE_SERVE_MS + 1
    const found = await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(2)
    expect(stagesOf(found.progress)).toEqual(['name', 'content'])
  })

  it('records none for the re-prove that refreshes a stale name in the background, an update check, a mount with no partition or a load of records the caller fixed', async () => {
    const { sites, made, clock } = table()
    const first = await sites.get('a.eth', P, false, true)
    clock.now = SITE_TTL_MS + 1
    await sites.get('a.eth', P)
    await turn()
    const proved = await sites.proveNow('a.eth', P)
    expect(proved.progress).toBeUndefined()
    expect(first.progress).toBeDefined()
    expect((await sites.get('b.eth', undefined, false, true)).progress).toBeUndefined()
    const fixed = await sites.getRecords('e', { names: { name: 'e', records: [record], resolver: 'fixed' } as never, party: 'someone', readerCounts: async () => true }, P)
    expect(fixed.progress).toBeUndefined()
    expect(made).toHaveLength(1)
  })

  it('records nothing in a table that tells main nothing, such as the reads of a principal\'s code', async () => {
    const { sites } = table()
    const registry = (sites as unknown as { registry: ProtocolRegistry }).registry
    const quiet = sitesOf(registry)
    const found = await quiet.get('a.eth', P, false, true)
    expect(found.progress).toBeUndefined()
  })

  it('claims the failure of a mount nobody claimed once, when a page load finds the failed name', async () => {
    const { sites, made, control } = table()
    control.resolve = async () => { throw new Error('the light client is not synced') }
    await expect(sites.latest('a.eth', P)).rejects.toThrow()
    expect(made).toEqual([])
    await expect(sites.get('a.eth', P, false, true)).rejects.toThrow()
    expect(made).toHaveLength(1)
    expect(made[0]?.progress.snapshot().ended).toBe('failed')
    await expect(sites.get('a.eth', P, false, true)).rejects.toThrow()
    expect(made).toHaveLength(1)
  })

  it('ends the load as failed when the name cannot be resolved, and tells the person why on the step', async () => {
    const { sites, made, control } = table()
    control.resolve = async () => { throw new Error('the light client is not synced') }
    await expect(sites.get('a.eth', P, false, true)).rejects.toThrow()
    const snapshot = made[0]?.progress.snapshot()
    expect(snapshot?.ended).toBe('failed')
    expect(snapshot?.steps[0]).toMatchObject({ stage: 'name', state: 'failed' })
  })

  it('ends the load as failed when the mount runs out of time', async () => {
    const { sites, control } = table()
    const made: Made[] = []
    const timed = sitesOf((sites as unknown as { registry: ProtocolRegistry }).registry, undefined, 20, undefined, undefined, undefined, undefined, undefined, (progress, host, partition) => {
      made.push({ host, partition, progress, stepsAtClaim: [] })
    })
    control.resolve = async () => await new Promise<NameRecord[]>(() => {})
    await expect(timed.get('a.eth', P, false, true)).rejects.toThrow(/within/)
    expect(made[0]?.progress.snapshot().ended).toBe('failed')
  })

  it('reaches the registry with the progress, and with NO_PROGRESS where nobody records', async () => {
    const { sites } = table()
    const registry = (sites as unknown as { registry: ProtocolRegistry }).registry
    const resolve = vi.spyOn(registry, 'resolve')
    const walk = vi.spyOn(registry, 'walk')
    const found = await sites.get('a.eth', P, false, true)
    expect(resolve.mock.calls[0]?.[2]).toBe(found.progress)
    expect(walk.mock.calls[0]?.[2].progress).toBe(found.progress)
    await sites.proveNow('a.eth', P)
    expect(resolve.mock.calls[1]?.[2]).toBe(NO_PROGRESS)
    expect(walk.mock.calls[1]?.[2].progress).toBe(NO_PROGRESS)
  })
})

/** A tunnel's latch the test drives, which counts the watchers a load leaves and tells every watcher of each request: which load a request is for is `TunnelLatch`'s, tested apart. */
function fakeLatch (answered = false) {
  const watchers = new Set<TunnelWatch>()
  let done = answered
  return {
    latch: { hasAnswered: () => done, watch: (_load: object, watch: TunnelWatch) => { watchers.add(watch); return () => { watchers.delete(watch) } } },
    ask: () => { if (!done) [...watchers].forEach((watch) => { watch.asked() }) },
    answer: () => { if (!done) { done = true; [...watchers].forEach((watch) => { watch.answered() }) } },
    waiting: () => watchers.size
  }
}

describe('Sites: the wait for a tunnel that has answered nothing yet', () => {
  const nym = (latch: TunnelOfTable['latch']): TunnelOfTable => ({ name: 'Nym', latch })
  const steps = (found: Made | undefined) => found?.progress.snapshot().steps.map(({ stage, by, label, state, detail }) => ({ stage, by, label, state, detail }))
  const stages = (found: Made | undefined) => steps(found)?.map((step) => step.stage)

  it('lists a connection step first once the load\'s request goes out through the tunnel, and ends it at the first answer', async () => {
    const tunnel = fakeLatch()
    const { sites, made, control } = table(nym(tunnel.latch))
    let answer!: () => void
    control.resolve = async () => await new Promise<NameRecord[]>((resolve) => { answer = () => { resolve([record]) } })
    const loading = sites.get('a.eth', P, false, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(stages(made[0])).toEqual(['name'])
    tunnel.ask()
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', by: 'Nym', label: 'Connecting through Nym', state: 'running' })
    expect(steps(made[0])?.[1]).toMatchObject({ stage: 'name', state: 'running' })
    tunnel.ask()
    expect(stages(made[0])).toEqual(['route', 'name'])
    tunnel.answer()
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', state: 'done', detail: 'connected' })
    answer()
    await loading
    expect(stages(made[0])).toEqual(['route', 'name', 'content'])
    expect(tunnel.waiting()).toBe(0)
  })

  it('lists none for a load that never goes through the tunnel', async () => {
    const tunnel = fakeLatch()
    const { sites, made } = table(nym(tunnel.latch))
    await sites.get('a.eth', P, false, true)
    expect(stages(made[0])).toEqual(['name', 'content'])
  })

  it('lists none, and watches nothing, once the tunnel has answered a request', async () => {
    const tunnel = fakeLatch(true)
    const { sites, made, control } = table(nym(tunnel.latch))
    let during = -1
    control.resolve = async () => { during = tunnel.waiting(); return [record] }
    await sites.get('a.eth', P, false, true)
    expect(during).toBe(0)
    expect(stages(made[0])).toEqual(['name', 'content'])
  })

  it('lists none for the second load after the first one opened the tunnel', async () => {
    const tunnel = fakeLatch()
    const { sites, made, control } = table(nym(tunnel.latch))
    control.resolve = async () => { tunnel.ask(); tunnel.answer(); return [record] }
    await sites.get('a.eth', P, false, true)
    expect(stages(made[0])).toEqual(['route', 'name', 'content'])
    await sites.get('b.eth', P, false, true)
    expect(stages(made[1])).toEqual(['name', 'content'])
  })

  it('ends the step with the load when the tunnel never answered, and leaves no watcher on it', async () => {
    const tunnel = fakeLatch()
    const { sites, made, control } = table(nym(tunnel.latch))
    control.resolve = async () => { tunnel.ask(); throw new Error('the tunnel is down') }
    await expect(sites.get('a.eth', P, false, true)).rejects.toThrow()
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', state: 'failed' })
    expect(tunnel.waiting()).toBe(0)
    const before = JSON.stringify(made[0]?.progress.snapshot())
    tunnel.answer()
    expect(JSON.stringify(made[0]?.progress.snapshot())).toBe(before)
  })

  it('keeps the step open past the mount, for the document\'s own request, until the tunnel answers', async () => {
    const tunnel = fakeLatch()
    const { sites, made, control } = table(nym(tunnel.latch))
    control.resolve = async () => { tunnel.ask(); return [record] }
    await sites.get('a.eth', P, false, true)
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', state: 'running' })
    expect(tunnel.waiting()).toBe(1)
    tunnel.answer()
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', state: 'done', detail: 'connected' })
    expect(tunnel.waiting()).toBe(0)
  })

  it('ends the step with the load when the document went out and the tunnel never answered, and leaves no watcher on it', async () => {
    const tunnel = fakeLatch()
    const { sites, made, control } = table(nym(tunnel.latch))
    control.resolve = async () => { tunnel.ask(); return [record] }
    await sites.get('a.eth', P, false, true)
    made[0]?.progress.end('loaded')
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', state: 'skipped' })
    expect(tunnel.waiting()).toBe(0)
    tunnel.ask()
    expect(stages(made[0])).toEqual(['route', 'name', 'content'])
  })

  it('lets go of the tunnel when a shell read nobody claims ends, and tells nothing of it', async () => {
    const tunnel = fakeLatch()
    const { sites, made, control } = table(nym(tunnel.latch))
    control.resolve = async () => { tunnel.ask(); return [record] }
    await sites.latest('a.eth', P)
    expect(made).toHaveLength(0)
    expect(tunnel.waiting()).toBe(0)
  })

  it('keeps the wait for the tunnel on a shell read that a page load claimed before it ended', async () => {
    const tunnel = fakeLatch()
    const { sites, made, control } = table(nym(tunnel.latch))
    let answer!: () => void
    control.resolve = async () => await new Promise<NameRecord[]>((resolve) => { tunnel.ask(); answer = () => { resolve([record]) } })
    const read = sites.latest('a.eth', P)
    await turn()
    const joined = sites.get('a.eth', P, false, true)
    answer()
    await Promise.all([read, joined])
    expect(made).toHaveLength(1)
    expect(stagesOf(made[0]?.progress)).toEqual(['route', 'name', 'content'])
    expect(tunnel.waiting()).toBe(1)
    tunnel.answer()
    expect(tunnel.waiting()).toBe(0)
  })

  it('lists none for a direct table or a load nobody watches', async () => {
    const direct = table()
    await direct.sites.get('a.eth', P, false, true)
    expect(stages(direct.made[0])).toEqual(['name', 'content'])
    const tunnel = fakeLatch()
    const cold = table(nym(tunnel.latch))
    cold.control.resolve = async () => { tunnel.ask(); return [record] }
    await cold.sites.proveNow('a.eth', P)
    await cold.sites.get('b.eth', undefined, false, true)
    expect(cold.made).toHaveLength(0)
    expect(tunnel.waiting()).toBe(0)
  })
})

describe('Sites: a cold tunnel is waited on by the load whose request goes through it', () => {
  /** A table on a real latch, and a request through the tunnel that is answered once `open` is called. */
  function onOneTunnel (mountsPerPartition?: number) {
    const latch = new TunnelLatch()
    let open!: () => void
    const opened = new Promise<void>((resolve) => { open = resolve })
    const request = latch.watching(async () => { await opened; return new Response('ok') })
    return { latch, open, request, ...table({ name: 'Nym', latch }, mountsPerPartition) }
  }
  /** A resolver answer the test lets through when it likes. */
  function held () {
    let release!: () => void
    const wait = new Promise<void>((resolve) => { release = resolve })
    return { wait, release }
  }
  const loadOf = (made: readonly Made[], host: string): Made | undefined => made.find((found) => found.host === host)
  const stagesOfHost = (made: readonly Made[], host: string): string[] | undefined => stagesOf(loadOf(made, host)?.progress)

  it('lists the step on the load that sends the request and on no other load of the table', async () => {
    const { sites, made, control, request, open } = onOneTunnel()
    const other = held()
    const send = held()
    control.resolve = async (name) => {
      if (name === 'a.eth') {
        await send.wait
        await request('https://gateway.example/a')
      } else await other.wait
      return [record]
    }
    const a = sites.get('a.eth', P, false, true)
    const b = sites.get('b.eth', P, false, true)
    await turn()
    send.release()
    await turn()
    expect(stagesOfHost(made, 'a.eth')).toEqual(['route', 'name'])
    expect(stagesOfHost(made, 'b.eth')).toEqual(['name'])
    open()
    await turn()
    expect(loadOf(made, 'a.eth')?.progress.snapshot().steps[0]).toMatchObject({ stage: 'route', state: 'done', detail: 'connected' })
    expect(stagesOfHost(made, 'b.eth')).toEqual(['name'])
    other.release()
    await Promise.all([a, b])
    expect(stagesOfHost(made, 'a.eth')).toEqual(['route', 'name', 'content'])
    expect(stagesOfHost(made, 'b.eth')).toEqual(['name', 'content'])
  })

  it('lists it on no load for a request that no load sent', async () => {
    const { sites, made, control, request, latch, open } = onOneTunnel()
    const waiting = held()
    control.resolve = async () => { await waiting.wait; return [record] }
    const loading = sites.get('a.eth', P, false, true)
    await turn()
    void request('https://gateway.example/shared-refresh')
    await turn()
    expect(stagesOfHost(made, 'a.eth')).toEqual(['name'])
    expect(latch.watchers()).toBe(1)
    open()
    waiting.release()
    await loading
    expect(stagesOfHost(made, 'a.eth')).toEqual(['name', 'content'])
  })

  it('ends the step at the first answer or with its load, and leaves no watcher', async () => {
    const { sites, made, control, request, latch } = onOneTunnel()
    control.resolve = async () => { void request('https://gateway.example/a'); return [record] }
    await sites.get('a.eth', P, false, true)
    expect(loadOf(made, 'a.eth')?.progress.snapshot().steps[0]).toMatchObject({ stage: 'route', state: 'running' })
    expect(latch.watchers()).toBe(1)
    loadOf(made, 'a.eth')?.progress.end('loaded')
    expect(loadOf(made, 'a.eth')?.progress.snapshot().steps[0]).toMatchObject({ stage: 'route', state: 'skipped' })
    expect(latch.watchers()).toBe(0)
  })

  it('tells nothing of a request a timer sends after the load that started the timer ended', async () => {
    const { sites, made, control, request, latch, open } = onOneTunnel()
    const waiting = held()
    control.resolve = async (name) => {
      if (name === 'a.eth') setTimeout(() => { void request('https://gateway.example/late') }, 20)
      else await waiting.wait
      return [record]
    }
    await sites.get('a.eth', P, false, true)
    loadOf(made, 'a.eth')?.progress.end('loaded')
    const later = sites.get('b.eth', P, false, true)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(stagesOfHost(made, 'b.eth')).toEqual(['name'])
    expect(latch.watchers()).toBe(1)
    open()
    waiting.release()
    await later
  })

  it('attributes the request of a mount that waited for a slot to its own load', async () => {
    const { sites, made, control, request, open } = onOneTunnel(1)
    const first = held()
    control.resolve = async (name) => {
      if (name === 'a.eth') await first.wait
      else void request('https://gateway.example/b')
      return [record]
    }
    const a = sites.get('a.eth', P, false, true)
    const b = sites.get('b.eth', P, false, true)
    await turn()
    expect(stagesOfHost(made, 'b.eth')).toEqual([])
    first.release()
    await a
    loadOf(made, 'a.eth')?.progress.end('loaded')
    await b
    expect(stagesOfHost(made, 'b.eth')).toEqual(['route', 'name', 'content'])
    open()
  })
})
