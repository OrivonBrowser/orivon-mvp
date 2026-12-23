// A socket an integration holds keeps the route it was opened on. When the route of the site that offers it moves, or the
// shared route does for a site that follows it, the broker is told to end that integration's sockets.

import { describe, expect, it, vi } from 'vitest'
import { createRouteService } from '../route-service.js'
import type { ProxySettings } from '../route-service.js'
import type { NymSubsystem } from '../nym-subsystem.js'
import type { TunnelKind } from '../route-state.js'
import { RouteStore } from '../route-store.js'

const SITE = 'https://node.example'
const OWN = 'https://own.example'
const STRANGER = 'https://stranger.example'
const NODE = 'integration:https://node.example#btc'
const NODE_OWN = 'integration:https://own.example#btc'
const NODE_STRANGER = 'integration:https://stranger.example#btc'

const FAKE_NYM: NymSubsystem = { ensure: async () => ({ port: 1, secret: 's' }), endpoint: () => undefined, state: () => ({ state: 'off' }), onChange: () => () => {}, test: async () => ({ ok: true, ms: 1 }), tunnels: () => ({ connecting: 0, ready: 0 }), processInfo: () => undefined, setEnabled: () => {}, setPrivacy: () => {}, stop: () => {} }

type Matcher = ((principal: string) => boolean) | undefined

function world (everywhere = false) {
  const store = new RouteStore(null)
  const asked: Matcher[] = []
  const revokeIntegrations = vi.fn(async (match?: (principal: string) => boolean, _cause?: 'route-moved') => { asked.push(match) })
  let proxy = '127.0.0.1:9050'
  let kind: TunnelKind = 'socks5'
  let wide = everywhere
  const listeners = new Set<(change: { readonly key: string }) => void>()
  const settings: ProxySettings = {
    get: ((key: string) => key === 'network.route.kind' ? kind : key === 'network.route.proxy' ? proxy : key === 'network.nym.enabled' ? true : key === 'network.nym.privacy' ? 'balanced' : wide) as ProxySettings['get'],
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  const tell = (key: string): void => { for (const listener of [...listeners]) listener({ key }) }
  const routes = createRouteService({
    store, savedProxy: proxy, savedKind: kind, savedEverywhere: everywhere, nym: FAKE_NYM,
    integrationBroker: () => ({ revokeIntegrations }),
    electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  routes.followSettings(settings)
  return {
    store, routes, revokeIntegrations, asked,
    setProxy: (next: string) => { proxy = next; tell('network.route.proxy') },
    setKind: (next: TunnelKind) => { kind = next; tell('network.route.kind') },
    setEverywhere: (next: boolean) => { wide = next; tell('network.tunnel.everywhere') }
  }
}

function accepted (matcher: Matcher): string[] {
  return [NODE, NODE_OWN, NODE_STRANGER, SITE, 'internal:browser'].filter((principal) => matcher?.(principal) === true)
}

describe('the sockets of an integration end when its route moves', () => {
  it('ends those of the site whose own tunnel entry was switched (switch)', () => {
    const { store, revokeIntegrations, asked } = world()

    store.setEntry(SITE, 'socks5')

    expect(revokeIntegrations).toHaveBeenCalledTimes(1)
    expect(accepted(asked[0])).toEqual([NODE])
  })

  it('ends those of a site routed through the proxy when the proxy\'s address changed (proxy)', () => {
    const { store, setProxy, revokeIntegrations, asked } = world()
    store.setEntry(SITE, 'socks5')
    store.setEntry(STRANGER, 'nym')
    revokeIntegrations.mockClear()
    asked.length = 0

    setProxy('127.0.0.1:9150')

    expect(revokeIntegrations).toHaveBeenCalledTimes(1)
    expect(accepted(asked[0])).toEqual([NODE])
  })

  it('ends those of every site that follows the default when the whole browser goes on a tunnel (switch of the shared identity)', () => {
    const { store, setEverywhere, revokeIntegrations, asked } = world()
    store.setEntry(OWN, 'nym')
    revokeIntegrations.mockClear()
    asked.length = 0

    setEverywhere(true)

    expect(revokeIntegrations).toHaveBeenCalledTimes(1)
    expect(accepted(asked[0])).toEqual([NODE, NODE_STRANGER])
    expect(revokeIntegrations.mock.calls[0]?.[1], 'as a move of the route, which a loopback listener outlives').toBe('route-moved')
  })

  it('ends those of every site that follows the default when the default tunnel changes (proxy of the shared identity)', () => {
    const { store, setKind, revokeIntegrations, asked } = world(true)
    store.setEntry(OWN, 'nym')
    revokeIntegrations.mockClear()
    asked.length = 0

    setKind('nym')

    expect(revokeIntegrations).toHaveBeenCalled()
    for (const matcher of asked) expect(accepted(matcher)).toEqual([NODE, NODE_STRANGER])
  })

  it('does not end a site\'s integration that has an entry of its own when the shared route moved', () => {
    const { store, setEverywhere, asked } = world()
    store.setEntry(SITE, 'socks5')
    asked.length = 0

    setEverywhere(true)

    expect(asked.length).toBeGreaterThan(0)
    for (const matcher of asked) expect(accepted(matcher)).not.toContain(NODE)
  })

  it('says nothing when no change happened', () => {
    const { setProxy, revokeIntegrations } = world()
    setProxy('127.0.0.1:9050')
    expect(revokeIntegrations).not.toHaveBeenCalled()
  })

  it('survives a broker that is not there yet or that rejects', async () => {
    const store = new RouteStore(null)
    const routes = createRouteService({ store, savedProxy: '127.0.0.1:9050', savedKind: 'socks5', nym: FAKE_NYM, integrationBroker: () => undefined, electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} } })
    expect(() => { store.setEntry(SITE, 'socks5') }).not.toThrow()
    const failing = createRouteService({ store: new RouteStore(null), savedProxy: '127.0.0.1:9050', savedKind: 'socks5', nym: FAKE_NYM, integrationBroker: () => ({ revokeIntegrations: async () => { throw new Error('boom') } }), electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} } })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    failing.store.setEntry(SITE, 'socks5')
    await new Promise<void>((resolve) => { setTimeout(resolve, 5) })
    expect(quiet).toHaveBeenCalled()
    quiet.mockRestore()
    expect(routes.hub).toBeDefined()
  })
})

