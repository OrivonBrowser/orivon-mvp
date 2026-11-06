import { describe, expect, it, vi } from 'vitest'
import { NO_PROGRESS, LoadProgress } from '../../../resolution/progress.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import { SITE_TTL_MS, Sites, STALE_SERVE_MS } from '../sites.js'
import type { TunnelOfTable } from '../sites.js'
import type { TunnelWatch } from '../../tunnel-latch.js'

const P = 'https://top.example'
const CID_A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: { kind: 'ipfs', cid: CID_A }, provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { kind: 'ipfs', cid: CID_A }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

interface Made { readonly host: string, readonly partition: string, readonly progress: LoadProgress }

/** A table whose loads are each given a `LoadProgress` the test can read, and a name that resolves through one resolver and one source until told otherwise. */
function table (tunnel?: TunnelOfTable): { sites: Sites, made: Made[], control: { resolve: () => Promise<NameRecord[]> }, clock: { now: number } } {
  const made: Made[] = []
  const control = { resolve: async (): Promise<NameRecord[]> => [record] }
  const clock = { now: 0 }
  const resolver: NameResolver = { id: 'stub', title: 'ENS', namespaces: ['.eth'], resolve: async () => await control.resolve() }
  const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [{ row: 'ipfs-node', gatherer }] })])
  const sites = new Sites(registry, () => clock.now, undefined, undefined, undefined, undefined, undefined, undefined, (host, partition) => {
    const progress = new LoadProgress()
    made.push({ host, partition, progress })
    return progress
  }, tunnel)
  return { sites, made, control, clock }
}

describe('Sites: the steps of a load', () => {
  it('makes one LoadProgress for a page load, for its host and partition, and lists the name and content steps in it', async () => {
    const { sites, made } = table()
    const found = await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ host: 'a.eth', partition: P })
    expect(found.progress).toBe(made[0]?.progress)
    const snapshot = made[0]?.progress.snapshot()
    expect(snapshot?.steps.map(({ stage, by, state }) => [stage, by, state])).toEqual([['name', 'ENS', 'done'], ['content', "Orivon's IPFS node", 'done']])
  })

  it('leaves the load open once the site is mounted: the page step and the end are the server\'s', async () => {
    const { sites, made } = table()
    await sites.get('a.eth', P, false, true)
    expect(made[0]?.progress.snapshot().ended).toBeUndefined()
  })

  it('shares one LoadProgress between loads that join the same mount', async () => {
    const { sites, made, control } = table()
    let answer!: () => void
    control.resolve = async () => await new Promise<NameRecord[]>((resolve) => { answer = () => { resolve([record]) } })
    const first = sites.get('a.eth', P, false, true)
    const second = sites.get('a.eth', P, false, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    answer()
    const [one, two] = await Promise.all([first, second])
    expect(made).toHaveLength(1)
    expect(one.progress).toBe(two.progress)
  })

  it('makes none for a mount served from what is kept', async () => {
    const { sites, made, clock } = table()
    await sites.get('a.eth', P, false, true)
    await sites.get('a.eth', P, false, true)
    clock.now = SITE_TTL_MS + 1
    await sites.get('a.eth', P, false, true)
    await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(1)
  })

  it('makes none for the re-prove that refreshes a stale name in the background, nor for an update check', async () => {
    const { sites, made, clock } = table()
    await sites.get('a.eth', P, false, true)
    clock.now = SITE_TTL_MS + 1
    await sites.get('a.eth', P, false, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await sites.proveNow('a.eth', P)
    await sites.latest('a.eth', P)
    expect(made).toHaveLength(1)
  })

  it('makes none for a mount that is not a page load, a mount with no partition, or a load of records the caller fixed', async () => {
    const { sites, made } = table()
    await sites.get('a.eth', P)
    await sites.get('b.eth', undefined, false, true)
    await sites.latest('c.eth', P)
    await sites.proveNow('d.eth', P)
    await sites.getRecords('e', { names: { name: 'e', records: [record], resolver: 'fixed' } as never, party: 'someone' }, P)
    expect(made).toHaveLength(0)
  })

  it('makes one for the page load of a name whose kept mount is too old to serve', async () => {
    const { sites, made, clock } = table()
    await sites.get('a.eth', P, false, true)
    clock.now = STALE_SERVE_MS + 1
    await sites.get('a.eth', P, false, true)
    expect(made).toHaveLength(2)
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
    const { sites, made, control } = table()
    const timed = new Sites((sites as unknown as { registry: ProtocolRegistry }).registry, undefined, 20, undefined, undefined, undefined, undefined, undefined, (host, partition) => {
      const progress = new LoadProgress()
      made.push({ host, partition, progress })
      return progress
    })
    control.resolve = async () => await new Promise<NameRecord[]>(() => {})
    await expect(timed.get('a.eth', P, false, true)).rejects.toThrow(/within/)
    expect(made[0]?.progress.snapshot().ended).toBe('failed')
  })

  it('reaches the registry with the progress, and with NO_PROGRESS where nobody watches', async () => {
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

  it('lists the steps of the mount the shell asks for ahead of the page, and the page\'s own document joins it', async () => {
    const { sites, made, control } = table()
    let answer!: () => void
    control.resolve = async () => await new Promise<NameRecord[]>((resolve) => { answer = () => { resolve([record]) } })
    const ahead = sites.latest('a.eth', P, false, undefined, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const document = sites.get('a.eth', P, false, true)
    answer()
    const [first, second] = await Promise.all([ahead, document])
    expect(made).toHaveLength(1)
    expect(first.progress).toBe(made[0]?.progress)
    expect(second.progress).toBe(first.progress)
    expect(made[0]?.progress.snapshot().steps.map((step) => step.stage)).toEqual(['name', 'content'])
  })

  it('lists none for a read that is no page being opened: a plain latest, a re-prove, a name with no partition', async () => {
    const { sites, made } = table()
    await sites.latest('a.eth', P)
    await sites.proveNow('a.eth', P)
    await sites.get('b.eth', undefined, false, true)
    expect(made).toEqual([])
  })
})

/** A tunnel's latch the test drives, which counts the watchers a load leaves. */
function fakeLatch (answered = false) {
  const watchers = new Set<TunnelWatch>()
  let done = answered
  return {
    latch: { hasAnswered: () => done, watch: (watch: TunnelWatch) => { watchers.add(watch); return () => { watchers.delete(watch) } } },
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
