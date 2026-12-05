import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { hostLabel } from '../host-label.js'
import { REFUSAL_LINES_UP_TO, createHostPool } from '../host-pool.js'
import type { HostEvent, HostPool, HostSpec } from '../host-pool.js'
import { createHostProcess } from '../host-process.js'
import { MEMORY_CHECK_MS } from '../memory-pressure.js'
import type { MemoryReading } from '../memory-pressure.js'
import { fakeHost, fakePort, forkRig } from './host-fakes.js'

const ORIGIN = 'https://offer.example'
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id)!
/** The machine short of memory, and with memory to spare: the line is 10% of the machine's. */
const LOW: MemoryReading = { freeMb: 400, lineMb: 1600 }
const ENOUGH: MemoryReading = { freeMb: 4000, lineMb: 1600 }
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
  /** What the pool reads of the machine's memory: set `reading` to change the answer (undefined: it cannot be read). */
  readonly memory: { reading: MemoryReading | undefined }
  /** The memory check the pool asked to have repeated, how often, and how many times it was stopped. */
  readonly repeated: { readonly runs: Array<() => void>, readonly everyMs: number[], stops: number }
}

function setup (options: { privateSession?: boolean, exitWaitMs?: number, onEvent?: (principal: string, event: HostEvent) => void, busy?: (principal: string) => boolean } = {}): Setup {
  const forks = forkRig()
  const cleared: string[] = []
  const clearedKinds: Array<string | undefined> = []
  const timers: Array<() => void> = []
  const clock = { at: 1 }
  const logs: string[] = []
  const memory: Setup['memory'] = { reading: ENOUGH }
  const repeated: Setup['repeated'] = { runs: [], everyMs: [], stops: 0 }
  const pool = createHostPool({
    privateSession: options.privateSession ?? false,
    fork: forks.fork,
    memory: { read: () => memory.reading, repeat: (run, ms) => { repeated.runs.push(run); repeated.everyMs.push(ms); return () => { repeated.stops += 1 } } },
    ...(options.busy === undefined ? {} : { busy: options.busy }),
    clearStorage: async (origin, id, kind) => { cleared.push(`${origin}#${id}`); clearedKinds.push(kind) },
    now: () => { clock.at += 1; return clock.at },
    setTimer: (callback) => { timers.push(callback); return 0 },
    exitWaitMs: options.exitWaitMs ?? 50,
    log: (message) => { logs.push(message) },
    ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent })
  })
  return { pool, forks, cleared, clearedKinds, timers, clock, logs, memory, repeated }
}

const acquire = async (pool: HostPool, id: string, extra: Partial<HostSpec> = {}) => await pool.acquire(principalOf(id), () => specOf(id, extra))

