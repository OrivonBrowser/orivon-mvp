// The pool keys a host by declaration and route: a tunnel's websites are served by an instance on that tunnel's route, beside the host the
// declaration has on its own, and one instance's sleep, end or refusal never touches another's.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createHostPool, hostIdOf } from '../host-pool.js'
import type { HostEvent, HostPool, HostSpec } from '../host-pool.js'
import type { MemoryReading } from '../memory-pressure.js'
import type { TunnelKind } from '../../route/route-state.js'
import { forkRig } from './host-fakes.js'

const ORIGIN = 'https://offer.example'
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id)!
const LOW: MemoryReading = { freeMb: 400, lineMb: 1600 }

const specOf = (id: string, extra: Partial<HostSpec> = {}): HostSpec => ({
  principal: principalOf(id),
  origin: ORIGIN,
  declarationId: id,
  kind: 'installed',
  allowedInPrivate: true,
  background: false,
  egress: true,
  tunnel: false,
  entryUrl: `${ORIGIN}/${id}.html`,
  source: { storage: undefined as never, bundleHash: 'h' },
  ...extra
})

function setup (options: { busy?: (principal: string, route?: TunnelKind) => boolean } = {}) {
  const forks = forkRig()
  const cleared: string[] = []
  const events: Array<[string, HostEvent['kind'], TunnelKind | undefined]> = []
  const memory: { reading: MemoryReading | undefined } = { reading: undefined }
  const clock = { at: 1 }
  const pool: HostPool = createHostPool({
    privateSession: false,
    fork: forks.fork,
    memory: { read: () => memory.reading, repeat: () => () => {} },
    ...(options.busy === undefined ? {} : { busy: options.busy }),
    clearStorage: async (origin, id) => { cleared.push(`${origin}#${id}`) },
    onEvent: (principal, event, route) => { events.push([principal, event.kind, route]) },
    now: () => { clock.at += 1; return clock.at },
    setTimer: () => 0,
    exitWaitMs: 50
  })
  return { pool, forks, cleared, events, memory }
}

const own = async (pool: HostPool, id: string) => await pool.acquire(principalOf(id), () => specOf(id))
const on = async (pool: HostPool, id: string, route: TunnelKind) => await pool.acquire(principalOf(id), () => specOf(id, { route }), route)

describe('hosts keyed by declaration and route', () => {
  it('starts one instance for each route of a declaration, beside its own host, and answers a second acquire on a route from the live one', async () => {
    const { pool, forks } = setup()
    expect((await own(pool, 'node')).ok).toBe(true)
    expect((await on(pool, 'node', 'nym')).ok).toBe(true)
    expect((await on(pool, 'node', 'socks5')).ok).toBe(true)
    expect(forks.fork).toHaveBeenCalledTimes(3)
    expect((await on(pool, 'node', 'nym')).ok).toBe(true)
    expect(forks.fork).toHaveBeenCalledTimes(3)
    expect(forks.fork.mock.calls.map(([spec]) => spec.route)).toEqual([undefined, 'nym', 'socks5'])
    expect(pool.live()).toEqual([principalOf('node')])
  })

  it('tells each host\'s route in the reading, and who holds a port and on which route', async () => {
    const { pool, forks } = setup()
    await own(pool, 'node')
    await on(pool, 'node', 'nym')
    expect(pool.reading().hosts.map((host) => host.route)).toEqual([undefined, 'nym'])
    expect(pool.principalOfPort(forks.ports[1]!)).toBe(principalOf('node'))
    expect(pool.routeOfPort(forks.ports[0]!)).toBeUndefined()
    expect(pool.routeOfPort(forks.ports[1]!)).toBe('nym')
    expect(pool.adapterOf(principalOf('node'), 'nym')?.port).toBe(forks.ports[1])
    expect(pool.adapterOf(principalOf('node'), 'socks5')).toBeUndefined()
  })

  it('tells the process of the host that runs now, for the host of its own and for each route, and none for a host that is not running', async () => {
    const { pool } = setup()
    expect(pool.processInfoOf(principalOf('node'))).toBeUndefined()
    await own(pool, 'node')
    await on(pool, 'node', 'nym')
    expect(pool.processInfoOf(principalOf('node'))).toEqual({ pid: 1000, startedAt: expect.any(Number) as number })
    expect(pool.processInfoOf(principalOf('node'), 'nym')).toEqual({ pid: 1001, startedAt: expect.any(Number) as number })
    expect(pool.processInfoOf(principalOf('node'), 'socks5')).toBeUndefined()
    expect(pool.processInfoOf(principalOf('other'))).toBeUndefined()
    await pool.sleep(principalOf('node'), 'nym')
    expect(pool.processInfoOf(principalOf('node'), 'nym'), 'an instance put to sleep has no process').toBeUndefined()
    expect(pool.processInfoOf(principalOf('node'))?.pid, 'and the host of its own keeps its own').toBe(1000)
  })

  it('refuses an instance of a host that is not an installed one, and throws for one that would run in the background', async () => {
    const { pool } = setup()
    expect(await pool.acquire(principalOf('node'), () => specOf('node', { route: 'nym', kind: 'on-the-fly' }), 'nym')).toEqual({ ok: false, reason: 'unknown' })
    await expect(pool.acquire(principalOf('node'), () => specOf('node', { route: 'nym', background: true }), 'nym')).rejects.toThrow('background')
  })

  it('throws when the spec resolved is for another route than the one asked for', async () => {
    const { pool } = setup()
    await expect(pool.acquire(principalOf('node'), () => specOf('node', { route: 'socks5' }), 'nym')).rejects.toThrow('another route')
    await expect(pool.acquire(principalOf('node'), () => specOf('node', { route: 'nym' }))).rejects.toThrow('another route')
  })

  it('files an instance apart from the host of its own and from the instance on another route: `hostIdOf`', () => {
    const principal = principalOf('node')
    expect(new Set([hostIdOf(principal), hostIdOf(principal, 'nym'), hostIdOf(principal, 'socks5'), hostIdOf(principal, 'integration')]).size).toBe(4)
    expect(hostIdOf(principal)).toBe(principal)
  })
})

