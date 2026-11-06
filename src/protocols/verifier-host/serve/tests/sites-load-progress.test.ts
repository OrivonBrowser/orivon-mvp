import { describe, expect, it, vi } from 'vitest'
import { NO_PROGRESS, LoadProgress } from '../../../resolution/progress.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import { RouteMeter, TUNNEL_PROFILE } from '../../../route-pace.js'
import { SITE_TTL_MS, Sites, STALE_SERVE_MS } from '../sites.js'
import type { TunnelOfTable } from '../sites.js'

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
})

describe('Sites: the wait for a tunnel that has carried nothing yet', () => {
  const nym = (meter = new RouteMeter(TUNNEL_PROFILE)): TunnelOfTable => ({ name: 'Nym', route: meter })
  const steps = (found: Made | undefined) => found?.progress.snapshot().steps.map(({ stage, by, label, state, detail }) => ({ stage, by, label, state, detail }))

  it('lists a connection step first while the load waits on a cold tunnel, and ends it at the first request the route carries', async () => {
    const meter = new RouteMeter(TUNNEL_PROFILE)
    const { sites, made, control } = table(nym(meter))
    let answer!: () => void
    control.resolve = async () => await new Promise<NameRecord[]>((resolve) => { answer = () => { resolve([record]) } })
    const loading = sites.get('a.eth', P, false, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', by: 'Nym', label: 'Connecting through Nym', state: 'running' })
    expect(steps(made[0])?.[1]).toMatchObject({ stage: 'name', state: 'running' })
    meter.observeFirstByte(2_000)
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', state: 'done', detail: 'connected' })
    answer()
    await loading
    expect(steps(made[0])?.map((step) => step.stage)).toEqual(['route', 'name', 'content'])
  })

  it('ends the step with the load when the route never carried anything, and leaves no listener on the route', async () => {
    const meter = new RouteMeter(TUNNEL_PROFILE)
    const { sites, made, control } = table(nym(meter))
    control.resolve = async () => { throw new Error('the tunnel is down') }
    await expect(sites.get('a.eth', P, false, true)).rejects.toThrow()
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', state: 'failed' })
    const before = JSON.stringify(made[0]?.progress.snapshot())
    meter.markUp()
    expect(JSON.stringify(made[0]?.progress.snapshot())).toBe(before)
  })

  it('ends the step when the mount finishes without the route having said it carried a request', async () => {
    const { sites, made } = table(nym())
    await sites.get('a.eth', P, false, true)
    expect(steps(made[0])?.[0]).toMatchObject({ stage: 'route', state: 'done' })
  })

  it('lists no step for a route that has carried something, a direct table, or a load nobody watches', async () => {
    const up = new RouteMeter(TUNNEL_PROFILE)
    up.markUp()
    const warm = table(nym(up))
    await warm.sites.get('a.eth', P, false, true)
    expect(steps(warm.made[0])?.map((step) => step.stage)).toEqual(['name', 'content'])
    const direct = table()
    await direct.sites.get('a.eth', P, false, true)
    expect(steps(direct.made[0])?.map((step) => step.stage)).toEqual(['name', 'content'])
    const cold = table(nym())
    await cold.sites.proveNow('a.eth', P)
    await cold.sites.get('b.eth', undefined, false, true)
    expect(cold.made).toHaveLength(0)
  })
})
