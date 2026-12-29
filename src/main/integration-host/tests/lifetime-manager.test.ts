import { describe, expect, it, vi } from 'vitest'
import { RETRY_AFTER_MS, STRIKE_WINDOW_MS } from '../../../integrations/strikes.js'
import { createHostPool } from '../host-pool.js'
import { createLifetimeManager } from '../lifetime-manager.js'
import type { LifetimeManager } from '../lifetime-manager.js'
import type { MemoryReading } from '../memory-pressure.js'
import { forkRig } from './host-fakes.js'
import { IDLE, principalOf, rig, settle, specOf } from './lifetime-rig.js'

describe('what starts with the browser', () => {
  it('starts the hosts that run in the background, one after the other, and no other', async () => {
    const { manager, pool } = rig({ backgrounds: ['a', 'c'], installed: ['a', 'b', 'c'] })
    await manager.launch()
    expect(pool.acquired).toEqual([principalOf('a'), principalOf('c')])
    expect(manager.stateOf(principalOf('a'))).toBe('running')
    expect(manager.stateOf(principalOf('b'))).toBe('idle')
  })

  it('starts nothing when no integration asked for Background execution', async () => {
    const { manager, pool } = rig({ installed: ['a', 'b'] })
    await manager.launch()
    expect(pool.acquired).toEqual([])
  })

  it('starts every host that runs in the background, however many, and refuses none for room', async () => {
    const ids = Array.from({ length: 100 }, (_unused, index) => `b${String(index)}`)
    const { manager, pool } = rig({ backgrounds: ids })
    await manager.launch()
    expect(pool.acquired).toEqual(ids.map(principalOf))
    expect(ids.every((id) => manager.stateOf(principalOf(id)) === 'running' && manager.conditionOf(principalOf(id)) === undefined)).toBe(true)
  })

  it('keeps going when a background host could not be started, and says nothing of its own of a refusal the pool says why of', async () => {
    const { manager, logs } = rig({ backgrounds: ['a', 'b'], refuse: { [principalOf('a')]: { ok: false, reason: 'failed', detail: 'no session' } } })
    await manager.launch()
    expect(manager.stateOf(principalOf('b'))).toBe('running')
    // The pool writes one line for each refusal, with its cause (lifetime-manager-refused.test.ts, over the real pool); a second here would say it twice.
    expect(logs).toEqual([])
  })

  it('tells the person a background host Orivon could not start was not started, as a failure of Orivon\'s and not a setup they owe', async () => {
    const { manager } = rig({ backgrounds: ['a'], refuse: { [principalOf('a')]: { ok: false, reason: 'failed', detail: 'no session' } } })
    await manager.launch()
    expect(manager.conditionOf(principalOf('a'))).toEqual({ status: 'needs-setup', reason: 'Could not start in the background', startFailed: true })
  })

  it('never lets a failed launch end the browser', async () => {
    const { manager, pool, logs } = rig({ backgrounds: ['a', 'b'] })
    vi.mocked(pool.acquire).mockRejectedValueOnce(new Error('no session'))
    await expect(manager.launch()).resolves.toBeUndefined()
    expect(manager.stateOf(principalOf('b'))).toBe('running')
    expect(logs.join('\n')).toContain('no session')
  })
})

