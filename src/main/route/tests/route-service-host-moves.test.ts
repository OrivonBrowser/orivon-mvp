// A host that answers a call goes on with the route its next connection reads. When the route the hosts leave by moves (an entry, the nodes setting, the whole browser's tunnel,
// the answer about a proxy of the system's own), the hosts that hold a call for a tunnel are ended, and the hub refuses what those hosts open until they have left.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRouteService } from '../route-service.js'
import type { ProxySettings } from '../route-service.js'
import type { NymSubsystem } from '../nym-subsystem.js'
import { RouteStore } from '../route-store.js'
import { onSystemProxyAppliesChanged, setSystemProxyProbe, systemProxyAppliesNow, systemProxyChanged } from '../system-proxy.js'

const NODE_HOST = 'integration:https://nodes.example#btc'
const NOT_A_NODE = 'integration:https://nodes.example#shop'
const SITE = 'https://nodes.example'

const FAKE_NYM: NymSubsystem = { ensure: async () => ({ port: 1, secret: 's' }), endpoint: () => undefined, state: () => ({ state: 'off' }), onChange: () => () => {}, test: async () => ({ ok: true, ms: 1 }), tunnels: () => ({ connecting: 0, ready: 0 }), processInfo: () => undefined, setEnabled: () => {}, setPrivacy: () => {}, stop: () => {} }
const never = new AbortController().signal
const later = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

afterEach(() => { vi.restoreAllMocks(); setSystemProxyProbe(undefined) })

/**
 * A route service whose settings put the whole browser and the nodes on the proxy (`nodes: false`: the nodes setting off, so only a proxy of the system puts them on it), and one listener standing for the
 * integration host: each time it is told, it answers when `leave` is called.
 */
