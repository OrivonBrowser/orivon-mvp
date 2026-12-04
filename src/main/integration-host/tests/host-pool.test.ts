import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { BACKGROUND_BUDGET_MB, createHostPool, HOST_COST_MB, ON_DEMAND_BUDGET_MB } from '../host-pool.js'
import type { HostBudget, HostEvent, HostPool, HostSpec } from '../host-pool.js'
import { createHostProcess } from '../host-process.js'
import type { HostProcessAdapter } from '../host-process.js'
import { fakeHost, fakePort, forkRig } from './host-fakes.js'

const ORIGIN = 'https://offer.example'
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id)!
/** The room of four page hosts in a pool: the tests that count hosts say how many fit by the budget they give, as the pool does. */
const FOUR_PAGES = 4 * HOST_COST_MB.page
/** A component integration's host, which the pool takes from its `component` alone. */
const COMPONENT = { component: {} as never }

function specOf (id: string, extra: Partial<HostSpec> = {}): HostSpec {
  return {
    principal: principalOf(id),
    origin: ORIGIN,
    declarationId: id,
    kind: 'installed',
    allowedInPrivate: true,
    background: false,
    egress: false,
    tunnel: false,
    entryUrl: `${ORIGIN}/${id}.html`,
    source: { storage: undefined as never, bundleHash: 'h' },
    ...extra
  }
}

interface Setup {
  readonly pool: HostPool
  readonly forks: ReturnType<typeof forkRig>
  readonly cleared: string[]
  /** The kind of host each cleared session belonged to, in the order cleared; `undefined` for a declaration that had no host. */
  readonly clearedKinds: Array<string | undefined>
  readonly timers: Array<() => void>
  readonly clock: { at: number }
  /** The lines the pool wrote to the log. */
  readonly logs: string[]
}

function setup (options: { privateSession?: boolean, exitWaitMs?: number, onEvent?: (principal: string, event: HostEvent) => void, busy?: (principal: string) => boolean, budget?: HostBudget, memoryMb?: (adapter: HostProcessAdapter) => number | undefined } = {}): Setup {
  const forks = forkRig()
  const cleared: string[] = []
  const clearedKinds: Array<string | undefined> = []
  const timers: Array<() => void> = []
  const clock = { at: 1 }
  const logs: string[] = []
  const pool = createHostPool({
    privateSession: options.privateSession ?? false,
    fork: forks.fork,
    budget: options.budget ?? { onDemandMb: FOUR_PAGES, backgroundMb: FOUR_PAGES },
    ...(options.busy === undefined ? {} : { busy: options.busy }),
    ...(options.memoryMb === undefined ? {} : { memoryMb: options.memoryMb }),
    clearStorage: async (origin, id, kind) => { cleared.push(`${origin}#${id}`); clearedKinds.push(kind) },
    now: () => { clock.at += 1; return clock.at },
    setTimer: (callback) => { timers.push(callback); return 0 },
    exitWaitMs: options.exitWaitMs ?? 50,
    log: (message) => { logs.push(message) },
    ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent })
  })
  return { pool, forks, cleared, clearedKinds, timers, clock, logs }
}

const acquire = async (pool: HostPool, id: string, extra: Partial<HostSpec> = {}) => await pool.acquire(principalOf(id), () => specOf(id, extra))