describe('an on-demand host', () => {
  it('sleeps after it has gone unused for the idle time, and no sooner', async () => {
    const { manager, pool, time, fire } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    time.at += IDLE - 1
    fire()
    expect(pool.slept).toEqual([])
    time.at += 1
    fire()
    await settle()
    expect(pool.slept).toEqual([principalOf('a')])
    expect(manager.stateOf(principalOf('a'))).toBe('sleeping')
  })

  it('is kept awake by a call: the idle time counts from the last one', async () => {
    const { manager, pool, time, fire } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    time.at += IDLE - 100
    await manager.start(principalOf('a'))
    time.at += 100
    fire()
    await settle()
    expect(pool.slept).toEqual([])
    time.at += IDLE
    fire()
    await settle()
    expect(pool.slept).toEqual([principalOf('a')])
  })

  it('is idle again when its host has left, and starts afresh on the next call', async () => {
    const { manager, send } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    send('a', { kind: 'exit' })
    expect(manager.stateOf(principalOf('a'))).toBe('idle')
    await manager.start(principalOf('a'))
    expect(manager.stateOf(principalOf('a'))).toBe('running')
  })

  it('sleeps a host the supervisor started again after a crash, once it goes unused', async () => {
    const { manager, pool, time, fire, send } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    send('a', { kind: 'exit' })
    send('a', { kind: 'down', reason: 'exited with code 139', restarting: true })
    send('a', { kind: 'up' })
    time.at += IDLE
    fire()
    await settle()
    expect(pool.slept).toEqual([principalOf('a')])
  })

  it('is not put to sleep while it carries something that would be cut, and sleeps an idle time after that is gone', async () => {
    let busy = true
    const { manager, pool, time, fire } = rig({ installed: ['a'], busy: () => busy })
    await manager.start(principalOf('a'))
    time.at += IDLE
    fire()
    await settle()
    expect(pool.slept).toEqual([])
    busy = false
    time.at += IDLE - 1
    fire()
    await settle()
    expect(pool.slept).toEqual([])
    time.at += 1
    fire()
    await settle()
    expect(pool.slept).toEqual([principalOf('a')])
  })

  it('sets no timer for a host that runs in the background', async () => {
    const { manager, pool, time, fire, timers } = rig({ backgrounds: ['a'] })
    await manager.start(principalOf('a'))
    time.at += IDLE * 1000
    fire()
    expect(timers).toHaveLength(0)
    expect(pool.slept).toEqual([])
  })

  it('stops its timer when the host leaves', async () => {
    const { manager, timers, send } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    send('a', { kind: 'exit' })
    expect(timers.every((timer) => timer.cancelled)).toBe(true)
  })
})

describe('a host that stops', () => {
  it('is started again by the supervisor, and shows as starting meanwhile', async () => {
    const { manager, send } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    send('a', { kind: 'exit' })
    send('a', { kind: 'down', reason: 'exited with code 139', restarting: true })
    expect(manager.stateOf(principalOf('a'))).toBe('starting')
    send('a', { kind: 'up' })
    expect(manager.stateOf(principalOf('a'))).toBe('running')
  })

  it('is failing after three crashes, and is put to sleep so the supervisor stops starting it', async () => {
    const { manager, pool, send } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    for (let crash = 0; crash < 3; crash++) {
      send('a', { kind: 'exit' })
      send('a', { kind: 'down', reason: 'exited with code 139', restarting: true })
    }
    await settle()
    expect(manager.failing(principalOf('a'))).toMatchObject({ strikes: 3, kind: 'crash' })
    expect(manager.stateOf(principalOf('a'))).toBe('failed')
    expect(pool.slept).toEqual([principalOf('a')])
  })

  it('counts neither a host put to sleep nor one that was ended as a crash', async () => {
    const { manager, send } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    for (let stop = 0; stop < 5; stop++) {
      send('a', { kind: 'exit' })
      send('a', { kind: 'down', reason: 'stopped', restarting: false })
    }
    expect(manager.failing(principalOf('a'))).toBeUndefined()
  })
})

