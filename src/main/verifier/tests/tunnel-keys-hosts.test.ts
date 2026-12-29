// What the host is given and takes of tunnels that are known by key alone: a front only where the hub asks names on that very tunnel, a call or a load only of a tunnel
// there is or has been, a name for each, and a host started again when they change.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createIntegrationsEntry } from './tunnel-keys-hosts.test-helpers.js'
import { followInstalledTunnels, followRecordedTunnels, tunnelKeyOf } from '../../route/tunnel-keys.js'
import { profileOrigin } from '../../route/route-hub.js'
import type { RouteService } from '../../route/route-service.js'
import { tunnelNameOf } from '../../../protocols/verifier-host/tunnel-words.js'
import { isCallRoute } from '../host-message-guards.js'
import { LOAD_ROUTES } from '../load-steps-check.js'
import { tunnelNames, tunnelsSignature } from '../tunnel-names.js'

vi.mock('electron', () => ({ app: { resolveProxy: async () => 'DIRECT' } }))
const { tunnelProfileFronts } = await import('../host-proxy.js')

const PRINCIPAL = integrationPrincipal('https://relay.example', 'relay') ?? ''

afterEach(() => { followInstalledTunnels(() => []); followRecordedTunnels(() => []) })

describe('a call and a load of a tunnel', () => {
  it('are taken for every tunnel there is or has been, and refused for a key nobody knows', () => {
    followInstalledTunnels(() => [PRINCIPAL])
    followRecordedTunnels(() => ['t-ffffffffffffffff'])
    for (const route of [tunnelKeyOf(PRINCIPAL), 't-ffffffffffffffff', 'socks5']) {
      expect(isCallRoute(route), route).toBe(true)
      expect(LOAD_ROUTES.has(route), route).toBe(true)
    }
    for (const route of ['t-0000000000000000', 'off', 'browser', '', 7, null]) {
      expect(isCallRoute(route), String(route)).toBe(false)
      expect(LOAD_ROUTES.has(route), String(route)).toBe(false)
    }
    expect(isCallRoute(undefined)).toBe(true)
    expect(LOAD_ROUTES.has('direct')).toBe(true)
  })
})

describe('the fronts of the tunnel profiles', () => {
  /** A hub that asks names on `asked` for the profile origin of each, as the real one does for the profiles it knows. */
  function routes (asked: Readonly<Record<string, string | undefined>>): { routes: RouteService, opened: string[] } {
    const opened: string[] = []
    const hub = {
      askRouteOf: (origin: string) => origin in asked ? { route: asked[origin] } : undefined,
      front: async (origin: string) => { opened.push(origin); return { port: 4000 + opened.length, username: 'u', secret: 's' } }
    }
    return { routes: { hub } as unknown as RouteService, opened }
  }

  it('are one for each known tunnel whose own route the hub asks on, and none is opened for any other', async () => {
    followInstalledTunnels(() => [PRINCIPAL])
    followRecordedTunnels(() => ['t-ffffffffffffffff'])
    const key = tunnelKeyOf(PRINCIPAL)
    // The hub does not know the recorded tunnel's profile, and would ask the installed one's on another tunnel.
    const { routes: service, opened } = routes({ [profileOrigin('socks5')]: 'socks5', [profileOrigin(key)]: 'socks5' })
    expect(Object.keys(await tunnelProfileFronts(service))).toEqual(['socks5'])
    expect(opened).toEqual([profileOrigin('socks5')])
  })
})

describe('the names of the tunnels', () => {
  it('are each installed integration\'s own, and plain words for one that is gone', () => {
    const names = tunnelNames([createIntegrationsEntry(PRINCIPAL, 'Relay')])
    expect(tunnelNameOf(tunnelKeyOf(PRINCIPAL), names)).toBe('Relay')
    expect(tunnelNameOf('socks5', names)).toBe('your proxy')
    expect(tunnelNameOf('t-ffffffffffffffff', names)).toBe('the tunnel you installed')
  })

  it('change the signature the host is started under when a tunnel is added, renamed or removed, and only then', () => {
    const none = tunnelsSignature([])
    followInstalledTunnels(() => [PRINCIPAL])
    const added = tunnelsSignature([createIntegrationsEntry(PRINCIPAL, 'Relay')])
    expect(added).not.toBe(none)
    expect(tunnelsSignature([createIntegrationsEntry(PRINCIPAL, 'Relay')])).toBe(added)
    expect(tunnelsSignature([createIntegrationsEntry(PRINCIPAL, 'Relay two')])).not.toBe(added)
    followInstalledTunnels(() => [])
    expect(tunnelsSignature([])).toBe(none)
  })
})