function world (options: { readonly nodes?: boolean, readonly proxied?: boolean } = {}) {
  let everywhere = true
  let nodes = options.nodes ?? true
  let kind: 'socks5' | 'nym' | 'integration' = 'socks5'
  let address = '127.0.0.1:9050'
  const settings = new Set<(change: { readonly key: string }) => void>()
  const proxy = new Set<() => void>()
  const told: Array<(principal: string) => boolean> = []
  const toldEnds: string[] = []
  const leave: Array<() => void> = []
  const store = new RouteStore(null)
  const read: ProxySettings = {
    get: ((key: string) => key === 'network.route.kind' ? kind : key === 'network.route.proxy' ? address : key === 'network.nym.enabled' ? true : key === 'network.nym.privacy' ? 'balanced' : key === 'network.tunnel.everywhere' ? everywhere : nodes) as ProxySettings['get'],
    onChange: (listener) => { settings.add(listener); return () => { settings.delete(listener) } }
  }
  const routes = createRouteService({
    store, savedProxy: '127.0.0.1:9050', savedKind: 'socks5', savedEverywhere: true, savedNodes: options.nodes ?? true, nym: FAKE_NYM,
    integrationBroker: () => ({ revokeIntegrations: async () => {} }),
    nodeHost: (principal) => principal === NODE_HOST,
    onSystemProxyChange: (listener) => { proxy.add(listener); return () => { proxy.delete(listener) } },
    ...(options.proxied === undefined ? {} : { systemProxyApplies: () => options.proxied === true }),
    electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  routes.followSettings(read)
  const tell = (key: string): void => { for (const listener of [...settings]) listener({ key }) }
  return {
    routes, store, told, toldEnds, leave,
    hostsListen: (): void => { routes.onHostsMoved(async (match, ends) => { told.push(match); toldEnds.push(ends); await new Promise<void>((resolve) => { leave.push(resolve) }) }) },
    setNodes: (next: boolean) => { nodes = next; tell('network.tunnel.nodes') },
    setEverywhere: (next: boolean) => { everywhere = next; tell('network.tunnel.everywhere') },
    setKind: (next: typeof kind) => { kind = next; tell('network.route.kind') },
    setAddress: (next: string) => { address = next; tell('network.route.proxy') },
    flip: () => { for (const listener of [...proxy]) listener() }
  }
}

describe('the hosts end when the route they leave by moves', () => {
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

  it('ends every running node host when the nodes setting moves while the whole browser is on a tunnel, whether the host holds a call handed for a tunnel or not: a call it began on the old route keeps what it was handed', async () => {
    const { routes, told, toldEnds, leave, hostsListen, setNodes } = world({ nodes: false })
    hostsListen()
    expect(routes.hub.hostKindOf(NODE_HOST), 'the nodes setting is off and no proxy applies: the host leaves directly').toBeUndefined()

    setNodes(true)

    expect(told).toHaveLength(1)
    expect(toldEnds, 'every running host, not only one that holds a call for a tunnel').toEqual(['running'])
    expect([NODE_HOST, NOT_A_NODE, SITE, 'internal:browser'].filter((principal) => told[0]?.(principal) === true)).toEqual([NODE_HOST])
    expect(routes.hub.hostKindOf(NODE_HOST), 'what it opens next leaves by the tunnel').toBe('socks5')
    await expect(routes.hub.routeFor(NODE_HOST)?.provider.connect('x.test', 443, never), 'but nothing leaves while the host is being ended').rejects.toThrow(/being ended/)
    leave[0]?.()
    await later()
  })

  it('ends every running node host when the nodes setting is turned off as well', async () => {
    const { told, toldEnds, hostsListen, setNodes } = world()
    hostsListen()

    setNodes(false)

    expect(told).toHaveLength(1)
    expect(toldEnds).toEqual(['running'])
  })

  it('ends no host for a move of the nodes setting while the whole browser is off the tunnel: the node leaves directly either way, and what a call began on is still true', async () => {
    const { told, leave, hostsListen, setNodes, setEverywhere } = world({ nodes: false })
    hostsListen()
    setEverywhere(false)
    leave[0]?.()
    await later()
    const toldBefore = told.length

    setNodes(true)
    setNodes(false)

    expect(told.length).toBe(toldBefore)
  })

  it('ends every running node host, and only the node hosts, when the whole browser goes onto the tunnel the nodes follow: a call such a host began while it left directly carries no tunnel', async () => {
    const { told, toldEnds, leave, hostsListen, setEverywhere } = world()
    hostsListen()
    setEverywhere(false)
    for (const done of leave.splice(0)) done()
    await later()
    told.length = 0
    toldEnds.length = 0

    setEverywhere(true)

    const ended = (principal: string): string[] => told.flatMap((match, index) => match(principal) ? [toldEnds[index] ?? ''] : [])
    expect(ended(NODE_HOST), 'every running node host, whether it holds a call for a tunnel or not, and once').toEqual(['running'])
    expect(ended(NOT_A_NODE), 'a host that is not a node is ended only if it holds a call for a tunnel').toEqual(['holding'])
    expect([SITE, 'internal:browser'].flatMap(ended)).toEqual([])
  })

  it('ends every running node host for the same move when a proxy of the system puts the nodes on the tunnel, and none when nothing does', async () => {
    const proxied = world({ nodes: false, proxied: true })
    proxied.hostsListen()
    proxied.setEverywhere(false)
    for (const done of proxied.leave.splice(0)) done()
    await later()
    proxied.toldEnds.length = 0
    proxied.setEverywhere(true)
    expect(proxied.toldEnds.filter((ends) => ends === 'running'), 'the proxy decides the nodes\' route now').toHaveLength(1)

    const alone = world({ nodes: false, proxied: false })
    alone.hostsListen()
    alone.setEverywhere(false)
    for (const done of alone.leave.splice(0)) done()
    await later()
    alone.toldEnds.length = 0
    alone.setEverywhere(true)
    expect(alone.toldEnds, 'the nodes setting is off and no proxy applies: the node leaves directly either way').not.toContain('running')
  })

  it('ends every running node host, and only the node hosts, when the whole browser goes from one tunnel to another while the nodes follow it: a call such a host began carries the tunnel it was handed, which the person has left', async () => {
    const { toldEnds, told, hostsListen, setKind } = world()
    hostsListen()
    toldEnds.length = 0
    told.length = 0

    setKind('nym')

    const ended = (principal: string): string[] => told.flatMap((match, index) => match(principal) ? [toldEnds[index] ?? ''] : [])
    expect(ended(NODE_HOST), 'every running node host, whether it holds a call for a tunnel or not, and once').toEqual(['running'])
    expect(ended(NOT_A_NODE), 'a host that is not a node is ended only if it holds a call for a tunnel').toEqual(['holding'])
    expect([SITE, 'internal:browser'].flatMap(ended)).toEqual([])
  })

  it('ends no running node host for a move that leaves the tunnel the nodes are on where it is: another address of the same tunnel is read for each connection, and a whole browser off the tunnel moves no node', async () => {
    const { toldEnds, hostsListen, setAddress, setKind, setEverywhere, leave } = world()
    hostsListen()
    toldEnds.length = 0
    setAddress('127.0.0.1:9150')
    expect(toldEnds, 'an address moves no call\'s tunnel').not.toContain('running')

    setEverywhere(false)
    for (const done of leave.splice(0)) done()
    await later()
    toldEnds.length = 0
    setKind('nym')
    expect(toldEnds, 'the whole browser is off the tunnel: the nodes leave directly and carry none').not.toContain('running')
  })

  it('ends no running node host for a move of the tunnel the whole browser is on when no setting puts the nodes on it: a proxy of the system may carry them, but the call they began carries no tunnel either way', async () => {
    const { toldEnds, hostsListen, setKind } = world({ nodes: false, proxied: true })
    hostsListen()
    toldEnds.length = 0

    setKind('nym')

    expect(toldEnds, 'the move was seen, and ended only the hosts that hold a call').not.toContain('running')
  })

  it('ends every running node host when a tunnel integration becomes active under a choice of the third-party tunnel the nodes follow: the call they began carries the built-in tunnel that stood for it', async () => {
    const { routes, toldEnds, told, hostsListen, setKind } = world()
    let active: { principal: string, name: string } | undefined
    const listeners = new Set<() => void>()
    routes.followThirdPartyTunnels({ on: () => active === undefined ? [] : [{ ...active, key: 'integration' }], endpoint: async () => { throw new Error('no server') }, onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } })
    setKind('integration')
    hostsListen()
    toldEnds.length = 0
    told.length = 0

    active = { principal: 'integration:https://tor.example#tunnel', name: 'Tor' }
    for (const listener of [...listeners]) listener()

    const ended = (principal: string): string[] => told.flatMap((match, index) => match(principal) ? [toldEnds[index] ?? ''] : [])
    expect(ended(NODE_HOST), 'the browser now goes through the tunnel integration; the call began on Nym').toEqual(['running'])

    toldEnds.length = 0
    told.length = 0
    active = { principal: 'integration:https://other.example#tunnel', name: 'Other' }
    for (const listener of [...listeners]) listener()
    expect(ended(NODE_HOST), 'another integration of the same tunnel is read for each connection').not.toContain('running')
  })

  it('is told when the whole browser goes off the tunnel', async () => {
    const { routes, told, leave, hostsListen, setEverywhere } = world()
    hostsListen()

    setEverywhere(false)
    expect(told, 'the whole browser left the tunnel the nodes were on').toHaveLength(1)
    await expect(routes.hub.routeFor(NODE_HOST)?.provider.connect('x.test', 443, never)).rejects.toThrow(/being ended/)
    leave[0]?.()
    await later()
    expect(routes.hub.routeFor(NODE_HOST)).toBeUndefined()
  })

  it('is told for a move of the answer about a proxy when that answer decides the nodes\' route: the whole browser is on the tunnel and the nodes setting is off', async () => {
    const { routes, told, leave, hostsListen, flip } = world({ nodes: false })
    hostsListen()

    flip()
    expect(told, 'the answer about the system\'s proxy moved').toHaveLength(1)
    expect([NODE_HOST, NOT_A_NODE, SITE].filter((principal) => told[0]?.(principal) === true)).toEqual([NODE_HOST])
    await expect(routes.hub.routeFor(NODE_HOST)?.provider.connect('x.test', 443, never)).rejects.toThrow(/being ended/)
    leave[0]?.()
    await later()
    expect(routes.hub.routeFor(NODE_HOST)).toBeUndefined()
  })

  it('is not told for a move of the answer about a proxy that moves no node: the setting keeps them on the tunnel, or the whole browser is off it and they leave directly either way', async () => {
    const kept = world()
    kept.hostsListen()
    kept.flip()
    expect(kept.told, 'the nodes setting puts them on the tunnel whatever the proxy says').toEqual([])
    expect(kept.routes.hub.hostKindOf(NODE_HOST), 'and they stay where they were').toBe('socks5')

    const off = world({ nodes: false, proxied: true })
    off.hostsListen()
    off.setEverywhere(false)
    const toldBefore = off.told.length
    off.flip()
    expect(off.told.length, 'the whole browser is off the tunnel: no proxy puts a node on it').toBe(toldBefore)
    expect(off.routes.hub.hostKindOf(NODE_HOST), 'a proxy of the system applies, and the node still leaves directly').toBeUndefined()
  })

  it('is told of a website\'s own entry for the hosts of the integrations it offers, and not for a network node\'s, whose route is the setting\'s', () => {
    const { store, told, hostsListen } = world()
    hostsListen()
    store.setEntry(SITE, 'nym')
    expect(told).toHaveLength(1)
    expect([NODE_HOST, NOT_A_NODE, SITE, 'internal:browser'].filter((principal) => told[0]?.(principal) === true)).toEqual([NOT_A_NODE])
  })

  it('releases the hold when a listener fails, and holds nothing when none listens', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { routes, setNodes } = world()
    setNodes(false)
    expect(routes.hub.routeFor(NODE_HOST), 'no host listens, so there is nothing to wait for').toBeUndefined()
    setNodes(true)

    routes.onHostsMoved(async () => { throw new Error('a host did not leave') })
    setNodes(false)
    await later()
    expect(routes.hub.routeFor(NODE_HOST)).toBeUndefined()
    expect(quiet).toHaveBeenCalled()
  })

  it('stops telling a listener that was removed', () => {
    const { routes, told, setNodes } = world()
    const remove = routes.onHostsMoved(async (match) => { told.push(match) })
    remove()
    setNodes(false)
    expect(told).toEqual([])
  })
})