describe('the background instance of a component', () => {
  it('counts each ending against the integration, and is failing at the third', async () => {
    const { manager, pool, logs } = rig({ installed: ['a'] })
    const id = principalOf('a')
    await manager.start(id)
    manager.backgroundEnded(id, 'limit')
    manager.backgroundEnded(id, undefined)
    expect(manager.failing(id)).toBeUndefined()
    expect(pool.slept).toEqual([])
    manager.backgroundEnded(id, 'timeout')
    expect(manager.failing(id)).toMatchObject({ strikes: 3, kind: 'crash' })
    expect(manager.conditionOf(id)).toMatchObject({ status: 'failing', reason: 'stopped 3 times' })
    expect(logs.join('\n')).toContain('its background run ended (timeout)')
  })

  it('puts the host to sleep once it is failing, so the document stops starting the run again', async () => {
    const { manager, pool } = rig({ backgrounds: ['a'] })
    const id = principalOf('a')
    await manager.start(id)
    for (let ending = 0; ending < 3; ending++) manager.backgroundEnded(id, 'unavailable')
    await settle()
    expect(pool.slept).toEqual([id])
    expect(manager.stateOf(id)).toBe('failed')
  })

  it('adds up with the host\'s own stops: two endings and a stop make it failing', async () => {
    const { manager, send } = rig({ installed: ['a'] })
    const id = principalOf('a')
    await manager.start(id)
    manager.backgroundEnded(id, undefined)
    send('a', { kind: 'exit' })
    send('a', { kind: 'down', reason: 'exited with code 1', restarting: true })
    manager.backgroundEnded(id, undefined)
    expect(manager.failing(id)).toMatchObject({ kind: 'crash' })
  })

  it('keeps no record for a provider that is not an integration', () => {
    const { manager } = rig({ installed: ['a'] })
    for (let ending = 0; ending < 4; ending++) manager.backgroundEnded('ipfs-provider', undefined)
    expect(manager.failing('ipfs-provider')).toBeUndefined()
  })
})