describe('the host pool: how many hosts, and which one sleeps', () => {
  it('starts a host on demand, once, and answers a second acquire from the live one', async () => {
    const { pool, forks } = setup()
    const first = await acquire(pool, 'one')
    expect(first.ok).toBe(true)
    await acquire(pool, 'one')
    expect(forks.fork).toHaveBeenCalledTimes(1)
    expect(pool.live()).toEqual([principalOf('one')])
  })

  it('asks for the spec once its turn comes, so what it reads is what is true then', async () => {
    const { pool } = setup()
    const order: string[] = []
    const first = pool.acquire(principalOf('a'), () => { order.push('a'); return specOf('a') })
    const second = pool.acquire(principalOf('b'), () => { order.push('b'); return specOf('b') })
    expect(order).toEqual([])
    await Promise.all([first, second])
    expect(order).toEqual(['a', 'b'])
  })

  it('refuses a principal the resolver does not know, and one resolved as another', async () => {
    const { pool, forks } = setup()
    expect(await pool.acquire(principalOf('gone'), () => null)).toEqual({ ok: false, reason: 'unknown' })
    await expect(pool.acquire(principalOf('a'), () => specOf('b'))).rejects.toThrow('another principal')
    expect(forks.fork).not.toHaveBeenCalled()
  })

  it('keeps the hosts that fit the budget live and puts the least recently used one to sleep for the next', async () => {
    const { pool, forks } = setup()
    for (const id of ['a', 'b', 'c', 'd']) await acquire(pool, id)
    expect(pool.live()).toHaveLength(4)
    pool.touch(principalOf('a'))
    const fifth = await acquire(pool, 'e')
    expect(fifth.ok).toBe(true)
    expect([...pool.live()].sort()).toEqual(['a', 'c', 'd', 'e'].map(principalOf).sort())
    expect(forks.hosts[1]?.closes.count).toBe(1)
    expect(forks.hosts).toHaveLength(5)
  })

  it('counts a host for each declaration, so one origin\'s many integrations cannot pass the cap', async () => {
    const { pool } = setup()
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) await acquire(pool, id)
    expect(pool.live()).toHaveLength(4)
  })

  it('never puts a background host to sleep for an on-demand one: the two have a budget each', async () => {
    const { pool, forks } = setup()
    for (const id of ['a', 'b', 'c']) await acquire(pool, id, { background: true })
    for (const id of ['d', 'e', 'f', 'g']) await acquire(pool, id)
    expect((await acquire(pool, 'h')).ok).toBe(true)
    expect([...pool.live()].sort()).toEqual(['a', 'b', 'c', 'e', 'f', 'g', 'h'].map(principalOf).sort())
    expect(forks.fork).toHaveBeenCalledTimes(8)
  })

  it('refuses a background host the background budget has no room for, and puts no on-demand host to sleep for it', async () => {
    const { pool, forks } = setup()
    for (const id of ['a', 'b', 'c', 'd']) await acquire(pool, id)
    for (const id of ['w', 'x', 'y', 'z']) await acquire(pool, id, { background: true })
    expect(await acquire(pool, 'v', { background: true })).toEqual({ ok: false, reason: 'at-capacity', pool: 'background' })
    expect(forks.fork).toHaveBeenCalledTimes(8)
    expect(pool.live()).toHaveLength(8)
    expect(pool.reading().lastSlept).toBeUndefined()
  })

  it('never chooses a host that reports itself busy, though it is the least recently used', async () => {
    const { pool } = setup({ busy: (principal) => principal === principalOf('a') })
    for (const id of ['a', 'b', 'c', 'd']) await acquire(pool, id)
    expect((await acquire(pool, 'e')).ok).toBe(true)
    expect(pool.live()).toContain(principalOf('a'))
    expect(pool.live()).not.toContain(principalOf('b'))
  })

  it('starts a host that was put to sleep afresh the next time it is wanted, without a second live one', async () => {
    const { pool, forks } = setup()
    for (const id of ['a', 'b', 'c', 'd', 'e']) await acquire(pool, id)
    expect(pool.live()).not.toContain(principalOf('a'))
    const again = await acquire(pool, 'a')
    expect(again.ok).toBe(true)
    expect(forks.hosts).toHaveLength(6)
    expect(pool.live()).toHaveLength(4)
  })

  it('counts a crashed host that waits to be started again as live, so the restart cannot pass the cap', async () => {
    const { pool, forks, timers } = setup()
    for (const id of ['a', 'b', 'c', 'd']) await acquire(pool, id)
    forks.hosts[0]?.gone(139)
    expect(pool.live()).not.toContain(principalOf('a'))
    await acquire(pool, 'e')
    expect(timers.length).toBeGreaterThan(0)
    timers.forEach((timer) => { timer() })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    const forked = forks.hosts.length
    expect(pool.live().length).toBeLessThanOrEqual(4)
    expect(forked).toBeLessThanOrEqual(7)
  })

  it('does not bring a crashed host back once its integration is gone, because the spec is read again at the restart', async () => {
    const { pool, forks, timers } = setup()
    let present = true
    await pool.acquire(principalOf('a'), () => present ? specOf('a') : null)
    present = false
    forks.hosts[0]?.gone(139)
    expect(timers.length).toBeGreaterThan(0)
    timers.splice(0).forEach((timer) => { timer() })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(forks.fork).toHaveBeenCalledTimes(1)
    expect(pool.live()).toEqual([])
    timers.splice(0).forEach((timer) => { timer() })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(forks.fork).toHaveBeenCalledTimes(1)
  })

  it('starts a crashed host again after its integration was off and is back, though the restart found it gone', async () => {
    const { pool, forks, timers } = setup()
    let present = true
    await pool.acquire(principalOf('a'), () => present ? specOf('a') : null)
    present = false
    forks.hosts[0]?.gone(139)
    timers.splice(0).forEach((timer) => { timer() })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(forks.fork).toHaveBeenCalledTimes(1)
    present = true
    expect((await pool.acquire(principalOf('a'), () => specOf('a'))).ok).toBe(true)
    expect(forks.fork).toHaveBeenCalledTimes(2)
  })

  it('does not start a host whose integration went off while the acquire waited for room', async () => {
    const { pool, forks } = setup({ exitWaitMs: 1000 })
    for (const id of ['a', 'b', 'c', 'd']) await acquire(pool, id)
    forks.hosts[0]!.destroyOnClose = false
    let present = true
    const wanted = pool.acquire(principalOf('e'), () => present ? specOf('e') : null)
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    present = false
    forks.hosts[0]!.gone(0)
    expect(await wanted).toEqual({ ok: false, reason: 'unknown' })
    expect(forks.hosts).toHaveLength(4)
  })

  it('does not restart a host that could not open, and frees its place', async () => {
    const timers: Array<() => void> = []
    const fork = vi.fn((): ReturnType<typeof createHostProcess> => createHostProcess({ open: async () => { throw new Error('no session') }, channel: () => ({ port1: fakePort(), port2: '' }) }))
    const pool = createHostPool({ privateSession: false, fork, clearStorage: async () => {}, setTimer: (callback) => { timers.push(callback); return 0 }, exitWaitMs: 50 })
    expect((await acquire(pool, 'a')).ok).toBe(false)
    timers.splice(0).forEach((timer) => { timer() })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(fork).toHaveBeenCalledTimes(1)
  })

  it('answers at-capacity, and does not wait for ever, when the host to put to sleep will not exit', async () => {
    const { pool, forks } = setup({ exitWaitMs: 20 })
    for (const id of ['a', 'b', 'c', 'd']) await acquire(pool, id)
    forks.hosts[0]!.destroyOnClose = false
    expect(await acquire(pool, 'e')).toEqual({ ok: false, reason: 'at-capacity', pool: 'on-demand' })
    expect(forks.fork).toHaveBeenCalledTimes(4)
  })

  it('says why a host could not open', async () => {
    const forks = forkRig()
    const pool = createHostPool({
      privateSession: false,
      fork: () => createHostProcess({ open: async () => { throw new Error('the session could not be confined') }, channel: () => ({ port1: fakePort(), port2: '' }) }),
      clearStorage: async () => {},
      setTimer: () => 0,
      exitWaitMs: 50
    })
    expect(await acquire(pool, 'a')).toEqual({ ok: false, reason: 'failed', detail: 'the session could not be confined' })
    expect(forks.fork).not.toHaveBeenCalled()
  })

  it('tells the principal of a host from the port its channel holds', async () => {
    const { pool, forks } = setup()
    await acquire(pool, 'a')
    await acquire(pool, 'b')
    expect(pool.principalOfPort(forks.ports[0]!)).toBe(principalOf('a'))
    expect(pool.principalOfPort(forks.ports[1]!)).toBe(principalOf('b'))
    expect(pool.principalOfPort(fakePort())).toBeUndefined()
  })
})