describe('the host pool: starting hosts', () => {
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

  it('starts every host asked for whatever their number, and refuses none for room: a hundred of both kinds, background ones and a machine short of memory included', async () => {
    const { pool, forks, memory } = setup()
    memory.reading = LOW
    for (let index = 0; index < 100; index += 1) {
      const extra: Partial<HostSpec> = index % 3 === 0 ? { background: true } : index % 3 === 1 ? COMPONENT : {}
      expect((await acquire(pool, `h${String(index)}`, extra)).ok).toBe(true)
    }
    expect(pool.live()).toHaveLength(100)
    expect(forks.fork).toHaveBeenCalledTimes(100)
    expect(pool.reading().lastSlept).toBeUndefined()
  })

  it('starts a host that was put to sleep afresh the next time it is wanted, without a second live one', async () => {
    const { pool, forks, memory } = setup()
    for (const id of ['a', 'b']) await acquire(pool, id)
    memory.reading = LOW
    expect(await pool.checkMemory()).toBe(principalOf('a'))
    expect(pool.live()).toEqual([principalOf('b')])
    const again = await acquire(pool, 'a')
    expect(again.ok).toBe(true)
    expect(forks.hosts).toHaveLength(3)
    expect(pool.live()).toHaveLength(2)
  })

  it('starts a crashed host again on the supervisor\'s backoff, and never puts it to sleep while it waits, for it holds no memory', async () => {
    const { pool, forks, timers, memory } = setup()
    for (const id of ['a', 'b']) await acquire(pool, id)
    forks.hosts[0]?.gone(139)
    expect(pool.live()).not.toContain(principalOf('a'))
    expect(pool.reading().hosts.map((host) => host.state)).toEqual(['restarting', 'live'])
    memory.reading = LOW
    expect(await pool.checkMemory()).toBe(principalOf('b'))
    expect(timers.length).toBeGreaterThan(0)
    timers.splice(0).forEach((timer) => { timer() })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(forks.fork).toHaveBeenCalledTimes(3)
    expect(pool.live()).toEqual([principalOf('a')])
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

  it('does not start a host whose integration went off while the acquire waited for the host before it to leave', async () => {
    const { pool, forks, memory } = setup({ exitWaitMs: 20 })
    for (const id of ['a', 'b']) await acquire(pool, id)
    forks.hosts[0]!.destroyOnClose = false
    memory.reading = LOW
    expect(await pool.checkMemory()).toBeUndefined()
    let present = true
    const wanted = pool.acquire(principalOf('a'), () => present ? specOf('a') : null)
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    present = false
    forks.hosts[0]!.gone(0)
    expect(await wanted).toEqual({ ok: false, reason: 'unknown' })
    expect(forks.hosts).toHaveLength(2)
  })

  it('reads the spec again when the host before it had to leave first, so what starts is what is true after the wait', async () => {
    const { pool, forks, memory } = setup({ exitWaitMs: 30 })
    await acquire(pool, 'a')
    forks.hosts[0]!.destroyOnClose = false
    memory.reading = LOW
    expect(await pool.checkMemory()).toBeUndefined()
    let asked = 0
    const wanted = pool.acquire(principalOf('a'), () => { asked += 1; return specOf('a', { background: asked > 1 }) })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    forks.hosts[0]!.gone(0)
    expect(await wanted).toEqual({ ok: true, adapter: expect.anything() })
    expect(asked).toBe(2)
    expect(pool.reading().hosts).toEqual([{ principal: principalOf('a'), kind: 'page', background: true, source: 'installed', state: 'live' }])
  })

  it('does not restart a host that could not open, and starts it when it is asked for again', async () => {
    const timers: Array<() => void> = []
    const fork = vi.fn((): ReturnType<typeof createHostProcess> => createHostProcess({ open: async () => { throw new Error('no session') }, channel: () => ({ port1: fakePort(), port2: '' }) }))
    const pool = createHostPool({ privateSession: false, fork, clearStorage: async () => {}, setTimer: (callback) => { timers.push(callback); return 0 }, exitWaitMs: 50 })
    expect((await acquire(pool, 'a')).ok).toBe(false)
    timers.splice(0).forEach((timer) => { timer() })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(fork).toHaveBeenCalledTimes(1)
    expect((await acquire(pool, 'a')).ok).toBe(false)
    expect(fork).toHaveBeenCalledTimes(2)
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

describe('the host pool: memory pressure', () => {
  const live = (pool: HostPool): string[] => [...pool.live()].sort()
  const named = (...ids: string[]): string[] => ids.map(principalOf).sort()

  it('puts no host to sleep while memory is above the line, or when it cannot be read', async () => {
    const { pool, forks, memory } = setup()
    for (const id of ['a', 'b']) await acquire(pool, id)
    expect(await pool.checkMemory()).toBeUndefined()
    memory.reading = { freeMb: 1600, lineMb: 1600 }
    expect(await pool.checkMemory()).toBeUndefined()
    memory.reading = undefined
    expect(await pool.checkMemory()).toBeUndefined()
    expect(live(pool)).toEqual(named('a', 'b'))
    expect(forks.hosts.map((host) => host.closes.count)).toEqual([0, 0])
    expect(pool.reading().lastSlept).toBeUndefined()
  })

  it('puts one host to sleep at each check while below the line, the one used longest ago first, and stops once above it', async () => {
    const { pool, forks, memory } = setup()
    for (const id of ['a', 'b', 'c', 'd']) await acquire(pool, id)
    pool.touch(principalOf('a'))
    memory.reading = LOW
    expect(await pool.checkMemory()).toBe(principalOf('b'))
    expect(live(pool)).toEqual(named('a', 'c', 'd'))
    expect(await pool.checkMemory()).toBe(principalOf('c'))
    expect(await pool.checkMemory()).toBe(principalOf('d'))
    memory.reading = ENOUGH
    expect(await pool.checkMemory()).toBeUndefined()
    expect(live(pool)).toEqual(named('a'))
    expect(forks.hosts.map((host) => host.closes.count)).toEqual([0, 1, 1, 1])
  })

  it('never puts a background host to sleep, whatever its age, and has none to pick when only background hosts run', async () => {
    const { pool, memory } = setup()
    for (const id of ['w', 'x']) await acquire(pool, id, { background: true })
    await acquire(pool, 'o')
    pool.touch(principalOf('w'))
    memory.reading = LOW
    expect(await pool.checkMemory()).toBe(principalOf('o'))
    expect(await pool.checkMemory()).toBeUndefined()
    expect(live(pool)).toEqual(named('w', 'x'))
  })

  it('never chooses a host that reports itself busy, though it is the one used longest ago', async () => {
    const { pool, memory } = setup({ busy: (principal) => principal === principalOf('a') })
    for (const id of ['a', 'b']) await acquire(pool, id)
    memory.reading = LOW
    expect(await pool.checkMemory()).toBe(principalOf('b'))
    expect(await pool.checkMemory()).toBeUndefined()
    expect(live(pool)).toEqual(named('a'))
  })

  it('never chooses a host that is being ended', async () => {
    const { pool, forks, memory } = setup({ exitWaitMs: 1000 })
    for (const id of ['a', 'b']) await acquire(pool, id)
    forks.hosts[0]!.destroyOnClose = false
    const ending = pool.end(principalOf('a'))
    memory.reading = LOW
    expect(await pool.checkMemory()).toBe(principalOf('b'))
    forks.hosts[0]!.gone(0)
    await ending
    expect(live(pool)).toEqual([])
  })

  it('does not wait for ever for the host it picked, and says so in the log', async () => {
    const { pool, forks, memory, logs } = setup({ exitWaitMs: 20 })
    await acquire(pool, 'a')
    forks.hosts[0]!.destroyOnClose = false
    memory.reading = LOW
    expect(await pool.checkMemory()).toBeUndefined()
    expect(logs.some((line) => line.includes('did not exit'))).toBe(true)
    // It is asleep as far as the pool can tell: the next check does not wait for it again.
    expect(await pool.checkMemory()).toBeUndefined()
    expect(logs.filter((line) => line.includes('is put to sleep'))).toHaveLength(1)
  })

  it('says in the log which host it put to sleep and why, and in its reading the last one, with the memory it saw', async () => {
    const { pool, memory, logs } = setup()
    await acquire(pool, 'w', { ...COMPONENT, background: true })
    await acquire(pool, 'a', COMPONENT)
    await acquire(pool, 'b', { kind: 'on-the-fly' })
    expect(pool.reading().hosts).toEqual([
      { principal: principalOf('w'), kind: 'component', background: true, source: 'installed', state: 'live' },
      { principal: principalOf('a'), kind: 'component', background: false, source: 'installed', state: 'live' },
      { principal: principalOf('b'), kind: 'page', background: false, source: 'on-the-fly', state: 'live' }
    ])
    memory.reading = LOW
    await pool.checkMemory()
    await pool.checkMemory()
    expect(pool.reading().lastSlept).toEqual({ kind: 'page', freeMb: LOW.freeMb, lineMb: LOW.lineMb })
    expect(logs.filter((line) => line.includes('is put to sleep') && line.includes('400 MB of memory is free, under the 1600 MB line'))).toHaveLength(2)
    expect(pool.reading().hosts.map((host) => host.principal)).toEqual([principalOf('w')])
  })

  it('reads Background execution from the spec as it is when the host starts, so switching it on moves the host out of the ones that may sleep', async () => {
    const { pool, memory } = setup()
    await acquire(pool, 'a')
    await pool.sleep(principalOf('a'))
    expect((await acquire(pool, 'a', { background: true })).ok).toBe(true)
    memory.reading = LOW
    expect(await pool.checkMemory()).toBeUndefined()
    expect(pool.reading().hosts.map((host) => host.background)).toEqual([true])
  })

  it('checks every ten seconds by itself, and stops when the pool shuts down', async () => {
    const { pool, repeated, memory } = setup()
    for (const id of ['a', 'b']) await acquire(pool, id)
    expect(repeated.everyMs).toEqual([MEMORY_CHECK_MS])
    expect(MEMORY_CHECK_MS).toBe(10_000)
    repeated.runs[0]?.()
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(pool.live()).toHaveLength(2)
    memory.reading = LOW
    repeated.runs[0]?.()
    await vi.waitFor(() => { expect(pool.live()).toEqual([principalOf('b')]) })
    expect(repeated.stops).toBe(0)
    await pool.shutdown()
    expect(repeated.stops).toBe(1)
  })

  it('does not stack a check on one that is still waiting for its host to leave', async () => {
    const { pool, forks, repeated, memory } = setup({ exitWaitMs: 1000 })
    for (const id of ['a', 'b']) await acquire(pool, id)
    forks.hosts[0]!.destroyOnClose = false
    memory.reading = LOW
    repeated.runs[0]?.()
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    repeated.runs[0]?.()
    forks.hosts[0]!.gone(0)
    await new Promise<void>((resolve) => { setTimeout(resolve, 20) })
    expect(live(pool)).toEqual(named('b'))
  })

  it('checks nothing when it was given no way to read the memory', async () => {
    const forks = forkRig()
    const pool = createHostPool({ privateSession: false, fork: forks.fork, clearStorage: async () => {}, setTimer: () => 0, exitWaitMs: 50 })
    await acquire(pool, 'a')
    expect(await pool.checkMemory()).toBeUndefined()
    expect(pool.live()).toEqual([principalOf('a')])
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
    await acquire(pool, 'a')
    await pool.sleep(principalOf('a'))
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

  it('tells a host to leave at once when asked to sleep it at once, though the pool\'s turn is held by a host that will not leave', async () => {
    const { pool, forks } = setup({ exitWaitMs: 100 })
    await acquire(pool, 'a')
    await acquire(pool, 'b')
    await acquire(pool, 'c')
    forks.hosts[0]!.destroyOnClose = false
    const holding = pool.sleep(principalOf('a'))
    const queued = pool.sleep(principalOf('b'))
    const atOnce = pool.sleepAtOnce(principalOf('c'))
    await new Promise<void>((resolve) => { setImmediate(resolve) })

    expect(forks.hosts[2]?.closes.count).toBe(1)
    expect(forks.hosts[1]?.closes.count).toBe(0)
    await atOnce
    expect(pool.live()).toEqual([principalOf('a'), principalOf('b')])
    await expect(holding).rejects.toThrow('did not exit')
    await queued
    expect(forks.hosts[1]?.closes.count).toBe(1)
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

describe('the log line of a refused start', () => {
  const refusals = (logs: readonly string[], id: string): string[] => logs.filter((line) => line.startsWith(`[integration-host] ${principalOf(id)}: its host was not started`))

  it('names the principal, the reason and the cause of a spec that read as none, and the check that gave no answer', async () => {
    const { pool, logs } = setup()
    expect(await pool.acquire(principalOf('gone'), () => null)).toEqual({ ok: false, reason: 'unknown' })
    expect(refusals(logs, 'gone')).toEqual([`[integration-host] ${principalOf('gone')}: its host was not started (unknown): the check that reads the spec it starts from (an installed row, a site's own copy or an install's test) gave none when its turn came`])
  })

  it('says why the spec read as none when the caller knows, and still logs one line when saying why throws', async () => {
    const { pool, logs } = setup()
    await pool.acquire(principalOf('held'), () => null, undefined, () => 'a rule of this version refused a use it held')
    expect(refusals(logs, 'held')).toHaveLength(1)
    expect(refusals(logs, 'held')[0]).toMatch(/gave none when its turn came: a rule of this version refused a use it held$/)
    await pool.acquire(principalOf('broken'), () => null, undefined, () => { throw new Error('unreadable') })
    expect(refusals(logs, 'broken')).toHaveLength(1)
    expect(refusals(logs, 'broken')[0]).toMatch(/gave none when its turn came$/)
  })

  it('names the later check when the spec read as none only after the host that was leaving had gone', async () => {
    const { pool, forks, memory, logs } = setup({ exitWaitMs: 20 })
    for (const id of ['a', 'b']) await acquire(pool, id)
    forks.hosts[0]!.destroyOnClose = false
    memory.reading = LOW
    await pool.checkMemory()
    let present = true
    const wanted = pool.acquire(principalOf('a'), () => present ? specOf('a') : null)
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    present = false
    forks.hosts[0]!.gone(0)
    expect(await wanted).toEqual({ ok: false, reason: 'unknown' })
    expect(refusals(logs, 'a')).toHaveLength(1)
    expect(refusals(logs, 'a')[0]).toContain('(unknown)')
    expect(refusals(logs, 'a')[0]).toMatch(/gave none after the host that was leaving had gone$/)
  })

  it('says each of the other refusals with its own cause: a private window, a host being ended, a host that is starting again, the pool shut', async () => {
    const priv = setup({ privateSession: true })
    expect(await acquire(priv.pool, 'denied', { allowedInPrivate: false })).toEqual({ ok: false, reason: 'private-window' })
    // A private session names the host by its kind and a hash of the run, never by the site that offered it.
    expect(priv.logs).toEqual([`[integration-host] ${hostLabel(principalOf('denied'), true)}: its host was not started (private-window): this is a private window and its row is not allowed there`])

    const ending = setup({ exitWaitMs: 20 })
    await acquire(ending.pool, 'a')
    ending.forks.hosts[0]!.destroyOnClose = false
    await expect(ending.pool.end(principalOf('a'))).rejects.toThrow('did not exit')
    expect(await acquire(ending.pool, 'a')).toEqual({ ok: false, reason: 'ending' })
    expect(refusals(ending.logs, 'a')).toEqual([`[integration-host] ${principalOf('a')}: its host was not started (ending): its host is being ended`])

    const restarting = setup()
    await acquire(restarting.pool, 'a')
    restarting.forks.hosts[0]?.gone(139)
    expect(await acquire(restarting.pool, 'a')).toEqual({ ok: false, reason: 'restarting' })
    expect(refusals(restarting.logs, 'a')).toEqual([`[integration-host] ${principalOf('a')}: its host was not started (restarting): its host process is gone and the supervisor is starting it again`])

    const closed = setup()
    await closed.pool.shutdown()
    expect(await acquire(closed.pool, 'c')).toEqual({ ok: false, reason: 'closed' })
    expect(refusals(closed.logs, 'c')).toEqual([`[integration-host] ${principalOf('c')}: its host was not started (closed): the pool of hosts is shut: the browser is quitting`])
  })

  it('writes nothing for a start that succeeds', async () => {
    const { pool, logs } = setup()
    expect((await acquire(pool, 'a')).ok).toBe(true)
    expect(refusals(logs, 'a')).toEqual([])
  })

  it('says a host that did not open, with the reason it gave, and still tells the caller as before', async () => {
    const logs: string[] = []
    const failing = createHostPool({
      privateSession: false,
      fork: () => createHostProcess({ open: async () => { throw new Error('no session') }, channel: () => ({ port1: fakePort(), port2: 'port2' }) }),
      clearStorage: async () => {},
      setTimer: () => 0,
      log: (message) => { logs.push(message) }
    })
    expect(await acquire(failing, 'broken')).toEqual({ ok: false, reason: 'failed', detail: 'no session' })
    expect(refusals(logs, 'broken')).toEqual([`[integration-host] ${principalOf('broken')}: its host was not started (failed): its host did not open: no session`])
  })
})

describe('a host the pool stops while it opens', () => {
  it('uses up no line of the host that did not open: the cause of a later failure of the same host is written', async () => {
    const logs: string[] = []
    let openFirst: () => void = () => {}
    let forked = 0
    const pool = createHostPool({
      privateSession: false,
      fork: () => {
        forked += 1
        const first = forked === 1
        return createHostProcess({
          open: first ? async () => { await new Promise<void>((resolve) => { openFirst = resolve }); return fakeHost().opened } : async () => { throw new Error('cause X') },
          channel: () => ({ port1: fakePort(), port2: 'port2' })
        })
      },
      clearStorage: async () => {},
      setTimer: () => 0,
      log: (message) => { logs.push(message) }
    })
    const starting = acquire(pool, 'node')
    await vi.waitFor(() => { expect(forked).toBe(1) })
    // The pool ends the host while its view is still opening, as a switch-off or an update does.
    const ending = pool.end(principalOf('node'))
    openFirst()
    await ending
    expect((await starting).ok).toBe(false)
    expect(logs.filter((line) => line.includes('its host was not started'))).toEqual([])
    expect(await acquire(pool, 'node')).toEqual({ ok: false, reason: 'failed', detail: 'cause X' })
    expect(logs.filter((line) => line.includes('its host was not started'))).toEqual([`[integration-host] ${principalOf('node')}: its host was not started (failed): its host did not open: cause X`])
  })
})

describe('a host whose start is refused again and again', () => {
  const refusals = (logs: readonly string[]): string[] => logs.filter((line) => line.includes('its host was not started'))

  it('gives two lines for a hundred refused calls: the first with its cause, then one that counts, and none after', async () => {
    const { pool, logs } = setup()
    for (let call = 0; call < 100; call += 1) expect(await pool.acquire(principalOf('gone'), () => null)).toEqual({ ok: false, reason: 'unknown' })
    expect(refusals(logs)).toHaveLength(2)
    expect(refusals(logs)[0]).toContain('gave none when its turn came')
    expect(refusals(logs)[1]).toBe(`[integration-host] ${principalOf('gone')}: its host was not started (unknown) ${String(REFUSAL_LINES_UP_TO)} times in this run; no more lines of it are written`)
  })

  it('counts each host and each reason apart, so another host or another cause is said once too', async () => {
    const { pool, logs } = setup()
    for (let call = 0; call < 30; call += 1) {
      await pool.acquire(principalOf('gone'), () => null)
      await pool.acquire(principalOf('other'), () => null)
    }
    expect(refusals(logs).filter((line) => line.includes(principalOf('gone')))).toHaveLength(2)
    expect(refusals(logs).filter((line) => line.includes(principalOf('other')))).toHaveLength(2)
    await pool.shutdown()
    expect(await acquire(pool, 'gone')).toEqual({ ok: false, reason: 'closed' })
    expect(refusals(logs).filter((line) => line.includes('(closed)'))).toHaveLength(1)
  })

  it('writes the first line alone while fewer refusals than the count have come', async () => {
    const { pool, logs } = setup()
    for (let call = 0; call < REFUSAL_LINES_UP_TO - 1; call += 1) await pool.acquire(principalOf('gone'), () => null)
    expect(refusals(logs)).toHaveLength(1)
  })
})

describe('the log of a private session', () => {
  const ASKED = integrationPrincipal('https://private-site.example', 'node')!

  it('names a host by its kind and a hash of the run in every line it writes, never by the site that offered it', async () => {
    const { pool, logs, forks, memory } = setup({ privateSession: true, exitWaitMs: 20 })
    expect(await pool.acquire(ASKED, () => null)).toEqual({ ok: false, reason: 'unknown' })
    expect(await pool.acquire(ASKED, () => specOf('node', { principal: ASKED, origin: 'https://private-site.example', allowedInPrivate: false }))).toEqual({ ok: false, reason: 'private-window' })
    await acquire(pool, 'up')
    forks.hosts[0]?.gone(139)
    await acquire(pool, 'sleepy')
    memory.reading = LOW
    await pool.checkMemory()
    expect(logs.length).toBeGreaterThanOrEqual(3)
    for (const line of logs) {
      expect(line).not.toContain('offer.example')
      expect(line).not.toContain('private-site.example')
    }
    expect(logs[0]).toBe(`[integration-host] ${hostLabel(ASKED, true)}: its host was not started (unknown): the check that reads the spec it starts from (an installed row, a site's own copy or an install's test) gave none when its turn came`)
    expect(hostLabel(ASKED, true)).toMatch(/^integration [0-9a-f]{8}$/)
  })

  it('names a host the same all through the run, and two hosts differently', () => {
    expect(hostLabel(ASKED, true)).toBe(hostLabel(ASKED, true))
    expect(hostLabel(ASKED, true)).not.toBe(hostLabel(principalOf('other'), true))
    expect(hostLabel(ASKED, false)).toBe(ASKED)
  })
})