describe('health', () => {
  it('is failing after three deadlines missed, skipped for a while, and recovered by a clean answer', async () => {
    const { manager, time } = rig({ installed: ['a'] })
    const id = principalOf('a')
    for (let miss = 0; miss < 3; miss++) manager.outcomes.missed(id)
    expect(manager.failing(id)).toMatchObject({ strikes: 3, kind: 'deadline' })
    expect(manager.skipped(id)).toBe(true)
    time.at += RETRY_AFTER_MS + 1
    expect(manager.skipped(id)).toBe(false)
    manager.outcomes.answered(id)
    expect(manager.failing(id)).toBeUndefined()
    expect(manager.skipped(id)).toBe(false)
  })

  it('counts a reply that is not the shape the standard defines as a strike', () => {
    const { manager } = rig({ installed: ['a'] })
    const id = principalOf('a')
    for (let bad = 0; bad < 3; bad++) manager.strike(id, 'malformed', 'getBalance answered something else')
    expect(manager.failing(id)).toMatchObject({ kind: 'malformed' })
  })

  it('notes the functions a host lacked until a host provides the code, and logs them for the report', () => {
    const { manager, logs, changes, send } = rig({ installed: ['a'] })
    const id = principalOf('a')
    manager.noteLack(id, 'BTC_NET_0_1', ['getOutspend'])
    manager.noteLack(id, 'ETH_NET_0_1', ['call'])
    expect(manager.lacksOf(id)).toEqual([{ code: 'BTC_NET_0_1', missing: ['getOutspend'] }, { code: 'ETH_NET_0_1', missing: ['call'] }])
    expect(logs.some((line) => line.includes('lacks getOutspend'))).toBe(true)
    expect(changes).toContain(id)
    manager.noteLack(id, 'BTC_NET_0_1', ['getOutspend', 'getRaw'])
    expect(manager.lacksOf(id)[0]).toEqual({ code: 'BTC_NET_0_1', missing: ['getOutspend', 'getRaw'] })
    manager.noteLack(id, 'ETH_NET_0_1', [])
    expect(manager.lacksOf(id)).toEqual([{ code: 'BTC_NET_0_1', missing: ['getOutspend', 'getRaw'] }])
    send('a', { kind: 'up' })
    send('a', { kind: 'exit' })
    expect(manager.lacksOf(id)).toEqual([{ code: 'BTC_NET_0_1', missing: ['getOutspend', 'getRaw'] }])
    manager.noteLack(id, 'BTC_NET_0_1', [])
    expect(manager.lacksOf(id)).toEqual([])
    manager.noteLack(id, 'BTC_NET_0_1', ['getOutspend'])
    manager.forget(id)
    expect(manager.lacksOf(id)).toEqual([])
  })

  it('notes a lack that has not changed without a second line in the log or a second word about the host\'s health', () => {
    const { manager, logs, changes } = rig({ installed: ['a'] })
    const id = principalOf('a')
    manager.noteLack(id, 'BTC_NET_0_1', ['getOutspend'])
    const lines = logs.length
    const told = changes.length
    manager.noteLack(id, 'BTC_NET_0_1', ['getOutspend'])
    expect(logs).toHaveLength(lines)
    expect(changes).toHaveLength(told)
    expect(manager.lacksOf(id)).toEqual([{ code: 'BTC_NET_0_1', missing: ['getOutspend'] }])
    manager.noteLack(id, 'BTC_NET_0_1', ['getOutspend', 'getRaw'])
    expect(logs).toHaveLength(lines + 1)
    expect(changes).toHaveLength(told + 1)
  })

  it('keeps no note for a provider that is not an integration', () => {
    const { manager } = rig({ installed: ['a'] })
    manager.noteLack('ipfs-provider', 'IPFS_0_1', ['add'])
    expect(manager.lacksOf('ipfs-provider')).toEqual([])
  })

  it('keeps no record for a provider that is not an integration, such as a built-in node', () => {
    const { manager } = rig({ installed: ['a'] })
    for (let miss = 0; miss < 5; miss++) manager.outcomes.missed('ipfs-provider')
    expect(manager.failing('ipfs-provider')).toBeUndefined()
    expect(manager.skipped('ipfs-provider')).toBe(false)
  })

  it('tells its listeners when an integration starts failing, when it recovers and when a host changes state', async () => {
    const { manager, changes } = rig({ installed: ['a'] })
    const id = principalOf('a')
    await manager.start(id)
    const before = changes.length
    for (let miss = 0; miss < 3; miss++) manager.outcomes.missed(id)
    expect(changes.slice(before)).toContain(id)
    const failed = changes.length
    manager.outcomes.answered(id)
    expect(changes.length).toBeGreaterThan(failed)
  })

  it('logs why an integration started to fail, in words a report can carry', () => {
    const { manager, logs } = rig({ installed: ['a'] })
    for (let miss = 0; miss < 3; miss++) manager.outcomes.missed(principalOf('a'))
    expect(logs.join('\n')).toContain('did not answer 3 times')
  })

  it('says a host that is up and well works, and one being made is starting', async () => {
    const { manager } = rig({ installed: ['a'] })
    const id = principalOf('a')
    expect(manager.conditionOf(id)).toBeUndefined()
    const started = manager.start(id)
    expect(manager.conditionOf(id)).toEqual({ status: 'starting' })
    await started
    expect(manager.conditionOf(id)).toBeUndefined()
  })

  it('says a failing host fails, with when and why', () => {
    const { manager, time } = rig({ installed: ['a'] })
    const id = principalOf('a')
    for (let miss = 0; miss < 3; miss++) manager.outcomes.missed(id)
    expect(manager.conditionOf(id)).toEqual({ status: 'failing', reason: 'did not answer 3 times', since: time.at, strikes: 3 })
  })

  it('forgets an integration that is gone', async () => {
    const { manager } = rig({ installed: ['a'] })
    const id = principalOf('a')
    for (let miss = 0; miss < 3; miss++) manager.outcomes.missed(id)
    manager.forget(id)
    expect(manager.failing(id)).toBeUndefined()
    expect(manager.stateOf(id)).toBe('idle')
  })
})

