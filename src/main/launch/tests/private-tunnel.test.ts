import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { serializeInstalled } from '../../integrations/entry-codec.js'
import { INSTALLED_FILE, INTEGRATIONS_DIR } from '../../integrations/stored-file.js'
import { defaultTunnelOfBuild, keepTunnelKey, ownKeyOf, SHARED_INSTALLED_KEY, SOCKS5_KEY } from '../../route/tunnel-keys.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { holdsTunnel, tunnelNameOf, tunnelToOpen } from '../private-tunnel.js'

const PRINCIPAL = 'integration:https://relay.example#relay'
const DECLARATION = { id: 'relay', name: 'Relay', type: 'tunnel' as const, hosting: 'page' as const, kinds: ['tcp' as const] }
const row = (state: 'on' | 'off'): IntegrationEntry => ({
  id: 'https://relay.example#relay', principal: PRINCIPAL, type: 'tunnel', key: 'browser', origin: 'https://relay.example', builtIn: false, name: 'Relay', scope: 'browser', state, order: 1, installedAt: 0,
  declaration: DECLARATION, declarationHash: declarationHashOf(DECLARATION)
}) as unknown as IntegrationEntry

let dir = ''
const install = (...rows: IntegrationEntry[]): void => {
  mkdirSync(join(dir, INTEGRATIONS_DIR), { recursive: true })
  writeFileSync(join(dir, INTEGRATIONS_DIR, INSTALLED_FILE), serializeInstalled(rows, []))
}

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-private-tunnel-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('the tunnel a private window is held to', () => {
  const key = ownKeyOf(PRINCIPAL)

  it('is held by a folder whose rows have it switched on, and by no other', () => {
    expect(holdsTunnel(dir, key)).toBe(false)
    install(row('off'))
    expect(holdsTunnel(dir, key)).toBe(false)
    install(row('on'))
    expect(holdsTunnel(dir, key)).toBe(true)
    expect(holdsTunnel(dir, 't-0123456789abcdef')).toBe(false)
    expect(tunnelNameOf(dir, key)).toBe('Relay')
    expect(tunnelNameOf(dir, 't-0123456789abcdef')).toBeNull()
  })

  it('is never the person\'s own address, and the build\'s own tunnel is held by its row, as any other', () => {
    install(row('on'))
    expect(holdsTunnel(dir, SOCKS5_KEY)).toBe(false)
    expect(holdsTunnel(dir, defaultTunnelOfBuild()), 'no row of it: a window is not held to what it has not').toBe(false)
  })

  it('is the default tunnel, or the first installed one when the default is the person\'s own address', () => {
    expect(tunnelToOpen(dir, defaultTunnelOfBuild())).toBe(defaultTunnelOfBuild())
    install(row('on'))
    expect(tunnelToOpen(dir, SOCKS5_KEY)).toBe(key)
    expect(tunnelToOpen(dir, key)).toBe(key)
  })

  it('is named to a new process by a key it can read itself, never the shared key of an earlier build', () => {
    install(row('on'))
    expect(tunnelToOpen(dir, SHARED_INSTALLED_KEY), 'nothing says which tunnel that was, so the one that is on is not taken for it').toBe(SHARED_INSTALLED_KEY)
    expect(holdsTunnel(dir, SHARED_INSTALLED_KEY), 'and no window opens on it').toBe(false)
    keepTunnelKey(PRINCIPAL, SHARED_INSTALLED_KEY)
    expect(tunnelToOpen(dir, SHARED_INSTALLED_KEY)).toBe(key)
  })
})
