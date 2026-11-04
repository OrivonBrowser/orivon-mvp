import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createIntegrationTunnels } from '../../route/integration-tunnel-server.js'
import { createHostPool } from '../host-pool.js'
import type { HostPool, HostSpec } from '../host-pool.js'
import { createLifetimeManager } from '../lifetime-manager.js'
import { createRemovalHold, heldSpecs } from '../removal-hold.js'
import { forkRig } from './host-fakes.js'

const ORIGIN = 'https://offer.example'
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id)!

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

/** A pool over fake hosts, with the order of what its storage was cleared for, and a row that stays listed until the test says. */
function rig () {
  const forks = forkRig()
  const events: string[] = []
  const pool: HostPool = createHostPool({
    privateSession: false,
    fork: (spec) => { events.push(`fork ${spec.declarationId}`); return forks.fork(spec) },
    clearStorage: async (_origin, id) => { events.push(`clear ${id}`) },
    setTimer: () => 0,
    exitWaitMs: 50
  })
  const listed = new Set<string>()
  const read = (principal: string): HostSpec | null => listed.has(principal) ? specOf(principal === principalOf('tun') ? 'tun' : 'a', { tunnel: principal === principalOf('tun') }) : null
  return { pool, forks, events, listed, read }
}

describe('the hold on an integration being removed', () => {
  it('answers nothing for a principal on hold, and what is read for any other', () => {
    const hold = createRemovalHold()
    const read = (principal: string): string | null => `spec of ${principal}`
    const guarded = hold.except(read)
    hold.refuse('a')
    expect(guarded('a')).toBeNull()
    expect(guarded('b')).toBe('spec of b')
    hold.allow('a')
    expect(guarded('a')).toBe('spec of a')
  })

  it('stays on hold until every removal that refused it has allowed it', () => {
    const hold = createRemovalHold()
    hold.refuse('a')
    hold.refuse('a')
    hold.allow('a')
    expect(hold.holds('a')).toBe(true)
    hold.allow('a')
    expect(hold.holds('a')).toBe(false)
    hold.allow('a')
    expect(hold.holds('a')).toBe(false)
  })
})

describe('a call that waits for the end of a host whose row is still listed', () => {
  it('starts a new host in the cleared session when nothing holds the principal (the race)', async () => {
    const { pool, forks, events, listed, read } = rig()
    const a = principalOf('a')
    listed.add(a)
    await pool.acquire(a, () => read(a))
    const ending = pool.end(a)
    const waiting = pool.acquire(a, () => read(a))
    await ending
    expect((await waiting).ok).toBe(true)
    expect(forks.fork).toHaveBeenCalledTimes(2)
    expect(events).toEqual(['fork a', 'clear a', 'fork a'])
  })

  it('finds nothing to start while the principal is on hold, and no host is left in the cleared session', async () => {
    const { pool, forks, events, listed, read } = rig()
    const hold = createRemovalHold()
    const a = principalOf('a')
    listed.add(a)
    const resolve = hold.except(read)
    await pool.acquire(a, () => resolve(a))
    hold.refuse(a)
    const ending = pool.end(a)
    const waiting = pool.acquire(a, () => resolve(a))
    await ending
    expect(await waiting).toEqual({ ok: false, reason: 'unknown' })
    expect(forks.fork).toHaveBeenCalledTimes(1)
    expect(pool.live()).toEqual([])
    expect(events).toEqual(['fork a', 'clear a'])
  })

  it('does not start the host of a lifetime start either, so the stream of a tunnel is refused and no server serves it', async () => {
    const { pool, forks, listed, read } = rig()
    const hold = createRemovalHold()
    const tun = principalOf('tun')
    listed.add(tun)
    const specFor = hold.except(read)
    const manager = createLifetimeManager({
      pool,
      specOf: specFor,
      live: (principal) => pool.live().includes(principal),
      installed: () => [tun],
      setTimer: () => () => {},
      log: () => {}
    })
    const opened: string[] = []
    const tunnels = createIntegrationTunnels({
      profileSecret: new Uint8Array(32),
      canRun: (principal) => specFor(principal)?.tunnel === true,
      openThrough: async (principal) => {
        const started = await manager.start(principal)
        opened.push(`${principal} ${started.ok ? 'started' : started.reason}`)
        throw new Error('no stream')
      }
    })
    expect((await manager.start(tun)).ok).toBe(true)
    hold.refuse(tun)
    const ending = (async () => { await tunnels.stop(tun); await pool.end(tun) })()
    // A connection routed to the tunnel, and a stream of one already accepted, while its host is on its way out.
    await expect(tunnels.endpoint(tun)).rejects.toThrow('cannot run now')
    const waiting = manager.start(tun)
    await ending
    expect(await waiting).toEqual({ ok: false, reason: 'unknown' })
    expect(forks.fork).toHaveBeenCalledTimes(1)
    expect(pool.live()).toEqual([])
    expect(tunnels.running()).toEqual([])
    manager.shutdown()
  })

  it('starts again once the removal was refused and the principal allowed', async () => {
    const { pool, forks, listed, read } = rig()
    const hold = createRemovalHold()
    const a = principalOf('a')
    listed.add(a)
    const resolve = hold.except(read)
    await pool.acquire(a, () => resolve(a))
    hold.refuse(a)
    await pool.end(a)
    expect(await pool.acquire(a, () => resolve(a))).toEqual({ ok: false, reason: 'unknown' })
    hold.allow(a)
    expect((await pool.acquire(a, () => resolve(a))).ok).toBe(true)
    expect(forks.fork).toHaveBeenCalledTimes(2)
  })
})

describe('the readers a removal holds', () => {
  it('answer nothing for a held principal, an on-the-fly spec of the same principal included, and the spec again once it is allowed', () => {
    const hold = createRemovalHold()
    const principal = principalOf('a')
    const installed = specOf('a')
    const readers = heldSpecs({ hold, testing: new Map(), installed: () => installed, onTheFly: () => specOf('a', { kind: 'on-the-fly' }) })
    expect(readers.specOf(principal)).toBe(installed)
    hold.refuse(principal)
    expect(readers.specOf(principal)).toBeNull()
    expect(readers.lifetimeSpecOf(principal)).toBeNull()
    hold.allow(principal)
    expect(readers.lifetimeSpecOf(principal)).toBe(installed)
  })

  it('read a tested spec before the installed one, and the on-the-fly one last', () => {
    const principal = principalOf('a')
    const tested = specOf('a', { declarationId: 'tested' })
    const fly = specOf('a', { kind: 'on-the-fly' })
    const hold = createRemovalHold()
    expect(heldSpecs({ hold, testing: new Map([[principal, tested]]), installed: () => specOf('a'), onTheFly: () => fly }).specOf(principal)).toBe(tested)
    expect(heldSpecs({ hold, testing: new Map(), installed: () => null, onTheFly: () => fly }).lifetimeSpecOf(principal)).toBe(fly)
  })
})
