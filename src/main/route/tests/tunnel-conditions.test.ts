import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { SOCKS5_ID } from '../../integrations/builtins/tunnels.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { createOwnConditions } from '../../integrations/own-conditions.js'
import { seeded } from '../../integrations/tests/support.js'
import { registerTunnelConditions } from '../tunnel-conditions.js'

interface World {
  settings: Record<string, unknown>
}

function rig () {
  const w: World = { settings: { 'network.route.kind': 't-1', 'network.route.proxy': '' } }
  const conditions = createOwnConditions()
  const settingListeners = new Set<(change: { key: string }) => void>()
  registerTunnelConditions(conditions, {
    settings: { get: (key) => w.settings[key], onChange: (listener) => { settingListeners.add(listener); return () => { settingListeners.delete(listener) } } }
  })
  const entries = seeded(...describeBuiltins({ modules: [] }))
  const row = (id: string): IntegrationEntry => entries.find((entry) => entry.id === id) as IntegrationEntry
  return { w, conditions, entries, row, settingListeners }
}

describe('the condition of the tunnels', () => {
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
    const others = entries.filter((entry) => entry.id !== SOCKS5_ID)
    expect(others.length).toBeGreaterThan(0)
    for (const entry of others) expect(conditions.read(entry)).toBeUndefined()
  })

  it('tells the registry when one of the settings it reads changes, and no other setting', () => {
    const { conditions, settingListeners } = rig()
    let told = 0
    conditions.onChange(() => { told += 1 })
    for (const key of ['network.route.proxy', 'network.route.kind']) for (const listener of [...settingListeners]) listener({ key })
    expect(told).toBe(2)
    for (const listener of [...settingListeners]) listener({ key: 'theme' })
    expect(told).toBe(2)
  })
})