// The proxy mirror calls `systemProxyChanged` when the computer's settings change: a node host on steady sockets, which opens nothing new and so reads nothing, is moved by that alone.
describe('a proxy set on the computer while a network node\'s host holds sockets', () => {
  it('ends them within the one change the proxy mirror saw: the answer is asked again and the hosts and their sockets end, with no read of the answer in between', async () => {
    const ended: Array<(principal: string) => boolean> = []
    const routes = createRouteService({
      store: new RouteStore(null), savedProxy: '127.0.0.1:9050', savedKind: 'socks5', savedEverywhere: true, savedNodes: false, nym: FAKE_NYM,
      integrationBroker: () => ({ revokeIntegrations: async (match) => { if (match !== undefined) ended.push(match) } }),
      nodeHost: (principal) => principal === NODE_HOST,
      systemProxyApplies: () => systemProxyAppliesNow(),
      onSystemProxyChange: onSystemProxyAppliesChanged,
      electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
    })
    const hosts: Array<(principal: string) => boolean> = []
    routes.onHostsMoved(async (match) => { hosts.push(match) })
    let answer = 'DIRECT'
    setSystemProxyProbe(async () => answer)
    systemProxyAppliesNow()
    await later()
    expect(routes.hub.hostKindOf(NODE_HOST), 'the nodes setting is off and no proxy applies: the host leaves directly').toBeUndefined()
    ended.length = 0
    hosts.length = 0

    answer = 'PROXY corp.example:3128'
    systemProxyChanged()
    await later()

    expect(ended.map((match) => match(NODE_HOST)), 'its sockets ended').toEqual([true])
    expect(hosts.map((match) => match(NODE_HOST)), 'its host ended').toEqual([true])
    expect(routes.hub.hostKindOf(NODE_HOST), 'and what it opens now leaves by the tunnel the proxy needs').toBe('socks5')
  })
})
