import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { moveInList } from '../../../integrations/registry-edit.js'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, moveRow, setMode } from '../../../protocols/resolution/load-order.js'
import { loadOrderOf } from '../builtins/loading.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { migrateLoadOrder } from '../migrate-load-order.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { installed, profile } from './support.js'
import { withIpfsSource } from '../../../protocols/resolution/tests/earlier-ipfs-rows.test-helpers.js'

/** The key the settings file still holds, and what `SettingsStore` does with it. */
function settingsHolding (value?: unknown): { retiredValue: () => unknown, dropRetired: () => void, dropped: () => boolean } {
  let held = value
  let dropped = false
  return { retiredValue: () => held, dropRetired: () => { held = undefined; dropped = true }, dropped: () => dropped }
}

/** A start of the browser over the profile folder `userData`: the registry read from disk, the built-ins seeded. */
function start (userData: string, privateSession = false): IntegrationsService {
  const service = createIntegrationsService({ userData, privateSession, log: () => {} })
  seedBuiltins(service, builtinEnv())
  return service
}

const migrate = (service: IntegrationsService, settings: ReturnType<typeof settingsHolding>) => migrateLoadOrder({ service, settings, log: () => {} })
const MINE: Integration = { type: 'data-gathering', id: 'mine', name: 'Mine', records: ['ipfs'] }

describe('the load order the settings file held', () => {
  it('leaves a profile that never chose one in the recommended order, with nothing to drop', () => {
    const service = start(profile())
    const settings = settingsHolding()
    expect(migrate(service, settings)).toBe('none')
    expect(loadOrderOf(service.entries())).toEqual(DEFAULT_LOAD_ORDER)
    expect(settings.dropped()).toBe(false)
  })

  it('gives the rows the order and the modes the file spells, across record types, and drops the key', () => {
    const wanted = setMode(setMode(moveRow(moveRow(DEFAULT_LOAD_ORDER, 'https', 2), 'ipfs-gateways', 1), 'ipfs-node', 'ask'), 'http', 'on')
    const service = start(profile())
    const settings = settingsHolding(encodeLoadOrder(wanted))
    expect(migrate(service, settings)).toBe('migrated')
    expect(loadOrderOf(service.entries())).toEqual(wanted)
    expect(settings.dropped()).toBe(true)
  })

  it('keeps the result across a restart, and a later start with the key gone changes nothing', () => {
    const dir = profile()
    const wanted = withIpfsSource(moveRow(DEFAULT_LOAD_ORDER, 'swarm-node', 0), 'gateways')
    migrate(start(dir), settingsHolding(encodeLoadOrder(wanted)))
    const again = start(dir)
    expect(loadOrderOf(again.entries())).toEqual(wanted)
    expect(migrate(again, settingsHolding())).toBe('none')
    expect(loadOrderOf(again.entries())).toEqual(wanted)
  })

  it('runs at each start while the file holds the key, so a file seeded before a start is what that start runs with', () => {
    const dir = profile()
    const first = start(dir)
    const stale = settingsHolding(encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'https', 'off')))
    expect(migrate(first, stale)).toBe('migrated')
    first.change((rows) => moveInList(rows, { id: 'builtin:load-http', key: 'http' }, 0))
    const kept = loadOrderOf(first.entries())
    const second = start(dir)
    expect(loadOrderOf(second.entries())).toEqual(kept)
    const newer = settingsHolding(encodeLoadOrder(DEFAULT_LOAD_ORDER))
    expect(migrate(second, newer)).toBe('migrated')
    expect(loadOrderOf(second.entries())).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('leaves an installed row in the place it holds, among the rows the file orders', () => {
    const service = start(profile())
    expect(service.install(installed(MINE, 'ipfs')).ok).toBe(true)
    const before = loadOrderOf(service.entries())
    expect(before.map((row) => row.id)).toEqual(['owner', 'ipfs-node', 'swarm-node', 'ipfs-gateways', 'https://site.example#mine', 'https', 'http'])
    const wanted = moveRow(DEFAULT_LOAD_ORDER, 'owner', 5)
    expect(migrate(service, settingsHolding(encodeLoadOrder(wanted)))).toBe('migrated')
    expect(loadOrderOf(service.entries()).map((row) => row.id)).toEqual(['ipfs-node', 'swarm-node', 'ipfs-gateways', 'https', 'https://site.example#mine', 'http', 'owner'])
  })

  it('drops a value that is not an order and leaves the order the registry holds', () => {
    const service = start(profile())
    for (const value of ['not an order', 7, 'owner:on']) {
      const settings = settingsHolding(value)
      expect(migrate(service, settings)).toBe('none')
      expect(settings.dropped()).toBe(true)
    }
    expect(loadOrderOf(service.entries())).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('keeps the key for the next start when the registry cannot keep the result', () => {
    const service = start(profile())
    const refusing: IntegrationsService = { ...service, change: () => ({ ok: false, reason: 'not-saved' }) }
    const settings = settingsHolding(encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on')))
    expect(migrate(refusing, settings)).toBe('refused')
    expect(settings.dropped()).toBe(false)
  })

  it('reads nothing in a private window, whose copy of the registry already holds the order of the profile', () => {
    const dir = profile()
    const wanted = moveRow(DEFAULT_LOAD_ORDER, 'https', 1)
    migrate(start(dir), settingsHolding(encodeLoadOrder(wanted)))
    const privateWindow = start(dir, true)
    const settings = settingsHolding(encodeLoadOrder(DEFAULT_LOAD_ORDER))
    expect(migrate(privateWindow, settings)).toBe('private-session')
    expect(loadOrderOf(privateWindow.entries())).toEqual(wanted)
    expect(settings.dropped()).toBe(false)
  })
})