describe('the host pool: what a host costs', () => {
  const live = (pool: HostPool): string[] => [...pool.live()].sort()
  const named = (...ids: string[]): string[] => ids.map(principalOf).sort()

  it('keeps six page hosts or five component hosts at once on the budget it ships with, and the next puts the least recently used to sleep', async () => {
    expect(6 * HOST_COST_MB.page).toBeLessThanOrEqual(ON_DEMAND_BUDGET_MB)
    expect(7 * HOST_COST_MB.page).toBeGreaterThan(ON_DEMAND_BUDGET_MB)
    expect(5 * HOST_COST_MB.component).toBeLessThanOrEqual(ON_DEMAND_BUDGET_MB)
    expect(6 * HOST_COST_MB.component).toBeGreaterThan(ON_DEMAND_BUDGET_MB)
    const pages = setup({ budget: {} })
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) await acquire(pages.pool, id)
    expect(pages.pool.live()).toHaveLength(6)
    await acquire(pages.pool, 'g')
    expect(live(pages.pool)).toEqual(named('b', 'c', 'd', 'e', 'f', 'g'))
    const components = setup({ budget: {} })
    for (const id of ['a', 'b', 'c', 'd', 'e']) await acquire(components.pool, id, COMPONENT)
    expect(components.pool.live()).toHaveLength(5)
    await acquire(components.pool, 'f', COMPONENT)
    expect(live(components.pool)).toEqual(named('b', 'c', 'd', 'e', 'f'))
  })

  it('counts a component host for more than a page host, and a mix by what each costs', async () => {
    const { pool } = setup({ budget: { onDemandMb: 2 * HOST_COST_MB.page + 2 * HOST_COST_MB.component } })
    for (const id of ['a', 'b']) await acquire(pool, id)
    for (const id of ['c', 'd']) await acquire(pool, id, COMPONENT)
    expect(pool.live()).toHaveLength(4)
    expect(pool.reading().pools['on-demand'].usedMb).toBe(2 * HOST_COST_MB.page + 2 * HOST_COST_MB.component)
    await acquire(pool, 'e')
    expect(live(pool)).toEqual(named('b', 'c', 'd', 'e'))
  })

  it('puts to sleep as many hosts, least recently used first, as the one that wants room costs', async () => {
    const { pool, forks } = setup({ budget: { onDemandMb: 100 } })
    for (const id of ['a', 'b', 'c', 'd']) await acquire(pool, id)
    pool.touch(principalOf('a'))
    expect((await acquire(pool, 'e', COMPONENT)).ok).toBe(true)
    expect(live(pool)).toEqual(named('a', 'd', 'e'))
    expect(forks.hosts.map((host) => host.closes.count)).toEqual([0, 1, 1, 0, 0])
  })

  it('refuses a host dearer than its whole pool without putting anything to sleep for it', async () => {
    const { pool, forks } = setup({ budget: { onDemandMb: 30 } })
    expect((await acquire(pool, 'a')).ok).toBe(true)
    expect(await acquire(pool, 'big', COMPONENT)).toEqual({ ok: false, reason: 'at-capacity', pool: 'on-demand' })
    expect(live(pool)).toEqual(named('a'))
    expect(forks.fork).toHaveBeenCalledTimes(1)
  })

  it('counts a background host in the background pool only, whatever the on-demand pool holds', async () => {
    const { pool } = setup({ budget: { onDemandMb: HOST_COST_MB.page, backgroundMb: 2 * HOST_COST_MB.component } })
    await acquire(pool, 'o')
    for (const id of ['a', 'b']) await acquire(pool, id, { ...COMPONENT, background: true })
    expect(live(pool)).toEqual(named('o', 'a', 'b'))
    expect(await acquire(pool, 'c', { background: true })).toEqual({ ok: false, reason: 'at-capacity', pool: 'background' })
    expect((await acquire(pool, 'p')).ok).toBe(true)
    expect(live(pool)).toEqual(named('p', 'a', 'b'))
  })

  it('counts a host by the pool its spec names when it starts, so Background execution switched on moves it', async () => {
    const { pool } = setup({ budget: { onDemandMb: HOST_COST_MB.page, backgroundMb: HOST_COST_MB.page } })
    await acquire(pool, 'a')
    await pool.sleep(principalOf('a'))
    expect((await acquire(pool, 'a', { background: true })).ok).toBe(true)
    expect(pool.reading().pools.background.hosts.map((host) => host.principal)).toEqual([principalOf('a')])
    expect(pool.reading().pools['on-demand'].hosts).toEqual([])
    expect((await acquire(pool, 'b')).ok).toBe(true)
    expect(live(pool)).toEqual(named('a', 'b'))
  })

  it('reads the pool\'s room again when what it waited for made the host another kind', async () => {
    const { pool } = setup({ exitWaitMs: 1000, budget: { onDemandMb: 2 * HOST_COST_MB.page, backgroundMb: HOST_COST_MB.page } })
    for (const id of ['a', 'b']) await acquire(pool, id)
    let asked = 0
    const wanted = pool.acquire(principalOf('c'), () => { asked += 1; return specOf('c', { background: asked > 1 }) })
    expect(await wanted).toEqual({ ok: true, adapter: expect.anything() })
    expect(pool.reading().pools.background.hosts.map((host) => host.principal)).toEqual([principalOf('c')])
  })

  it('counts a host that waits to be started again, so its restart cannot pass the budget', async () => {
    const { pool, forks } = setup()
    for (const id of ['a', 'b', 'c', 'd']) await acquire(pool, id)
    forks.hosts[0]?.gone(139)
    expect(pool.reading().pools['on-demand'].hosts.map((host) => host.state)).toEqual(['restarting', 'live', 'live', 'live'])
    expect(pool.reading().pools['on-demand'].usedMb).toBe(FOUR_PAGES)
  })

  it('says what each host costs, which pool it is in, and the last refusal and the last host put to sleep for room', async () => {
    const { pool } = setup({ budget: { onDemandMb: 2 * HOST_COST_MB.page, backgroundMb: HOST_COST_MB.component } })
    expect(pool.reading()).toEqual({ pools: { background: { budgetMb: HOST_COST_MB.component, usedMb: 0, hosts: [] }, 'on-demand': { budgetMb: 2 * HOST_COST_MB.page, usedMb: 0, hosts: [] } } })
    await acquire(pool, 'w', { ...COMPONENT, background: true })
    await acquire(pool, 'a')
    await acquire(pool, 'b', { kind: 'on-the-fly' })
    await acquire(pool, 'c')
    await acquire(pool, 'x', { background: true })
    const reading = pool.reading()
    expect(reading.pools.background.hosts).toEqual([{ principal: principalOf('w'), kind: 'component', pool: 'background', costMb: HOST_COST_MB.component, source: 'installed', state: 'live' }])
    expect(reading.pools['on-demand'].hosts).toEqual([
      { principal: principalOf('b'), kind: 'page', pool: 'on-demand', costMb: HOST_COST_MB.page, source: 'on-the-fly', state: 'live' },
      { principal: principalOf('c'), kind: 'page', pool: 'on-demand', costMb: HOST_COST_MB.page, source: 'installed', state: 'live' }
    ])
    expect(reading.lastSlept).toEqual({ pool: 'on-demand', kind: 'page', costMb: HOST_COST_MB.page, usedMb: 2 * HOST_COST_MB.page, budgetMb: 2 * HOST_COST_MB.page, forKind: 'page', forCostMb: HOST_COST_MB.page })
    expect(reading.lastRefused).toEqual({ pool: 'background', kind: 'page', costMb: HOST_COST_MB.page, usedMb: HOST_COST_MB.component, budgetMb: HOST_COST_MB.component })
  })

  it('has a budget for each pool that holds the hosts measured at launch', () => {
    expect(BACKGROUND_BUDGET_MB).toBeGreaterThan(ON_DEMAND_BUDGET_MB)
  })

  it('has background room for a page that holds a whole node and for pages beside it', () => {
    expect(300 + 4 * HOST_COST_MB.page).toBeLessThanOrEqual(BACKGROUND_BUDGET_MB)
  })
})

