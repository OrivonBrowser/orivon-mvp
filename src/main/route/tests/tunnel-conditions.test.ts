import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { NYM_ID, SOCKS5_ID } from '../../integrations/builtins/tunnels.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { createOwnConditions } from '../../integrations/own-conditions.js'
import { seeded } from '../../integrations/tests/support.js'
import type { NymState } from '../nym-status.js'
import type { RouteService } from '../route-service.js'
import { registerTunnelConditions } from '../tunnel-conditions.js'

interface World {
  settings: Record<string, unknown>
  nym: NymState
  changed: Array<() => void>
}

function rig () {
  const w: World = { settings: { 'network.nym.enabled': true, 'network.route.kind': 'nym', 'network.route.proxy': '' }, nym: { state: 'idle' }, changed: [] }
  const conditions = createOwnConditions()
  const settingListeners = new Set<(change: { key: string }) => void>()
  const nymListeners = new Set<() => void>()
  registerTunnelConditions(conditions, {
    settings: { get: (key) => w.settings[key], onChange: (listener) => { settingListeners.add(listener); return () => { settingListeners.delete(listener) } } },
    routes: { nym: { state: () => w.nym, onChange: (listener) => { nymListeners.add(listener); return () => { nymListeners.delete(listener) } } } as RouteService['nym'] }
  })
  const entries = seeded(...describeBuiltins({ modules: [] }))
  const row = (id: string): IntegrationEntry => entries.find((entry) => entry.id === id) as IntegrationEntry
  return { w, conditions, entries, row, settingListeners, nymListeners }
}

describe('the condition of the tunnels', () => {
  it('reads the Nym switch and the tunnel', () => {
    const { w, conditions, row } = rig()
    const of = (): ReturnType<typeof conditions.read> => conditions.read(row(NYM_ID))
    expect(of()).toEqual({ status: 'working' })
    w.nym = { state: 'connecting' }
    expect(of()).toEqual({ status: 'starting' })
    w.nym = { state: 'failed', reason: 'no gateway' }
    expect(of()).toEqual({ status: 'failing', reason: 'no gateway' })
    w.nym = { state: 'unavailable', cause: 'not-in-build', reason: 'This build has no tunnel' }
    expect(of()).toEqual({ status: 'needs-setup', reason: 'This build has no tunnel' })
    w.settings['network.nym.enabled'] = false
    expect(of()).toEqual({ status: 'needs-setup', reason: 'Turned off in Settings' })
  })

  it('reads the address of the own tunnel only while it is the one in use', () => {
    const { w, conditions, row } = rig()
    expect(conditions.read(row(SOCKS5_ID))).toEqual({ status: 'working' })
    w.settings['network.route.kind'] = 'socks5'
    expect(conditions.read(row(SOCKS5_ID))).toEqual({ status: 'needs-setup', reason: 'No address in Settings' })
    w.settings['network.route.proxy'] = '127.0.0.1:9050'
    expect(conditions.read(row(SOCKS5_ID))).toEqual({ status: 'working' })
  })

  it('has no word about any other row', () => {
    const { conditions, entries } = rig()
    const others = entries.filter((entry) => entry.id !== NYM_ID && entry.id !== SOCKS5_ID)
    expect(others.length).toBeGreaterThan(0)
    for (const entry of others) expect(conditions.read(entry)).toBeUndefined()
  })

  it('tells the registry when the tunnel or one of the settings it reads changes, and no other setting', () => {
    const { conditions, settingListeners, nymListeners } = rig()
    let told = 0
    conditions.onChange(() => { told += 1 })
    for (const listener of [...nymListeners]) listener()
    expect(told).toBe(2)
    for (const listener of [...settingListeners]) listener({ key: 'network.route.proxy' })
    expect(told).toBe(4)
    for (const listener of [...settingListeners]) listener({ key: 'theme' })
    expect(told).toBe(4)
  })
})
