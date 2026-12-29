// The installed tunnels through the route service: where each leaves, what signs in to it, what the setting reads as while its
// tunnel is gone, the local nodes that follow it, and what happens to what chose one when the integration goes.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { isolationCredentials } from '../../../broker/route/socks5.js'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { tunnelTarget } from '../tunnel-targets.js'
import { keepTunnelKey, principalOfKey, tunnelKeyOf } from '../tunnel-keys.js'
import { THIRD_PARTY_PROFILE_ORIGIN } from '../route-hub.js'
import { createRouteService } from '../route-service.js'
import type { ProxySettings, RouteService, RouteServiceOptions } from '../route-service.js'
import type { TunnelKind } from '../route-state.js'
import { RouteStore } from '../route-store.js'
import type { ActiveTunnel, ThirdPartyTunnels } from '../third-party-tunnels.js'

const SITE = 'https://tunnel-lover.example'
const TOR: ActiveTunnel = { principal: 'integration:https://tor.example#tunnel', name: 'Tor' }
const OTHER: ActiveTunnel = { principal: 'integration:https://other.example#tunnel', name: 'Other' }
const INSTALLED = tunnelTarget('integration')
// The profile records Tor as the tunnel the shared key stands for, as its routes file does; a key recorded for none is `removed-tunnel.test.ts`.
keepTunnelKey(TOR.principal, 'integration')
/** The tunnel the build's packet list carries over under the key `nym`. */
const NYM: ActiveTunnel = { principal: principalOfKey('nym') ?? '', name: 'Nym' }
const SECRET = new Uint8Array(32).fill(7)

const closers: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of closers.splice(0)) await close() })