describe('the host pool: a host counts for what its process holds', () => {
  const held = new Map<number, number>()
  const memoryMb = (adapter: HostProcessAdapter): number | undefined => held.get(adapter.pid ?? -1)
  const live = (pool: HostPool): string[] => [...pool.live()].sort()

  it('counts a live page host for the more of what it measures and its kind\'s cost, whatever it runs', async () => {
    held.clear()
    const { pool } = setup({ memoryMb, budget: { backgroundMb: 400, onDemandMb: 400 } })
    await acquire(pool, 'big', { background: true })
    await acquire(pool, 'small', { background: true })
    held.set(1000, 300)
    held.set(1001, 3)
    const reading = pool.reading().pools.background
    expect(reading.hosts.map((host) => host.costMb)).toEqual([300, HOST_COST_MB.page])
    expect(reading.usedMb).toBe(300 + HOST_COST_MB.page)
  })

  it('refuses a background start the measured host leaves no room for, and puts no on-demand host to sleep for it', async () => {
    held.clear()
    const { pool } = setup({ memoryMb, budget: { backgroundMb: 300, onDemandMb: 300 } })
    await acquire(pool, 'o')
    await acquire(pool, 'node', { background: true })
    expect((await acquire(pool, 'next', { background: true })).ok).toBe(true)
    held.set(1001, 290)
    expect(await acquire(pool, 'last', { background: true })).toEqual({ ok: false, reason: 'at-capacity', pool: 'background' })
    expect(live(pool)).toHaveLength(3)
    expect(pool.reading().lastRefused).toMatchObject({ pool: 'background', usedMb: 290 + HOST_COST_MB.page, budgetMb: 300 })
  })

  it('puts on-demand hosts to sleep, least recently used first, until a measured host\'s room is free', async () => {
    held.clear()
    const { pool } = setup({ memoryMb, budget: { onDemandMb: 100 } })
    for (const id of ['a', 'b']) await acquire(pool, id)
    held.set(1001, 90)
    pool.touch(principalOf('b'))
    expect((await acquire(pool, 'c')).ok).toBe(true)
    expect(live(pool)).toEqual([principalOf('c')])
  })

  it('counts a host by its kind\'s cost while the reader knows nothing of it, and when there is no reader', async () => {
    held.clear()
    const { pool } = setup({ memoryMb: () => undefined })
    await acquire(pool, 'a')
    expect(pool.reading().pools['on-demand'].usedMb).toBe(HOST_COST_MB.page)
    const noReader = setup()
    await acquire(noReader.pool, 'a')
    expect(noReader.pool.reading().pools['on-demand'].usedMb).toBe(HOST_COST_MB.page)
  })
})

