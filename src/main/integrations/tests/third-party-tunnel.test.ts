import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { setPrivateWindows, setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { installedTunnelsOn, SOCKS5_ID } from '../builtins/tunnels.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { privateView } from '../registry-assembly.js'
import { tunnelsOnOf, NO_THIRD_PARTY_TUNNELS, thirdPartyTunnelsOf } from '../third-party-tunnel-subsystem.js'
import { builtIn, installed, profile, seeded } from './support.js'

const TUNNEL: Integration = { type: 'tunnel', id: 'tor', name: 'Tor', kinds: ['tcp'] }
const PRINCIPAL = 'integration:https://site.example#tor'
const REF = { id: 'https://site.example#tor', key: 'browser' }
/** A second built-in tunnel row: the registry's rules hold for any number of them. */
const OTHER_ID = 'builtin:other'

function open (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('other', 'tunnel', 'browser', { id: OTHER_ID }), builtIn('socks5', 'tunnel', 'browser', { id: SOCKS5_ID })])
  return service
}

const OTHER_ROW = { id: OTHER_ID, key: 'browser' }
const SECOND: Integration = { type: 'tunnel', id: 'other', name: 'Other', kinds: ['tcp'] }

describe('the installed tunnels that are on', () => {
  it('are none while only the built-in tunnels are in the registry', () => {
    const service = open()
    expect(tunnelsOnOf(service)).toEqual([])
    expect(installedTunnelsOn(service.entries())).toEqual([])
  })

  it('are every installed tunnel that was not switched off, each with its name and its own key, beside the built-in ones', () => {
    const service = open()
    service.install(installed(TUNNEL, 'browser'))
    service.install(installed(SECOND, 'browser'))
    expect(tunnelsOnOf(service).map((tunnel) => tunnel.name), 'the later install is on top').toEqual(['Other', 'Tor'])
    expect(new Set(tunnelsOnOf(service).map((tunnel) => tunnel.key)).size).toBe(2)
    expect(service.entries().filter((row) => row.type === 'tunnel' && row.state === 'on')).toHaveLength(4)

    service.change((rows) => setState(rows, REF, 'off'))
    expect(tunnelsOnOf(service).map((tunnel) => tunnel.name)).toEqual(['Other'])

    service.change((rows) => setState(rows, REF, 'on'))
    service.uninstall(REF.id)
    expect(tunnelsOnOf(service).map((tunnel) => tunnel.name)).toEqual(['Other'])
  })

  it('are in a private window unless the person said no for one', () => {
    const rows: readonly IntegrationEntry[] = seeded(builtIn('other', 'tunnel', 'browser', { id: OTHER_ID }), installed(TUNNEL, 'browser'))
    expect(tunnelsOnOf({ entries: () => privateView(rows, []) })).toMatchObject([{ principal: PRINCIPAL }])

    const refused = setPrivateWindows(rows, REF.id, false)
    if (!refused.ok) throw new Error('refused')
    expect(tunnelsOnOf({ entries: () => privateView(refused.entries, []) })).toEqual([])
  })
})

describe('the tunnels handed to the routes', () => {
  it('tell the routes after each change of the registry or the grants, and close the servers of every tunnel that is no longer on', () => {
    const service = open()
    service.install(installed(TUNNEL, 'browser'))
    service.change((rows) => setState(rows, REF, 'off'))
    const stopped: boolean[][] = []
    const servers = { endpoint: vi.fn(async () => ({ port: 1, secret: 's' })), stopWhere: vi.fn(async (stop: (principal: string) => boolean) => { stopped.push([stop(PRINCIPAL), stop('integration:https://other.example#tor')]) }) }
    const tunnels = thirdPartyTunnelsOf(service, servers)
    const heard = vi.fn()
    const stop = tunnels.onChange(heard)

    service.change((rows) => setState(rows, REF, 'on'))
    expect(heard).toHaveBeenCalled()
    expect(stopped.at(-1)).toEqual([false, true])

    heard.mockClear()
    service.change((rows) => setState(rows, OTHER_ROW, 'off'))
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

describe('the person\'s own SOCKS5 address switched off', () => {
  it('is said to the routes, and switched on again it is not', () => {
    const service = open()
    const tunnels = thirdPartyTunnelsOf(service, undefined)
    expect(tunnels.ownOff?.()).toBe(false)
    service.change((rows) => setState(rows, { id: SOCKS5_ID, key: 'browser' }, 'off'))
    expect(tunnels.ownOff?.()).toBe(true)
    service.change((rows) => setState(rows, { id: SOCKS5_ID, key: 'browser' }, 'on'))
    expect(tunnels.ownOff?.()).toBe(false)
  })
})
