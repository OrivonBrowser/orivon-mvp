// The third-party tunnel through the route service: where the kind leaves, what signs in to it, what the setting reads as while
// none is active, the local nodes that follow it, and what happens to what chose it when the integration goes.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { isolationCredentials } from '../../../broker/route/socks5.js'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { INTEGRATION_TUNNEL_TARGET } from '../integration-tunnel-server.js'
import { NYM_TARGET } from '../nym-provider.js'
import type { NymSubsystem } from '../nym-subsystem.js'
import { THIRD_PARTY_PROFILE_ORIGIN } from '../route-hub.js'
import { createRouteService } from '../route-service.js'
import type { ProxySettings, RouteService, RouteServiceOptions } from '../route-service.js'
import type { TunnelKind } from '../route-state.js'
import { RouteStore } from '../route-store.js'
import type { ActiveTunnel, ThirdPartyTunnels } from '../third-party-tunnels.js'

const SITE = 'https://tunnel-lover.example'
const TOR: ActiveTunnel = { principal: 'integration:https://tor.example#tunnel', name: 'Tor' }
const OTHER: ActiveTunnel = { principal: 'integration:https://other.example#tunnel', name: 'Other' }
const SECRET = new Uint8Array(32).fill(7)
const FAKE_NYM: NymSubsystem = { ensure: async () => ({ port: 4, secret: 'nym-secret' }), endpoint: () => undefined, state: () => ({ state: 'off' }), onChange: () => () => {}, test: async () => ({ ok: true, ms: 1 }), tunnels: () => ({ connecting: 0, ready: 0 }), processInfo: () => undefined, setEnabled: () => {}, setPrivacy: () => {}, stop: () => {} }

const closers: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of closers.splice(0)) await close() })

/** The integrations as the route layer sees them: one that can be made active, removed or replaced, and the endpoint it is asked for. */
function tunnels (first: ActiveTunnel | undefined, endpoint: (principal: string) => Promise<{ port: number, secret: string }> = async () => { throw new Error('no server') }, installed?: readonly string[]) {
  let current = first
  const listeners = new Set<() => void>()
  const asked: string[] = []
  const source: ThirdPartyTunnels = {
    on: () => current === undefined ? [] : [{ ...current, key: 'integration' }],
    endpoint: async (principal) => { asked.push(principal); return await endpoint(principal) },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    ...(installed === undefined ? {} : { installed: (principal: string) => installed.includes(principal) })
  }
  return { source, asked, set: (next: ActiveTunnel | undefined) => { current = next; for (const listener of [...listeners]) listener() } }
}

function settingsWith (kind: TunnelKind, everywhere: boolean, proxy = '127.0.0.1:9050'): ProxySettings & { setKind: (next: TunnelKind) => void } {
  let chosen = kind
  const listeners = new Set<(change: { readonly key: string }) => void>()
  return {
    get: ((key: string) => key === 'network.route.kind' ? chosen : key === 'network.route.proxy' ? proxy : key === 'network.nym.enabled' ? true : key === 'network.nym.privacy' ? 'balanced' : everywhere) as ProxySettings['get'],
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    setKind: (next) => { chosen = next; for (const listener of [...listeners]) listener({ key: 'network.route.kind' }) }
  }
}