describe('the host pool in a private window', () => {
  it('hosts an installed integration only when the person allowed it there', async () => {
    const { pool, forks } = setup({ privateSession: true })
    expect(await acquire(pool, 'denied', { allowedInPrivate: false })).toEqual({ ok: false, reason: 'private-window' })
    expect(forks.fork).not.toHaveBeenCalled()
    expect((await acquire(pool, 'allowed', { allowedInPrivate: true })).ok).toBe(true)
  })

  it('hosts an on-the-fly integration whatever an installed row of that name would be allowed', async () => {
    const { pool } = setup({ privateSession: true })
    expect((await acquire(pool, 'otf', { kind: 'on-the-fly', allowedInPrivate: false })).ok).toBe(true)
  })

  it('reads the switch only in a private window', async () => {
    const { pool } = setup({ privateSession: false })
    expect((await acquire(pool, 'a', { allowedInPrivate: false })).ok).toBe(true)
  })
})

describe('ending a host', () => {
  it('stops it, waits for the exit, clears its session, and only then lets a new host of the declaration start', async () => {
    const { pool, forks, cleared, timers } = setup()
    await acquire(pool, 'a')
    const events: string[] = []
    const closing = pool.end(principalOf('a')).then(() => { events.push('ended') })
    const reopened = acquire(pool, 'a').then(() => { events.push('reopened') })
    await Promise.all([closing, reopened])
    expect(events).toEqual(['ended', 'reopened'])
    expect(cleared).toEqual([`${ORIGIN}#a`])
    expect(forks.hosts).toHaveLength(2)
    expect(forks.hosts[0]?.closes.count).toBe(1)
    expect(timers).toEqual([])
  })

  it('does not bring the host back on the supervisor\'s backoff', async () => {
    const { pool, forks, timers } = setup()
    await acquire(pool, 'a')
    await pool.end(principalOf('a'))
    timers.forEach((timer) => { timer() })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(forks.fork).toHaveBeenCalledTimes(1)
    expect(pool.live()).toEqual([])
  })

  it('clears the session of the kind of host it ended, and of every kind when there was none', async () => {
    const { pool, clearedKinds } = setup()
    await acquire(pool, 'otf', { kind: 'on-the-fly' })
    await pool.end(principalOf('otf'))
    await acquire(pool, 'plain')
    await pool.end(principalOf('plain'))
    await pool.end(principalOf('never-started'))
    expect(clearedKinds).toEqual(['on-the-fly', 'installed', undefined])
  })

  it('leaves a host of the other kind alone when told which kind to end, and clears the session of the kind asked for when none runs', async () => {
    const { pool, clearedKinds, forks } = setup()
    await acquire(pool, 'x', { kind: 'installed' })
    await pool.end(principalOf('x'), 'on-the-fly')
    expect(clearedKinds).toEqual([])
    expect(forks.hosts[0]?.closes.count).toBe(0)
    await pool.end(principalOf('never-started'), 'on-the-fly')
    expect(clearedKinds).toEqual(['on-the-fly'])
  })

  it('stops a host of the other kind, session cleared, before it starts the one now resolved', async () => {
    const { pool, clearedKinds, forks } = setup()
    await acquire(pool, 'x', { kind: 'on-the-fly' })
    expect((await acquire(pool, 'x', { kind: 'installed' })).ok).toBe(true)
    expect(clearedKinds).toEqual(['on-the-fly'])
    expect(forks.hosts).toHaveLength(2)
    expect(forks.hosts[0]?.closes.count).toBe(1)
  })

  it('clears the session of a declaration that has no host, because a reinstall must start empty', async () => {
    const { pool, cleared, forks } = setup()
    await pool.end(principalOf('never-started'))
    expect(cleared).toEqual([`${ORIGIN}#never-started`])
    expect(forks.fork).not.toHaveBeenCalled()
  })

  it('clears the session of a host that was put to sleep', async () => {
    const { pool, cleared } = setup()
    for (const id of ['a', 'b', 'c', 'd', 'e']) await acquire(pool, id)
    await pool.end(principalOf('a'))
    expect(cleared).toEqual([`${ORIGIN}#a`])
  })

  it('refuses a principal that is not an integration\'s', async () => {
    const { pool, cleared } = setup()
    await expect(pool.end(ORIGIN)).rejects.toThrow('only an integration')
    await expect(pool.end('internal:browser')).rejects.toThrow('only an integration')
    expect(cleared).toEqual([])
  })

  it('rejects when the process does not exit, clears nothing, and refuses a new host of it meanwhile', async () => {
    const { pool, forks, cleared } = setup({ exitWaitMs: 20 })
    await acquire(pool, 'a')
    forks.hosts[0]!.destroyOnClose = false
    await expect(pool.end(principalOf('a'))).rejects.toThrow('did not exit')
    expect(cleared).toEqual([])
    expect(await acquire(pool, 'a')).toEqual({ ok: false, reason: 'ending' })
    forks.hosts[0]!.gone(0)
    await pool.end(principalOf('a'))
    expect(cleared).toEqual([`${ORIGIN}#a`])
    expect((await acquire(pool, 'a')).ok).toBe(true)
  })

  it('shares one end between two callers', async () => {
    const { pool, cleared } = setup()
    await acquire(pool, 'a')
    await Promise.all([pool.end(principalOf('a')), pool.end(principalOf('a'))])
    expect(cleared).toHaveLength(1)
  })
})