describe('a host that failed and is not up', () => {
  const struckOut = (manager: LifetimeManager, id: string): void => { for (let miss = 0; miss < 3; miss++) manager.outcomes.missed(principalOf(id)) }

  it('still goes to sleep when an on-demand host is failing but up', async () => {
    const { manager, pool, time, fire } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    struckOut(manager, 'a')
    expect(manager.stateOf(principalOf('a'))).toBe('failed')
    time.at += IDLE
    fire()
    await settle()
    expect(pool.slept).toEqual([principalOf('a')])
  })

  it('starts a background host again when its strikes lapse, and not before', async () => {
    const { manager, pool, send, time, fire, changes } = rig({ backgrounds: ['a'] })
    await manager.launch()
    for (let crash = 0; crash < 3; crash++) {
      send('a', { kind: 'exit' })
      send('a', { kind: 'down', reason: 'exited with code 139', restarting: true })
    }
    await settle()
    send('a', { kind: 'exit' })
    expect(manager.stateOf(principalOf('a'))).toBe('failed')
    expect(pool.acquired).toHaveLength(1)
    time.at += STRIKE_WINDOW_MS + 2
    changes.length = 0
    // Nothing reads the strikes: the manager's own timer does.
    fire()
    await settle()
    expect(changes).toContain(principalOf('a'))
    expect(manager.failing(principalOf('a'))).toBeUndefined()
    expect(pool.acquired).toHaveLength(2)
    expect(manager.stateOf(principalOf('a'))).toBe('running')
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
  })

  it('is idle, not running, when the strikes of an on-demand host lapse with no host up', async () => {
    const { manager, pool, send, time, fire } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    for (let crash = 0; crash < 3; crash++) {
      send('a', { kind: 'exit' })
      send('a', { kind: 'down', reason: 'exited with code 139', restarting: true })
    }
    await settle()
    send('a', { kind: 'exit' })
    time.at += STRIKE_WINDOW_MS + 2
    fire()
    await settle()
    expect(manager.stateOf(principalOf('a'))).toBe('idle')
    expect(pool.acquired).toHaveLength(1)
  })

  it('is running when the strikes of a host that is up lapse', async () => {
    const { manager, time, fire } = rig({ backgrounds: ['a'] })
    await manager.launch()
    struckOut(manager, 'a')
    time.at += STRIKE_WINDOW_MS + 2
    fire()
    expect(manager.stateOf(principalOf('a'))).toBe('running')
  })

  it('does not start a host that is being forgotten', async () => {
    const { manager, pool } = rig({ backgrounds: ['a'] })
    await manager.launch()
    struckOut(manager, 'a')
    manager.forget(principalOf('a'))
    await settle()
    expect(pool.acquired).toHaveLength(1)
  })

  it('counts calls that were in flight together as one deadline missed', () => {
    const { manager, time } = rig({ installed: ['a'] })
    const asked = time.at
    time.at += 5_000
    for (let miss = 0; miss < 4; miss++) manager.outcomes.missed(principalOf('a'), asked)
    expect(manager.failing(principalOf('a'))).toBeUndefined()
  })

  it('lets one call through to a failing node after the minute and skips the rest while it is out', () => {
    const { manager, time } = rig({ installed: ['a'] })
    struckOut(manager, 'a')
    expect(manager.outcomes.asked(principalOf('a'))).toBe(false)
    time.at += RETRY_AFTER_MS + 1
    expect(manager.outcomes.asked(principalOf('a'))).toBe(true)
    expect(manager.skipped(principalOf('a'))).toBe(true)
    expect(manager.outcomes.asked(principalOf('a'))).toBe(false)
  })
})

describe('a background host the pool put to sleep or ended while it opened', () => {
  it('is not one that could not start: nothing is said of it and nothing starts it again behind whoever stopped it', async () => {
    const { manager, pool, timers } = rig({ backgrounds: ['a'], refuse: { [principalOf('a')]: { ok: false, reason: 'failed', stopped: true } } })
    await manager.launch()
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    expect(timers.filter((timer) => !timer.cancelled)).toEqual([])
    expect(pool.acquired).toEqual([principalOf('a')])
  })
})