describe('sleeping one instance', () => {
  it('puts the instance used longest ago to sleep under memory pressure and leaves the other routes\' hosts running', async () => {
    const { pool, memory } = setup()
    await on(pool, 'node', 'nym')
    await own(pool, 'node')
    await on(pool, 'node', 'socks5')
    memory.reading = LOW
    await pool.checkMemory()
    expect(pool.reading().hosts.map((host) => host.route)).toEqual([undefined, 'socks5'])
    expect(pool.adapterOf(principalOf('node'), 'nym')).toBeUndefined()
    expect(pool.adapterOf(principalOf('node'), 'socks5')).toBeDefined()
    expect(pool.adapterOf(principalOf('node'))).toBeDefined()
  })

  it('never puts to sleep an instance the busy check protects, and asks it with its route', async () => {
    const asked: Array<[string, TunnelKind | undefined]> = []
    const { pool, memory } = setup({ busy: (principal, route) => { asked.push([principal, route]); return route === 'nym' } })
    await on(pool, 'node', 'nym')
    await on(pool, 'node', 'socks5')
    memory.reading = LOW
    await pool.checkMemory()
    expect(pool.adapterOf(principalOf('node'), 'nym')).toBeDefined()
    expect(pool.adapterOf(principalOf('node'), 'socks5')).toBeUndefined()
    expect(asked).toContainEqual([principalOf('node'), 'nym'])
  })

  it('puts to sleep one route\'s instance by `sleep` with its route, and a later acquire starts a new one', async () => {
    const { pool, forks } = setup()
    await own(pool, 'node')
    await on(pool, 'node', 'nym')
    await pool.sleep(principalOf('node'), 'nym')
    expect(pool.adapterOf(principalOf('node'), 'nym')).toBeUndefined()
    expect(pool.adapterOf(principalOf('node'))).toBeDefined()
    expect((await on(pool, 'node', 'nym')).ok).toBe(true)
    expect(forks.fork).toHaveBeenCalledTimes(3)
  })

  it('puts every instance on a route to sleep with `sleepRoutes` and leaves the hosts of their own, for one principal or for all', async () => {
    const { pool } = setup()
    for (const id of ['a', 'b']) {
      await own(pool, id)
      await on(pool, id, 'nym')
    }
    await pool.sleepRoutes(principalOf('a'))
    expect(pool.reading().hosts.map((host) => `${host.principal === principalOf('a') ? 'a' : 'b'}:${host.route ?? 'own'}`)).toEqual(['a:own', 'b:own', 'b:nym'])
    await pool.sleepRoutes()
    expect(pool.reading().hosts.map((host) => host.route)).toEqual([undefined, undefined])
  })

  it('puts every host of a principal to sleep at once with `sleepAtOnce`, the own host and each instance on a route, and no other principal\'s', async () => {
    const { pool } = setup()
    for (const id of ['a', 'b']) {
      await own(pool, id)
      await on(pool, id, 'nym')
    }
    await pool.sleepAtOnce(principalOf('a'))
    expect(pool.reading().hosts.map((host) => `${host.principal === principalOf('a') ? 'a' : 'b'}:${host.route ?? 'own'}`)).toEqual(['b:own', 'b:nym'])
  })

  it('tells the own host and every instance of a principal to leave in the same tick when it is put to sleep at once, though a host that will not leave holds the pool\'s turn', async () => {
    const { pool, forks } = setup()
    await own(pool, 'a')
    await on(pool, 'a', 'nym')
    await on(pool, 'a', 'socks5')
    await own(pool, 'b')
    await on(pool, 'c', 'nym')
    expect(pool.live(), 'a principal with only an instance is live').toEqual([principalOf('a'), principalOf('b'), principalOf('c')])
    forks.hosts[3]!.destroyOnClose = false
    const holding = pool.sleep(principalOf('b'))
    const atOnce = pool.sleepAtOnce(principalOf('a'))
    const instanceOnly = pool.sleepAtOnce(principalOf('c'))
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(forks.hosts.map((host) => host.closes.count), 'a: own, nym, socks5; b: own, held; c: nym').toEqual([1, 1, 1, 1, 1])
    await Promise.all([atOnce, instanceOnly])
    expect(pool.live()).toEqual([principalOf('b')])
    await expect(holding).rejects.toThrow('did not exit')
  })

  it('tells every instance on a route to leave in the same tick when the routes are put to sleep, the own hosts staying, though the pool\'s turn is held', async () => {
    const { pool, forks } = setup()
    await own(pool, 'a')
    await on(pool, 'a', 'nym')
    await own(pool, 'c')
    await on(pool, 'c', 'socks5')
    await own(pool, 'b')
    forks.hosts[4]!.destroyOnClose = false
    const holding = pool.sleep(principalOf('b'))
    const routes = pool.sleepRoutes()
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(forks.hosts.map((host) => host.closes.count), 'a: own, nym; c: own, socks5; b: own, held').toEqual([0, 1, 0, 1, 1])
    await routes
    await expect(holding).rejects.toThrow('did not exit')
    expect(pool.reading().hosts.map((host) => host.route)).toEqual([undefined, undefined, undefined])
  })

  it('tells each exit and start with the route of the host, and none of an instance as the own host\'s', async () => {
    const { pool, events } = setup()
    await own(pool, 'node')
    await on(pool, 'node', 'nym')
    await pool.sleep(principalOf('node'), 'nym')
    expect(events).toContainEqual([principalOf('node'), 'up', undefined])
    expect(events).toContainEqual([principalOf('node'), 'up', 'nym'])
    expect(events).toContainEqual([principalOf('node'), 'exit', 'nym'])
    expect(events).not.toContainEqual([principalOf('node'), 'exit', undefined])
  })
})

describe('ending a declaration', () => {
  it('ends its own host and every instance on a route, clears the declaration\'s sessions once and forgets all of them', async () => {
    const { pool, cleared } = setup()
    await own(pool, 'node')
    await on(pool, 'node', 'nym')
    await on(pool, 'node', 'socks5')
    await own(pool, 'other')
    await pool.end(principalOf('node'))
    expect(cleared).toEqual([`${ORIGIN}#node`])
    expect(pool.reading().hosts.map((host) => host.principal)).toEqual([principalOf('other')])
    expect((await on(pool, 'node', 'nym')).ok).toBe(true)
  })

  it('holds a start of an instance asked for while its declaration is being ended until the end is over, then starts it afresh', async () => {
    const { pool } = setup()
    await on(pool, 'node', 'nym')
    const ending = pool.end(principalOf('node'))
    const started = on(pool, 'node', 'nym')
    await ending
    expect((await started).ok).toBe(true)
  })
})