describe('shutting the pool down', () => {
  it('stops every host without clearing a session, and starts none afterwards', async () => {
    const { pool, forks, cleared } = setup()
    await acquire(pool, 'a')
    await acquire(pool, 'b')
    await pool.shutdown()
    expect(forks.hosts.map((host) => host.closes.count)).toEqual([1, 1])
    expect(cleared).toEqual([])
    expect(await acquire(pool, 'c')).toEqual({ ok: false, reason: 'closed' })
    expect(vi.isMockFunction(forks.fork)).toBe(true)
    expect(fakeHost().opened.pid).toBe(1234)
  })
})

describe('putting a host to sleep', () => {
  it('ends its process, keeps its session, and starts a new host the next time it is wanted', async () => {
    const { pool, forks, cleared, timers } = setup()
    await acquire(pool, 'a')
    await pool.sleep(principalOf('a'))
    expect(pool.live()).toEqual([])
    expect(forks.hosts[0]?.closes.count).toBe(1)
    expect(cleared).toEqual([])
    timers.splice(0).forEach((timer) => { timer() })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(forks.fork).toHaveBeenCalledTimes(1)
    expect((await acquire(pool, 'a')).ok).toBe(true)
    expect(forks.hosts).toHaveLength(2)
  })

  it('does nothing for a principal with no host', async () => {
    const { pool, forks } = setup()
    await pool.sleep(principalOf('never'))
    expect(forks.fork).not.toHaveBeenCalled()
  })

  it('does not wait for ever for a host that will not leave', async () => {
    const { pool, forks } = setup({ exitWaitMs: 20 })
    await acquire(pool, 'a')
    forks.hosts[0]!.destroyOnClose = false
    await expect(pool.sleep(principalOf('a'))).rejects.toThrow('did not exit')
  })

  it('leaves a host that is being ended to the end', async () => {
    const { pool, cleared } = setup()
    await acquire(pool, 'a')
    const ending = pool.end(principalOf('a'))
    await pool.sleep(principalOf('a'))
    await ending
    expect(cleared).toEqual([`${ORIGIN}#a`])
  })
})

