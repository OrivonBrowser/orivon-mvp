// A network node's host that answers a call goes on with the route its next connection reads. When the route the hosts leave by moves (the nodes setting, the whole browser's tunnel,
// the answer about a proxy of the system's own), the hosts are ended, and the hub refuses what they open until they have left.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRouteService } from '../route-service.js'
import type { ProxySettings } from '../route-service.js'
import type { NymSubsystem } from '../nym-subsystem.js'
import { RouteStore } from '../route-store.js'

const NODE_HOST = 'integration:https://nodes.example#btc'
const NOT_A_NODE = 'integration:https://nodes.example#shop'
const SITE = 'https://nodes.example'

const FAKE_NYM: NymSubsystem = { ensure: async () => ({ port: 1, secret: 's' }), endpoint: () => undefined, state: () => ({ state: 'off' }), onChange: () => () => {}, test: async () => ({ ok: true, ms: 1 }), tunnels: () => ({ connecting: 0, ready: 0 }), processInfo: () => undefined, setEnabled: () => {}, setPrivacy: () => {}, stop: () => {} }
const never = new AbortController().signal
const later = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

afterEach(() => { vi.restoreAllMocks() })

/** A route service whose settings put the whole browser and the nodes on the proxy, and one listener standing for the integration host: each time it is told, it answers when `leave` is called. */
function world () {
  let everywhere = true
  let nodes = true
  const settings = new Set<(change: { readonly key: string }) => void>()
  const proxy = new Set<() => void>()
  const told: Array<(principal: string) => boolean> = []
  const leave: Array<() => void> = []
  const store = new RouteStore(null)
  const read: ProxySettings = {
    get: ((key: string) => key === 'network.route.kind' ? 'socks5' : key === 'network.route.proxy' ? '127.0.0.1:9050' : key === 'network.nym.enabled' ? true : key === 'network.nym.privacy' ? 'balanced' : key === 'network.tunnel.everywhere' ? everywhere : nodes) as ProxySettings['get'],
    onChange: (listener) => { settings.add(listener); return () => { settings.delete(listener) } }
  }
  const routes = createRouteService({
    store, savedProxy: '127.0.0.1:9050', savedKind: 'socks5', savedEverywhere: true, savedNodes: true, nym: FAKE_NYM,
    integrationBroker: () => ({ revokeIntegrations: async () => {} }),
    nodeHost: (principal) => principal === NODE_HOST,
    onSystemProxyChange: (listener) => { proxy.add(listener); return () => { proxy.delete(listener) } },
    electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  routes.followSettings(read)
  const tell = (key: string): void => { for (const listener of [...settings]) listener({ key }) }
  return {
    routes, store, told, leave,
    hostsListen: (): void => { routes.onNodeHostsMoved(async (match) => { told.push(match); await new Promise<void>((resolve) => { leave.push(resolve) }) }) },
    setNodes: (next: boolean) => { nodes = next; tell('network.tunnel.nodes') },
    setEverywhere: (next: boolean) => { everywhere = next; tell('network.tunnel.everywhere') },
    flip: () => { for (const listener of [...proxy]) listener() }
  }
}

describe('the hosts of the network nodes end when the route they leave by moves', () => {
  it('is told when the nodes setting moves, and the hub refuses every connection of a node\'s host, and of no other host, until the hosts have left', async () => {
    const { routes, told, leave, hostsListen, setNodes } = world()
    hostsListen()
    expect(routes.hub.hostKindOf(NODE_HOST), 'a call on the proxy is being answered by the node\'s own host').toBe('socks5')

    setNodes(false)

    expect(told).toHaveLength(1)
    expect([NODE_HOST, NOT_A_NODE, SITE, 'internal:browser'].filter((principal) => told[0]?.(principal) === true)).toEqual([NODE_HOST])
    expect(routes.hub.hostKindOf(NODE_HOST), 'the next connection of the host would leave directly').toBeUndefined()
    await expect(routes.hub.routeFor(NODE_HOST)?.provider.connect('x.test', 443, never), 'but nothing leaves while the host is being ended').rejects.toThrow(/being ended/)
    expect(routes.hub.routeFor(NOT_A_NODE), 'a host that is not a node is not held').not.toBe(routes.hub.routeFor(NODE_HOST))

    leave[0]?.()
    await later()
    expect(routes.hub.routeFor(NODE_HOST), 'once they have left, the route is the one the setting gives').toBeUndefined()
  })

  it('is told when the whole browser goes off the tunnel, and for a move of the answer about a proxy', async () => {
    const { routes, told, leave, hostsListen, setEverywhere, flip } = world()
    hostsListen()

    setEverywhere(false)
    expect(told, 'the whole browser left the tunnel the nodes were on').toHaveLength(1)
    await expect(routes.hub.routeFor(NODE_HOST)?.provider.connect('x.test', 443, never)).rejects.toThrow(/being ended/)
    leave[0]?.()
    await later()
    expect(routes.hub.routeFor(NODE_HOST)).toBeUndefined()

    flip()
    expect(told, 'the answer about the system\'s proxy moved').toHaveLength(2)
    await expect(routes.hub.routeFor(NODE_HOST)?.provider.connect('x.test', 443, never)).rejects.toThrow(/being ended/)
    leave[1]?.()
    await later()
    expect(routes.hub.routeFor(NODE_HOST)).toBeUndefined()
  })

  it('is not told of a move that is no node host\'s: a website\'s own entry', () => {
    const { store, told, hostsListen } = world()
    hostsListen()
    store.setEntry(SITE, 'nym')
    expect(told).toEqual([])
  })

  it('releases the hold when a listener fails, and holds nothing when none listens', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { routes, setNodes } = world()
    setNodes(false)
    expect(routes.hub.routeFor(NODE_HOST), 'no host listens, so there is nothing to wait for').toBeUndefined()
    setNodes(true)

    routes.onNodeHostsMoved(async () => { throw new Error('a host did not leave') })
    setNodes(false)
    await later()
    expect(routes.hub.routeFor(NODE_HOST)).toBeUndefined()
    expect(quiet).toHaveBeenCalled()
  })

  it('stops telling a listener that was removed', () => {
    const { routes, told, setNodes } = world()
    const remove = routes.onNodeHostsMoved(async (match) => { told.push(match) })
    remove()
    setNodes(false)
    expect(told).toEqual([])
  })
})