describe('a background host that did not start', () => {
  it('shows as needing setup, marked as Orivon\'s own failure, and is tried again after the retry time', async () => {
    const { manager, pool, fire, time } = rig({ backgrounds: ['a'], refuse: { [principalOf('a')]: { ok: false, reason: 'failed', detail: 'no session' } } })
    await manager.launch()
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ status: 'needs-setup', startFailed: true })
    time.at += RETRY_AFTER_MS
    fire()
    await settle()
    expect(pool.acquired).toHaveLength(2)
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ status: 'needs-setup' })
  })

  it('works again once a retry starts it', async () => {
    const { manager, pool, fire, time } = rig({ backgrounds: ['a'] })
    vi.mocked(pool.acquire).mockRejectedValueOnce(new Error('no session'))
    await manager.launch()
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ status: 'needs-setup' })
    time.at += RETRY_AFTER_MS
    fire()
    await settle()
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    expect(manager.stateOf(principalOf('a'))).toBe('running')
  })

  it('stands as started once anything else starts it, with no wait for the retry', async () => {
    const { manager, pool, changes } = rig({ backgrounds: ['a'] })
    vi.mocked(pool.acquire).mockResolvedValueOnce({ ok: false, reason: 'failed', detail: 'the host was stopped before it opened' })
    await manager.launch()
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ status: 'needs-setup' })
    changes.length = 0
    await manager.start(principalOf('a'))
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    expect(changes).toContain(principalOf('a'))
  })

  it('still shows as not started when a call could not start it either', async () => {
    const { manager } = rig({ backgrounds: ['a'], refuse: { [principalOf('a')]: { ok: false, reason: 'failed', detail: 'no session' } } })
    await manager.launch()
    await manager.start(principalOf('a'))
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ status: 'needs-setup', startFailed: true })
  })

  it('stops trying when the grant is gone', async () => {
    const { manager, pool, fire, time, background } = rig({ backgrounds: ['a'], installed: ['a'], refuse: { [principalOf('a')]: { ok: false, reason: 'failed' } } })
    await manager.launch()
    background.delete('a')
    time.at += RETRY_AFTER_MS
    fire()
    await settle()
    expect(pool.acquired).toHaveLength(1)
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
  })
})

describe('Background execution switched while the host runs', () => {
  it('ends a background host when the grant goes off, and leaves it to start on demand', async () => {
    const { manager, pool, background } = rig({ backgrounds: ['a'], installed: ['a'] })
    await manager.launch()
    background.delete('a')
    await manager.applyBackground(principalOf('a'))
    expect(pool.slept).toEqual([principalOf('a')])
    expect(pool.acquired).toHaveLength(1)
  })

  it('restarts an on-demand host as a background one when the grant goes on', async () => {
    const { manager, pool, background } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    background.add('a')
    await manager.applyBackground(principalOf('a'))
    expect(pool.slept).toEqual([principalOf('a')])
    expect(pool.acquired).toHaveLength(2)
    expect(manager.stateOf(principalOf('a'))).toBe('running')
  })

  it('starts a host that is not up when the grant goes on, and not while the integration is failing', async () => {
    const { manager, pool, background } = rig({ installed: ['a', 'b'] })
    await manager.launch()
    background.add('a')
    background.add('b')
    for (let miss = 0; miss < 3; miss++) manager.outcomes.missed(principalOf('b'))
    await manager.applyBackground(principalOf('a'))
    await manager.applyBackground(principalOf('b'))
    expect(pool.acquired).toEqual([principalOf('a')])
    expect(pool.slept).toEqual([])
  })

  it('starts nothing before the browser has launched its hosts', async () => {
    const { manager, pool, background } = rig({ installed: ['a'] })
    background.add('a')
    await manager.applyBackground(principalOf('a'))
    expect(pool.acquired).toEqual([])
  })

  it('does nothing for an integration with no host', async () => {
    const { manager, pool } = rig({ installed: ['a'] })
    await manager.applyBackground(principalOf('a'))
    expect(pool.slept).toEqual([])
  })
})

