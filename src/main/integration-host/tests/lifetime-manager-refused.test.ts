import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createHostPool } from '../host-pool.js'
import type { HostSpec } from '../host-pool.js'
import { createHostProcess } from '../host-process.js'
import { createLifetimeManager } from '../lifetime-manager.js'
import { fakePort, forkRig } from './host-fakes.js'

const ORIGIN = 'https://offer.example'
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id)!

describe('a start the pool refuses', () => {
  it('is in the log with what the lifetime knows of why the spec read as none, never a bare unknown', async () => {
    const logs: string[] = []
    const pool = createHostPool({ privateSession: false, fork: forkRig().fork, clearStorage: async () => {}, setTimer: () => 0, exitWaitMs: 50, log: (message) => { logs.push(message) } })
    const manager = createLifetimeManager({ pool, specOf: () => null, installed: () => [], whyNone: (principal) => principal === principalOf('held') ? 'its start is refused for this run' : undefined })
    expect(await manager.start(principalOf('held'))).toEqual({ ok: false, reason: 'unknown' })
    expect(await manager.start(principalOf('other'))).toEqual({ ok: false, reason: 'unknown' })
    expect(logs).toHaveLength(2)
    const check = 'the check that reads the spec it starts from (an installed row, a site\'s own copy or an install\'s test) gave none when its turn came'
    expect(logs[0]).toBe(`[integration-host] ${principalOf('held')}: its host was not started (unknown): ${check}: its start is refused for this run`)
    expect(logs[1]).toBe(`[integration-host] ${principalOf('other')}: its host was not started (unknown): ${check}`)
  })
})

describe('a refusal the pool has said', () => {
  const specOf = (id: string): HostSpec => ({ principal: principalOf(id), origin: ORIGIN, declarationId: id, kind: 'installed', allowedInPrivate: true, background: true, egress: false, tunnel: false, entryUrl: `${ORIGIN}/${id}.html`, source: { storage: undefined as never, bundleHash: 'h' } })
  /** A pool whose hosts never open, under a lifetime that writes into the same log. */
  const failing = (logs: string[]) => {
    const log = (message: string): void => { logs.push(message) }
    const pool = createHostPool({ privateSession: false, fork: () => createHostProcess({ open: async () => { throw new Error('no session') }, channel: () => ({ port1: fakePort(), port2: 'port2' }) }), clearStorage: async () => {}, setTimer: () => 0, exitWaitMs: 50, log })
    return createLifetimeManager({ pool, specOf: (principal) => principal === principalOf('bg') ? specOf('bg') : null, installed: () => [principalOf('bg')], setTimer: () => () => {}, log })
  }

  it('is one line of the pool and not a second of the lifetime, when a background host does not start', async () => {
    const logs: string[] = []
    await failing(logs).launch()
    expect(logs.filter((line) => line.includes('was not started'))).toEqual([`[integration-host] ${principalOf('bg')}: its host was not started (failed): its host did not open: no session`])
  })

  it('is two lines for a hundred calls the pool refuses, the lifetime adding none', async () => {
    const logs: string[] = []
    const manager = failing(logs)
    for (let call = 0; call < 100; call += 1) expect(await manager.start(principalOf('bg'))).toMatchObject({ ok: false, reason: 'failed' })
    expect(logs.filter((line) => line.includes('was not started'))).toHaveLength(2)
  })

  it('is two lines in all for a hundred calls, the exit of each host that never opened saying nothing of its own', async () => {
    const logs: string[] = []
    const manager = failing(logs)
    for (let call = 0; call < 100; call += 1) expect(await manager.start(principalOf('bg'))).toMatchObject({ ok: false, reason: 'failed' })
    expect(logs).toHaveLength(2)
    expect(logs[0]).toBe(`[integration-host] ${principalOf('bg')}: its host was not started (failed): its host did not open: no session`)
    expect(logs[1]).toContain('10 times in this run')
  })

  it('still leaves a line when the start itself threw, which no pool line says', async () => {
    const logs: string[] = []
    const manager = createLifetimeManager({
      pool: { acquire: async () => { throw new Error('the pool broke') }, sleep: async () => {} },
      specOf: () => specOf('bg'),
      installed: () => [principalOf('bg')],
      setTimer: () => () => {},
      log: (message) => { logs.push(message) }
    })
    await manager.launch()
    expect(logs.join('\n')).toContain(`${principalOf('bg')} runs in the background and was not started: the pool broke`)
  })
})
