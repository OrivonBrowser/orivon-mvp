import { describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { followInstalledTunnels } from '../../route/tunnel-keys.js'
import type { SettingsStore } from '../../settings/settings-store.js'
import { proxySetup } from '../proxy-setup.js'
import { TOR_ENTRY, TOR_KEY, TOR_PRINCIPAL } from './tunnel-fixtures.test-helpers.js'

// The Test of an installed tunnel: one connection is opened through its server, which is what starts its code, so an answer says the tunnel carried something.

const settings = { get: () => '' as never, set: vi.fn() } as unknown as SettingsStore
const carries = (connect: () => Promise<unknown>) => vi.fn(() => ({ connect })) as never
const testWith = async (servers: unknown, connect = carries(async () => ({ destroy: () => {} }))) => {
  followInstalledTunnels(() => [TOR_PRINCIPAL])
  try {
    const ctx = { routes: { nym: { state: () => ({ state: 'idle' }) }, targetOf: () => undefined }, integrations: { entries: () => [TOR_ENTRY] }, integrationHost: servers === undefined ? undefined : { tunnels: servers, tunnelHealth: { conditionOf: () => undefined } }, privateTunnel: null } as unknown as SubsystemContext
    return await proxySetup(ctx, settings, connect).test(TOR_KEY)
  } finally {
    followInstalledTunnels(() => [])
  }
}

describe('the Test of an installed tunnel', () => {
  it('opens one connection through it and says how long that took, by its name', async () => {
    const endpoint = vi.fn(async () => ({ port: 1, secret: 's' }))
    const opened: unknown[] = []
    const connect = carries(async (...to: unknown[]) => { opened.push(to.slice(0, 2)); return { destroy: () => {} } })
    expect(await testWith({ endpoint }, connect)).toMatchObject({ tunnel: 'Tor', ok: true, ms: expect.any(Number) })
    expect(endpoint).toHaveBeenCalledWith(TOR_PRINCIPAL)
    expect(opened, 'an address everybody knows, which says nothing of the person').toEqual([['example.com', 443]])
  })

  it('says it carried nothing where its server answers and no connection comes through', async () => {
    const server = { endpoint: async () => ({ port: 1, secret: 's' }) }
    expect(await testWith(server, carries(async () => { throw new Error('every gateway is unreachable') }))).toEqual({ tunnel: 'Tor', ok: false, detail: '' })
  })

  it('says why it could not start, and that it cannot be started where there is no host', async () => {
    expect(await testWith({ endpoint: async () => { throw new Error('no opener') } })).toEqual({ tunnel: 'Tor', ok: false, detail: 'no opener' })
    expect(await testWith(undefined)).toEqual({ tunnel: 'Tor', ok: false, detail: 'It cannot be started here.' })
  })
})