/** The integrations as the route layer sees them: those that are on can be replaced or removed, and the endpoint each is asked for. The first is the first in the person's order. */
function tunnels (first: ActiveTunnel | undefined, endpoint: (principal: string) => Promise<{ port: number, secret: string }> = async () => { throw new Error('no server') }) {
  let current: ActiveTunnel[] = first === undefined ? [] : [first]
  const listeners = new Set<() => void>()
  const asked: string[] = []
  const source: ThirdPartyTunnels = {
    on: () => current.map((tunnel) => ({ ...tunnel, key: tunnelKeyOf(tunnel.principal) })),
    endpoint: async (principal) => { asked.push(principal); return await endpoint(principal) },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  return { source, asked, set: (...next: Array<ActiveTunnel | undefined>) => { current = next.filter((one): one is ActiveTunnel => one !== undefined); for (const listener of [...listeners]) listener() } }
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
    store, savedProxy: '127.0.0.1:9050', savedKind: kind, savedEverywhere: everywhere, isolationSecret: SECRET, ...extra,
    electron: { isApp: () => false, broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  closers.push(async () => { await routes.hub.dispose() })
  return { routes, store }
}

describe('where the third-party tunnel leaves', () => {
  it('is the integration\'s server while one is active, and never the person\'s SOCKS5 address', () => {
    const { routes } = service('nym')
    const both = tunnels(TOR)
    both.set(TOR, NYM)
    routes.followThirdPartyTunnels(both.source)

    expect(routes.targetOf('integration')).toEqual(INSTALLED)
    expect(routes.targetOf('socks5')).toEqual({ host: '127.0.0.1', port: 9050 })
    expect(routes.targetOf('nym')).toEqual(tunnelTarget('nym'))
  })

  it('is nowhere once the registry says its tunnel is not on, so a switch to it is refused, and it waits until the registry has said', () => {
    const waiting = service('nym')
    expect(waiting.routes.targetOf('integration')).toEqual(INSTALLED)

    const { routes } = service('nym')
    routes.followThirdPartyTunnels(tunnels(undefined).source)
    expect(routes.targetOf('integration')).toBeUndefined()
    expect(routes.routeSwitch.blockedFor(SITE, 'integration'), 'with a word of its own, not the proxy\'s').toBe('no-integration')

    const carried = tunnels(undefined)
    carried.set(NYM)
    const other = service('nym').routes
    other.followThirdPartyTunnels(carried.source)
    expect(other.routeSwitch.blockedFor(SITE, 'nym')).toBeUndefined()
  })

  it('never hands the shared key to another tunnel, the one the build carries over among them, though it is the first one on', () => {
    const { routes } = service('socks5')
    const both = tunnels(undefined)
    both.set(NYM, OTHER)
    routes.followThirdPartyTunnels(both.source)
    expect(routes.targetOf('integration'), 'the removed tunnel is replaced by neither').toBeUndefined()

    both.set(NYM, OTHER, TOR)
    expect(routes.activeTunnel()?.principal).toBe(TOR.principal)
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

describe('whoever holds connections of its own through a tunnel', () => {
  it('hears that the tunnel of an integration came or went, and that the person\'s own address was switched off or on', () => {
    const { routes } = service('nym')
    let off = false
    const both = tunnels(TOR)
    routes.followThirdPartyTunnels({ ...both.source, ownOff: () => off })
    const gone: string[] = []
    routes.onTunnelGone((kind) => { gone.push(kind) })

    both.set()
    expect(gone).toEqual(['integration'])
    both.set(TOR)
    expect(gone).toEqual(['integration', 'integration'])
    off = true
    both.set(TOR)
    off = false
    both.set(TOR)
    expect(gone.slice(2)).toEqual(['socks5', 'socks5'])
  })
})

describe('the setting that chose the installed tunnel', () => {
  it('stays as saved while that tunnel is not on, refusing, and goes through it once it is', () => {
    const { routes } = service('integration', true)
    const asked = tunnels(undefined)
    routes.followThirdPartyTunnels(asked.source)

    expect(routes.defaultKind()).toBe('integration')
    expect(routes.proxy()).toBeUndefined()
    expect(routes.hub.kindOf('orivon-shared-tunnel')).toBe('integration')

    asked.set(TOR)

    expect(routes.proxy()).toEqual(INSTALLED)
    expect(routes.hub.kindOf('orivon-shared-tunnel')).toBe('integration')
  })

  it('stays as saved while the registry has not said which are on: the whole browser waits on it', () => {
    const { routes } = service('integration', true)

    expect(routes.defaultKind()).toBe('integration')
    expect(routes.hub.kindOf('orivon-shared-tunnel')).toBe('integration')
    expect(routes.proxy()).toEqual(INSTALLED)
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

describe('tunnels that are on at once', () => {
  it('each reach their own integration under their own key, and no other', async () => {
    const asked = tunnels(TOR, async () => ({ port: 5555, secret: 'run-secret' }))
    const { routes, store } = service('nym', true)
    routes.followThirdPartyTunnels(asked.source)
    asked.set(TOR, OTHER)
    store.setEntry(SITE, tunnelKeyOf(OTHER.principal))

    await expect(routes.hub.routeFor(SITE)?.provider.connect('tunnel-lover.example', 443, new AbortController().signal)).rejects.toBeDefined()
    expect(asked.asked).toEqual([OTHER.principal])
    expect(routes.tunnelSupplier(tunnelKeyOf(TOR.principal))).toBe(TOR.principal)
    expect(routes.targetOf(tunnelKeyOf(TOR.principal))).not.toEqual(routes.targetOf(tunnelKeyOf(OTHER.principal)))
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

describe('a tunnel that goes away', () => {
  it('stops what chose it, names itself, and no other tunnel takes its place', async () => {
    const asked = tunnels(TOR, async () => ({ port: 5555, secret: 'run-secret' }))
    const { routes, store } = service('nym', true)
    routes.followThirdPartyTunnels(asked.source)
    store.setEntry(SITE, 'integration')

    asked.set(undefined)

    expect(store.stateOf(SITE)).toBe('integration')
    expect(routes.hub.kindOf(SITE)).toBe('integration')
    expect(routes.hub.profileFor(SITE)).toBe('integration')
    expect(routes.targetOf('integration')).toBeUndefined()
    expect(routes.unavailableTunnel('integration')).toBe('Tor')

    asked.set(OTHER)
    expect(routes.targetOf('integration')).toBeUndefined()
    await expect(routes.hub.routeFor(SITE)?.provider.connect('tunnel-lover.example', 443, new AbortController().signal)).rejects.toMatchObject({ code: 'unreachable' })
    expect(asked.asked).toEqual([])

    asked.set(TOR)
    expect(routes.targetOf('integration')).toEqual(INSTALLED)
    expect(routes.unavailableTunnel('integration')).toBeUndefined()
  })

  it('drops the connections of what chose it when it goes', () => {
    const { routes, store } = service('nym', true)
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    store.setEntry(SITE, 'integration')
    const heard: string[] = []
    routes.hub.onChange((origin) => heard.push(origin))

    asked.set(OTHER)

    expect(heard).toContain(THIRD_PARTY_PROFILE_ORIGIN)
  })

  it('does not hear of a change that left the same integrations on', () => {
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

describe('the tunnel under the shared installed key, as the pages read it', () => {
  it('is undefined until the registry has said, then the chosen integration with its name, and undefined again when it goes', () => {
    const { routes } = service('nym')
    expect(routes.activeTunnel()).toBeUndefined()
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    expect(routes.activeTunnel()).toEqual(TOR)
    asked.set(undefined)
    expect(routes.activeTunnel()).toBeUndefined()
  })

  it('tells the pages for a new name and when it goes or returns, and not for nothing or for another integration', () => {
    const { routes } = service('nym')
    const asked = tunnels(TOR)
    routes.followThirdPartyTunnels(asked.source)
    const seen: Array<string | undefined> = []
    const stop = routes.onActiveTunnelChange(() => { seen.push(routes.activeTunnel()?.name) })

    asked.set({ ...TOR, name: 'Tor browser tunnel' })
    asked.set({ ...TOR, name: 'Tor browser tunnel' })
    asked.set(undefined)
    asked.set(OTHER)
    stop()
    asked.set(TOR)

    expect(seen).toEqual(['Tor browser tunnel', undefined])
  })
})
