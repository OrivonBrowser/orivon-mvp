import { describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { followInstalledTunnels } from '../../route/tunnel-keys.js'
import type { SettingsStore } from '../../settings/settings-store.js'
import { proxySetup } from '../proxy-setup.js'
import { TOR_ENTRY, TOR_KEY, TOR_PRINCIPAL } from './tunnel-fixtures.test-helpers.js'

// The Test of an installed tunnel: its server is asked for, which starts its code, and no destination is named.

const settings = { get: () => '' as never, set: vi.fn() } as unknown as SettingsStore
const testWith = async (servers: unknown) => {
  followInstalledTunnels(() => [TOR_PRINCIPAL])
  try {
    const ctx = { routes: { nym: { state: () => ({ state: 'idle' }) }, targetOf: () => undefined }, integrations: { entries: () => [TOR_ENTRY] }, integrationHost: servers === undefined ? undefined : { tunnels: servers, tunnelHealth: { conditionOf: () => undefined } }, privateTunnel: null } as unknown as SubsystemContext
    return await proxySetup(ctx, settings).test(TOR_KEY)
  } finally {
    followInstalledTunnels(() => [])
  }
}

describe('the Test of an installed tunnel', () => {
  it('starts it and says how long it took, by its name', async () => {
    const endpoint = vi.fn(async () => ({ port: 1, secret: 's' }))
    expect(await testWith({ endpoint })).toMatchObject({ tunnel: 'Tor', ok: true, ms: expect.any(Number) })
    expect(endpoint).toHaveBeenCalledWith(TOR_PRINCIPAL)
  })

  it('says why it could not start, and that it cannot be started where there is no host', async () => {
    expect(await testWith({ endpoint: async () => { throw new Error('no opener') } })).toEqual({ tunnel: 'Tor', ok: false, detail: 'no opener' })
    expect(await testWith(undefined)).toEqual({ tunnel: 'Tor', ok: false, detail: 'It cannot be started here.' })
  })
})