function service (kind: TunnelKind, everywhere = false, extra: Partial<RouteServiceOptions> = {}): { routes: RouteService, store: RouteStore } {
  const store = new RouteStore(null)
  const routes = createRouteService({
    store, savedProxy: '127.0.0.1:9050', savedKind: kind, savedEverywhere: everywhere, nym: FAKE_NYM, isolationSecret: SECRET, ...extra,
    electron: { isApp: () => false, broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  closers.push(async () => { await routes.hub.dispose() })
  return { routes, store }
}

describe('where the third-party tunnel leaves', () => {
  it('is the integration\'s server while one is active, and never the person\'s SOCKS5 address', () => {
    const { routes } = service('nym')
    routes.followThirdPartyTunnels(tunnels(TOR).source)

    expect(routes.targetOf('integration')).toEqual(INTEGRATION_TUNNEL_TARGET)
    expect(routes.targetOf('socks5')).toEqual({ host: '127.0.0.1', port: 9050 })
    expect(routes.targetOf('nym')).toEqual(NYM_TARGET)
  })

  it('is nowhere once the registry says none is active, so a switch to it is refused, and it waits until the registry has said', () => {
    const waiting = service('nym')
    expect(waiting.routes.targetOf('integration')).toEqual(INTEGRATION_TUNNEL_TARGET)

    const { routes } = service('nym')
    routes.followThirdPartyTunnels(tunnels(undefined).source)
    expect(routes.targetOf('integration')).toBeUndefined()
    expect(routes.routeSwitch.blockedFor(SITE, 'integration'), 'with a word of its own, not the proxy\'s').toBe('no-integration')
    expect(routes.routeSwitch.blockedFor(SITE, 'nym')).toBeUndefined()
  })

  it('is signed in to with the isolation name of the identity and the server\'s secret, and the active integration is the one asked', async () => {
    const fixture: Socks5Fixture = await startSocks5Fixture({ refuseUnmapped: true, requireAuth: true })
    closers.push(async () => { await fixture.close() })
    const asked = tunnels(TOR, async () => ({ port: fixture.port, secret: 'run-secret' }))
    const { routes, store } = service('nym', true)
    routes.followThirdPartyTunnels(asked.source)
    store.setEntry(SITE, 'integration')

    await expect(routes.hub.routeFor(SITE)?.provider.connect('tunnel-lover.example', 443, new AbortController().signal)).rejects.toBeDefined()

    expect(asked.asked).toEqual([TOR.principal])
    expect(fixture.requests.at(-1)).toMatchObject({ destination: 'tunnel-lover.example', userId: isolationCredentials(undefined, SECRET)(THIRD_PARTY_PROFILE_ORIGIN).userId, password: 'run-secret' })
  })

  it('refuses a connection, as a stopped tunnel does, when the integration cannot carry it', async () => {
    const { routes, store } = service('nym', true)
    routes.followThirdPartyTunnels(tunnels(TOR).source)
    store.setEntry(SITE, 'integration')

    await expect(routes.hub.routeFor(SITE)?.provider.connect('tunnel-lover.example', 443, new AbortController().signal)).rejects.toMatchObject({ code: 'unreachable' })
  })
})

describe('the setting that chose the third-party tunnel', () => {
  it('reads as the built-in tunnel while none is active, and as the third-party one once one is', () => {
    const { routes } = service('integration', true)
    const asked = tunnels(undefined)
    routes.followThirdPartyTunnels(asked.source)

    expect(routes.defaultKind()).toBe('nym')
    expect(routes.proxy()).toEqual(NYM_TARGET)
    expect(routes.hub.kindOf('orivon-shared-tunnel')).toBe('nym')

    asked.set(TOR)

    expect(routes.defaultKind()).toBe('integration')
    expect(routes.proxy()).toEqual(INTEGRATION_TUNNEL_TARGET)
    expect(routes.hub.kindOf('orivon-shared-tunnel')).toBe('integration')
  })

  it('stays as saved while the registry has not said which is active: the whole browser waits on it, and does not go through Nym', () => {
    const { routes } = service('integration', true)

    expect(routes.defaultKind()).toBe('integration')
    expect(routes.hub.kindOf('orivon-shared-tunnel')).toBe('integration')
    expect(routes.proxy()).toEqual(INTEGRATION_TUNNEL_TARGET)
  })

  it('is followed from the settings, and the shared identity is told when the choice moves onto it', () => {
    const { routes } = service('nym', true)
    routes.followThirdPartyTunnels(tunnels(TOR).source)
    const settings = settingsWith('nym', true)
    routes.followSettings(settings)
    const heard: Array<[string, boolean, string]> = []
    routes.hub.onChange((origin, routed, cause) => heard.push([origin, routed, cause]))

    settings.setKind('integration')

    expect(routes.defaultKind()).toBe('integration')
    expect(heard).toContainEqual(['orivon-shared-tunnel', true, 'proxy'])
  })
})

describe('the local nodes that follow the tunnel', () => {
  it('sign in to the integration\'s server with their own name and its secret, never a hash made for Nym or the proxy', async () => {
    const { routes } = service('integration', true)
    routes.followThirdPartyTunnels(tunnels(TOR, async () => ({ port: 5555, secret: 'run-secret' })).source)

    const endpoint = await routes.nodeEndpoint('ipfs')

    expect(endpoint).toEqual({ host: '127.0.0.1', port: 5555, userId: isolationCredentials(undefined, SECRET)('local-node:ipfs').userId, password: 'run-secret' })
  })

  it('are refused in words when the integration cannot carry them', async () => {
    const { routes } = service('integration', true)
    routes.followThirdPartyTunnels(tunnels(TOR, async () => { throw new Error('this tunnel integration cannot run now') }).source)

    await expect(routes.nodeEndpoint('ipfs')).rejects.toThrow('this tunnel integration cannot run now')
  })

  it('are told when the integration whose server they were given goes or is replaced', async () => {
    const { routes } = service('integration', true)
    const asked = tunnels(TOR, async () => ({ port: 5555, secret: 'run-secret' }))
    routes.followThirdPartyTunnels(asked.source)
    const moved = vi.fn()
    routes.onNodeRouteMoved(moved)

    await routes.nodeEndpoint('ipfs')
    asked.set(OTHER)

    expect(moved).toHaveBeenCalledTimes(1)
  })
})

describe('the local nodes before the settings are followed', () => {
  const NODE = 'integration:https://node.example#node'
  const nodeHost = (principal: string): boolean => principal === NODE
  const nodesOff = { get: ((key: string) => key === 'network.tunnel.nodes' ? false : key === 'network.route.kind' ? 'nym' : key === 'network.route.proxy' ? '127.0.0.1:9050' : key === 'network.nym.enabled' ? true : key === 'network.nym.privacy' ? 'balanced' : true) as ProxySettings['get'], onChange: () => () => {} } as ProxySettings

  it('leave by the tunnel from the first call when the saved setting asks the nodes to follow it, so a node host that starts with the browser never goes direct first', () => {
    const { routes } = service('nym', true, { savedNodes: true, nodeHost })
    expect(routes.hub.hostKindOf(NODE)).toBe('nym')
  })

  it('leave directly when the saved setting does not ask it, and when none was saved: the default', () => {
    expect(service('nym', true, { savedNodes: false, nodeHost }).routes.hub.hostKindOf(NODE)).toBeUndefined()
    expect(service('nym', true, { nodeHost }).routes.hub.hostKindOf(NODE)).toBeUndefined()
  })

  it('follow what the settings store then says, whatever was saved: the saved one only holds until the settings are followed', () => {
    const { routes } = service('nym', true, { savedNodes: true, nodeHost })
    expect(routes.hub.hostKindOf(NODE)).toBe('nym')
    routes.followSettings(nodesOff)
    expect(routes.hub.hostKindOf(NODE)).toBeUndefined()
  })

  it('leave directly while the whole browser is not on the tunnel, whatever was saved for the nodes: they follow the tunnel the browser is on', () => {
    expect(service('nym', false, { savedNodes: true, nodeHost }).routes.hub.hostKindOf(NODE)).toBeUndefined()
  })
})

describe('the third-party tunnel goes away', () => {
  it('keeps what chose it where it was, sends it through the built-in tunnel, and says so once', () => {
    const { routes, store } = service('nym', true)
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    store.setEntry(SITE, 'integration')
    const told = vi.fn()
    routes.routeSwitch.onFallback(told)

    asked.set(undefined)

    expect(store.stateOf(SITE)).toBe('integration')
    expect(routes.hub.kindOf(SITE)).toBe('nym')
    expect(routes.hub.profileFor(SITE)).toBe('integration')
    expect(routes.routeSwitch.fallback()).toEqual({ name: 'Tor', builtIn: 'nym' })
    expect(told).toHaveBeenCalledExactlyOnceWith({ name: 'Tor', builtIn: 'nym' })

    asked.set(undefined)
    expect(told).toHaveBeenCalledTimes(1)
  })

  it('says nothing when nothing had chosen it', () => {
    const { routes } = service('nym', true)
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    const told = vi.fn()
    routes.routeSwitch.onFallback(told)

    asked.set(undefined)

    expect(told).not.toHaveBeenCalled()
    expect(routes.routeSwitch.fallback()).toBeUndefined()
  })

  it('says nothing when the third-party tunnel was the setting but the whole browser was not on it', () => {
    const { routes } = service('integration', false)
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    const told = vi.fn()
    routes.routeSwitch.onFallback(told)

    asked.set(undefined)

    expect(told).not.toHaveBeenCalled()
    expect(routes.routeSwitch.fallback()).toBeUndefined()
  })

  it('moves a temporary session that picked the integration to the built-in tunnel once it is removed', () => {
    const { routes } = service('nym', true)
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    expect(routes.presentTargetOf('integration')).toEqual(INTEGRATION_TUNNEL_TARGET)

    asked.set(undefined)

    expect(routes.presentTargetOf('integration')).toEqual(NYM_TARGET)
    expect(routes.targetOf('integration')).toBeUndefined()
  })

  it('says it when the whole browser was on it, and forgets it once an integration is active again', () => {
    const { routes } = service('integration', true)
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)

    asked.set(undefined)
    expect(routes.routeSwitch.fallback()).toEqual({ name: 'Tor', builtIn: 'nym' })
    expect(routes.hub.kindOf('orivon-shared-tunnel')).toBe('nym')

    asked.set(OTHER)
    expect(routes.routeSwitch.fallback()).toBeUndefined()
    expect(routes.hub.kindOf('orivon-shared-tunnel')).toBe('integration')
  })

  it('drops the connections of what chose it when another integration takes its place, and is silent about it', () => {
    const { routes, store } = service('nym', true)
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    store.setEntry(SITE, 'integration')
    const heard: string[] = []
    routes.hub.onChange((origin) => heard.push(origin))
    const told = vi.fn()
    routes.routeSwitch.onFallback(told)

    asked.set(OTHER)

    expect(heard).toContain(THIRD_PARTY_PROFILE_ORIGIN)
    expect(told).not.toHaveBeenCalled()
  })

  it('does not hear of a change that left the same integration active', () => {
    const { routes, store } = service('nym', true)
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    store.setEntry(SITE, 'integration')
    const heard = vi.fn()
    routes.hub.onChange(heard)

    asked.set({ ...TOR })

    expect(heard).not.toHaveBeenCalled()
  })
})

describe('which tunnel integration is active, as the pages read it', () => {
  it('is undefined until the registry has said, then the active integration with its name, and undefined again when it goes', () => {
    const { routes } = service('nym')
    expect(routes.activeTunnel()).toBeUndefined()
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    expect(routes.activeTunnel()).toEqual({ ...TOR, key: 'integration' })
    asked.set(undefined)
    expect(routes.activeTunnel()).toBeUndefined()
  })

  it('tells the pages once the routes and the fall back are settled, for another integration and for a new name, and not for nothing', () => {
    const { routes, store } = service('nym')
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    store.setEntry(SITE, 'integration')
    const seen: Array<{ active: string | undefined, fallback: string | undefined }> = []
    const stop = routes.onActiveTunnelChange(() => { seen.push({ active: routes.activeTunnel()?.name, fallback: routes.routeSwitch.fallback()?.name }) })

    asked.set({ ...TOR, name: 'Tor browser tunnel' })
    asked.set({ ...TOR, name: 'Tor browser tunnel' })
    asked.set(undefined)
    asked.set(OTHER)
    stop()
    asked.set(TOR)

    expect(seen).toEqual([
      { active: 'Tor browser tunnel', fallback: undefined },
      { active: undefined, fallback: 'Tor browser tunnel' },
      { active: 'Other', fallback: undefined }
    ])
  })

  it('says a tunnel that was switched off is still installed, and one that was removed is not', () => {
    const switchedOff = service('nym', true)
    switchedOff.store.setEntry(SITE, 'integration')
    const off = tunnels(TOR, undefined, [TOR.principal])
    switchedOff.routes.followThirdPartyTunnels(off.source)
    off.set(undefined)
    expect(switchedOff.routes.routeSwitch.fallback()).toEqual({ name: 'Tor', builtIn: 'nym', stillInstalled: true })

    const removed = service('nym', true)
    removed.store.setEntry(SITE, 'integration')
    const gone = tunnels(TOR, undefined, [])
    removed.routes.followThirdPartyTunnels(gone.source)
    gone.set(undefined)
    expect(removed.routes.routeSwitch.fallback()).toEqual({ name: 'Tor', builtIn: 'nym' })
  })
})