describe('telling what became of each host', () => {
  const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

  it('says a host is up when its document is, and gone when it leaves, and that it stopped on its own when it crashed', async () => {
    const events: string[] = []
    const { pool, forks } = setup({ onEvent: (principal, event) => { events.push(`${principal.slice(-1)} ${event.kind}${event.kind === 'down' ? `:${String(event.restarting)}` : ''}`) } })
    await acquire(pool, 'a')
    await settle()
    expect(events).toEqual(['a up'])
    forks.hosts[0]?.gone(139)
    expect(events).toEqual(['a up', 'a exit', 'a down:true'])
  })

  it('says a host put to sleep is gone, and never that it crashed', async () => {
    const events: string[] = []
    const { pool } = setup({ onEvent: (_principal, event) => { events.push(event.kind) } })
    await acquire(pool, 'a')
    await pool.sleep(principalOf('a'))
    expect(events).toEqual(['up', 'exit'])
  })

  it('says a host that is ended stopped for good', async () => {
    const downs: boolean[] = []
    const { pool } = setup({ onEvent: (_principal, event) => { if (event.kind === 'down') downs.push(event.restarting) } })
    await acquire(pool, 'a')
    await pool.end(principalOf('a'))
    expect(downs).toEqual([false])
  })

  it('says the restart of a crashed host is up too', async () => {
    const events: string[] = []
    const { pool, forks, timers } = setup({ onEvent: (_principal, event) => { events.push(event.kind) } })
    await acquire(pool, 'a')
    forks.hosts[0]?.gone(139)
    timers.splice(0).forEach((timer) => { timer() })
    await settle()
    await settle()
    expect(events).toEqual(['up', 'exit', 'down', 'up'])
  })
})

