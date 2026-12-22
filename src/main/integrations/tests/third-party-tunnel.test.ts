import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { setPrivateWindows, setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { activeInstalledTunnel, NYM_ID, SOCKS5_ID } from '../builtins/tunnels.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { privateView } from '../registry-assembly.js'
import { activeTunnelOf, NO_THIRD_PARTY_TUNNELS, thirdPartyTunnelsOf } from '../third-party-tunnel-subsystem.js'
import { builtIn, installed, profile, seeded } from './support.js'

const TUNNEL: Integration = { type: 'tunnel', id: 'tor', name: 'Tor', kinds: ['tcp'] }
const PRINCIPAL = 'integration:https://site.example#tor'
const REF = { id: 'https://site.example#tor', key: 'browser' }

function open (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('nym', 'tunnel', 'browser', { id: NYM_ID }), builtIn('socks5', 'tunnel', 'browser', { id: SOCKS5_ID })])
  return service
}

describe('the active tunnel integration', () => {
  it('is none while only the built-in tunnels are in the registry, and none while the installed one is idle', () => {
    const service = open()
    expect(activeTunnelOf(service)).toBeUndefined()
    service.install(installed(TUNNEL, 'browser'))
    expect(activeInstalledTunnel(service.entries())).toBeUndefined()
    expect(activeTunnelOf(service)).toBeUndefined()
  })

  it('is the installed tunnel the person switched on, with the name they read, and none again once it is switched off or removed', () => {
    const service = open()
    service.install(installed(TUNNEL, 'browser'))
    service.change((rows) => setState(rows, REF, 'on'))

    expect(activeTunnelOf(service)).toEqual({ principal: PRINCIPAL, name: 'Tor' })

    service.change((rows) => setState(rows, { id: NYM_ID, key: 'browser' }, 'on'))
    expect(activeTunnelOf(service)).toBeUndefined()

    service.change((rows) => setState(rows, REF, 'on'))
    service.uninstall(REF.id)
    expect(activeTunnelOf(service)).toBeUndefined()
  })

  it('is none in a private window that holds no allowed copy of the tunnel, and the copy once the person allowed it there', () => {
    const rows: readonly IntegrationEntry[] = seeded(builtIn('nym', 'tunnel', 'browser', { id: NYM_ID }), installed(TUNNEL, 'browser'))
    const on = rows.map((row) => row.builtIn ? { ...row, state: 'idle' as const } : { ...row, state: 'on' as const })
    expect(activeTunnelOf({ entries: () => on })).toMatchObject({ principal: PRINCIPAL })

    expect(activeTunnelOf({ entries: () => privateView(on, []) })).toBeUndefined()

    const allowed = setPrivateWindows(on, REF.id, true)
    if (!allowed.ok) throw new Error('refused')
    expect(activeTunnelOf({ entries: () => privateView(allowed.entries, []) })).toMatchObject({ principal: PRINCIPAL })
  })
})

describe('the tunnels handed to the routes', () => {
  it('tell the routes after each change of the registry or the grants, and close the servers of every tunnel that is no longer on', () => {
    const service = open()
    service.install(installed(TUNNEL, 'browser'))
    const stopped: boolean[][] = []
    const servers = { endpoint: vi.fn(async () => ({ port: 1, secret: 's' })), stopWhere: vi.fn(async (stop: (principal: string) => boolean) => { stopped.push([stop(PRINCIPAL), stop('integration:https://other.example#tor')]) }) }
    const tunnels = thirdPartyTunnelsOf(service, servers)
    const heard = vi.fn()
    const stop = tunnels.onChange(heard)

    service.change((rows) => setState(rows, REF, 'on'))
    expect(heard).toHaveBeenCalled()
    expect(stopped.at(-1)).toEqual([false, true])

    heard.mockClear()
    service.change((rows) => setState(rows, { id: NYM_ID, key: 'browser' }, 'on'))
    expect(heard).toHaveBeenCalled()
    expect(stopped.at(-1), 'a tunnel the person can still pick keeps its server').toEqual([false, true])

    service.change((rows) => setState(rows, REF, 'off'))
    expect(stopped.at(-1)).toEqual([true, true])

    stop()
    heard.mockClear()
    service.change((rows) => setState(rows, REF, 'on'))
    expect(heard).not.toHaveBeenCalled()
  })

  it('ask the host pool for the server of the principal, and refuse in words when there is no pool', async () => {
    const service = open()
    const servers = { endpoint: vi.fn(async () => ({ port: 4, secret: 's' })), stopWhere: vi.fn(async () => {}) }
    await expect(thirdPartyTunnelsOf(service, servers).endpoint(PRINCIPAL)).resolves.toEqual({ port: 4, secret: 's' })
    expect(servers.endpoint).toHaveBeenCalledWith(PRINCIPAL)
    await expect(thirdPartyTunnelsOf(service, undefined).endpoint(PRINCIPAL)).rejects.toThrow('cannot be started')
  })

  it('are none for a window that has no registry or is held to Nym', async () => {
    expect(NO_THIRD_PARTY_TUNNELS.on()).toEqual([])
    await expect(NO_THIRD_PARTY_TUNNELS.endpoint(PRINCIPAL)).rejects.toThrow()
    expect(() => NO_THIRD_PARTY_TUNNELS.onChange(() => {})()).not.toThrow()
  })
})