describe('the lifetime over the real pool, under memory pressure', () => {
  const LOW: MemoryReading = { freeMb: 400, lineMb: 1600 }
  const ENOUGH: MemoryReading = { freeMb: 4000, lineMb: 1600 }

  /** A manager and the pool it starts hosts in, joined as the subsystem joins them: the pool's events reach the manager. */
  function joined (options: { background: string[], installed: string[], busy?: (principal: string) => boolean }) {
    const forks = forkRig()
    const memory: { reading: MemoryReading | undefined } = { reading: ENOUGH }
    let manager: LifetimeManager | undefined
    const pool = createHostPool({
      privateSession: false,
      fork: forks.fork,
      memory: { read: () => memory.reading, repeat: () => () => {} },
      ...(options.busy === undefined ? {} : { busy: options.busy }),
      clearStorage: async () => {},
      onEvent: (principal, event) => { manager?.onEvent(principal, event) },
      setTimer: () => 0,
      exitWaitMs: 50
    })
    manager = createLifetimeManager({
      pool,
      live: (principal) => pool.live().includes(principal),
      specOf: (principal) => {
        const id = options.installed.find((candidate) => principalOf(candidate) === principal)
        return id === undefined ? null : specOf(id, options.background.includes(id))
      },
      installed: () => options.installed.map(principalOf),
      ...(options.busy === undefined ? {} : { busy: options.busy }),
      setTimer: () => () => {}
    })
    return { manager, pool, forks, memory }
  }

  it('starts every background host at the launch, in the order of the integrations, whatever their number, and calls none of them waiting', async () => {
    const ids = Array.from({ length: 40 }, (_unused, index) => `b${String(index)}`)
    const { manager, pool, memory } = joined({ background: ids, installed: ids })
    memory.reading = LOW
    await manager.launch()
    await settle()
    expect([...pool.live()].sort()).toEqual(ids.map(principalOf).sort())
    expect(ids.every((id) => manager.stateOf(principalOf(id)) === 'running' && manager.conditionOf(principalOf(id)) === undefined)).toBe(true)
  })

  it('starts a host asked for while memory is short, and puts none to sleep for it', async () => {
    const { manager, pool, memory } = joined({ background: [], installed: ['a', 'b', 'c'] })
    memory.reading = LOW
    for (const id of ['a', 'b', 'c']) expect((await manager.start(principalOf(id))).ok).toBe(true)
    await settle()
    expect(pool.live()).toHaveLength(3)
    expect(pool.reading().lastSlept).toBeUndefined()
  })

  it('puts the on-demand host used longest ago to sleep at each check while memory is short, leaves every background host as it is, and starts a slept one again on its next call', async () => {
    const { manager, pool, memory } = joined({ background: ['w'], installed: ['w', 'a', 'b', 'c'] })
    await manager.launch()
    for (const id of ['a', 'b', 'c']) await manager.start(principalOf(id))
    memory.reading = LOW
    expect(await pool.checkMemory()).toBe(principalOf('a'))
    await settle()
    expect(manager.stateOf(principalOf('a'))).toBe('idle')
    expect(['b', 'c', 'w'].map((id) => manager.stateOf(principalOf(id)))).toEqual(['running', 'running', 'running'])
    expect(await pool.checkMemory()).toBe(principalOf('b'))
    expect(await pool.checkMemory()).toBe(principalOf('c'))
    expect(await pool.checkMemory()).toBeUndefined()
    await settle()
    expect([...pool.live()]).toEqual([principalOf('w')])
    expect(manager.stateOf(principalOf('w'))).toBe('running')
    expect(pool.reading().lastSlept).toEqual({ kind: 'page', freeMb: LOW.freeMb, lineMb: LOW.lineMb })
    memory.reading = ENOUGH
    expect((await manager.start(principalOf('a'))).ok).toBe(true)
    expect(manager.stateOf(principalOf('a'))).toBe('running')
  })

  it('leaves a host that reports itself busy running, though it is the one used longest ago', async () => {
    const { manager, pool, memory } = joined({ background: [], installed: ['a', 'b'], busy: (principal) => principal === principalOf('a') })
    for (const id of ['a', 'b']) await manager.start(principalOf(id))
    memory.reading = LOW
    expect(await pool.checkMemory()).toBe(principalOf('b'))
    expect(await pool.checkMemory()).toBeUndefined()
    await settle()
    expect(manager.stateOf(principalOf('a'))).toBe('running')
  })
})

describe('the lines a strike writes', () => {
  it('are a page\'s allowance in a minute, however often one is earned, and every strike still counts', () => {
    const { manager, logs, time } = rig({ installed: ['a'] })
    const id = principalOf('a')
    for (let at = 0; at < 200; at++) manager.strike(id, 'malformed', 'a message the browser cannot read')
    expect(logs.filter((line) => line.includes('cannot read')).length).toBe(20)
    expect(logs.filter((line) => line.includes('left out')).length).toBe(1)
    expect(manager.failing(id)).toMatchObject({ kind: 'malformed' })
    time.at += 60_000
    manager.strike(id, 'malformed', 'a message the browser cannot read')
    expect(logs.filter((line) => line.includes('cannot read')).length).toBe(21)
  })
})