describe('the log line of a host that is gone', () => {
  it('keeps the lines of an installed host: a crash that will be started again, and the end the pool asked for, which left with code 0', async () => {
    const { pool, forks, logs } = setup()
    await acquire(pool, 'a')
    forks.hosts[0]?.gone(139)
    expect(logs).toEqual([`[integration-host] ${principalOf('a')}: the integration host exited with code 139; it will be started again`])
    await acquire(pool, 'b')
    await pool.end(principalOf('b'))
    expect(logs.at(-1)).toBe(`[integration-host] ${principalOf('b')}: the integration host exited with code 0`)
  })

  it('writes nothing when a test host of an install ends once the check is done, which is the check finishing', async () => {
    const { pool, logs } = setup()
    await acquire(pool, 'check', { kind: 'install-check' })
    await pool.end(principalOf('check'))
    expect(logs).toEqual([])
  })

  it('still says a test host crashed', async () => {
    const { pool, forks, logs } = setup()
    await acquire(pool, 'check', { kind: 'install-check' })
    forks.hosts[0]?.gone(139)
    expect(logs).toEqual([`[integration-host] ${principalOf('check')}: the integration host exited with code 139; it will be started again`])
  })

  it('keeps saying that a test host that was ended exited with a code that is not 0', async () => {
    const { pool, forks, logs } = setup()
    await acquire(pool, 'check', { kind: 'install-check' })
    forks.hosts[0]!.destroyOnClose = false
    const ending = pool.end(principalOf('check'))
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    forks.hosts[0]?.gone(1)
    await ending
    expect(logs).toEqual([`[integration-host] ${principalOf('check')}: the integration host exited with code 1`])
  })
})
