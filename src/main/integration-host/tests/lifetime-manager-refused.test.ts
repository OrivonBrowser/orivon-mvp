import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createHostPool } from '../host-pool.js'
import { createLifetimeManager } from '../lifetime-manager.js'
import { forkRig } from './host-fakes.js'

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