// A network node's host leaves by the route the answer to "does a proxy of the system apply?" decides, and each of its sockets keeps the route it was opened on.
describe('the sockets of the network nodes end when the answer about the system\'s proxy moves', () => {
  const NODE_HOST = 'integration:https://nodes.example#btc'
  const NOT_A_NODE = 'integration:https://nodes.example#shop'

  function nodeWorld () {
    const asked: Matcher[] = []
    const heard = new Set<() => void>()
    const revokeIntegrations = vi.fn(async (match?: (principal: string) => boolean, _cause?: 'route-moved') => { asked.push(match) })
    createRouteService({
      store: new RouteStore(null), savedProxy: '127.0.0.1:9050', savedKind: 'socks5', savedEverywhere: true, nym: FAKE_NYM,
      integrationBroker: () => ({ revokeIntegrations }),
      nodeHost: (principal) => principal === NODE_HOST,
      onSystemProxyChange: (listener) => { heard.add(listener); return () => { heard.delete(listener) } },
      electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
    })
    return { asked, revokeIntegrations, flip: () => { for (const listener of [...heard]) listener() } }
  }

  it('ends those of every network node\'s host, and of no other integration', () => {
    const { asked, revokeIntegrations, flip } = nodeWorld()
    expect(revokeIntegrations).not.toHaveBeenCalled()

    flip()

    expect(revokeIntegrations).toHaveBeenCalledTimes(1)
    expect([NODE_HOST, NOT_A_NODE, SITE, 'internal:browser'].filter((principal) => asked[0]?.(principal) === true)).toEqual([NODE_HOST])
    expect(revokeIntegrations.mock.calls[0]?.[1], 'as a move of the route, so a node\'s page keeps the port it serves its reads on').toBe('route-moved')
  })

  it('ends them at each change', () => {
    const { revokeIntegrations, flip } = nodeWorld()
    flip()
    flip()
    expect(revokeIntegrations).toHaveBeenCalledTimes(2)
  })
})
