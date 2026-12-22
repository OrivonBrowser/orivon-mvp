// An integration's host may be on a route its offering site does not have: an instance on a tunnel's route (`routeVia`), and a network node,
// whose route the person's setting for nodes decides (`hostKindOf`).

import { afterEach, describe, expect, it } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { RouteTarget } from '../../../broker/route/table.js'
import { integrationIdentityKey, integrationOf } from '../integration-identity.js'
import { serveRoute } from '../../standards/serve-check.js'
import { createRouteHub } from '../route-hub.js'
import type { RouteHub, RouteHubOptions } from '../route-hub.js'
import { RouteStore } from '../route-store.js'

const SITE = 'https://node.example'
const NODE = 'integration:https://node.example#btc'
const SIBLING = 'integration:https://node.example#ltc'
const NYM_TARGET: RouteTarget = { host: 'nym.invalid', port: 0 }
const PROXY: RouteTarget = { host: '127.0.0.1', port: 9050 }

const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

function setup (extra: Partial<RouteHubOptions> = {}, proxy: RouteTarget | undefined = PROXY) {
  const store = new RouteStore(null)
  const built: Array<{ key: string, target: RouteTarget }> = []
  const hub = createRouteHub({
    store,
    targetOf: (kind) => kind === 'nym' ? NYM_TARGET : proxy,
    defaultKind: () => 'socks5',
    providerFor: (key, target) => {
      built.push({ key, target })
      return { connect: async () => { throw new Error(`fake provider for ${key}`) } } satisfies RouteProvider
    },
    ...extra
  })
  hubs.push(hub)
  return { store, hub, built }
}

const identityOf = (principal: string): string => integrationIdentityKey(integrationOf(principal)!)

describe('an instance on a tunnel\'s route', () => {
  it('goes through that tunnel whatever route its offering site has, and signs in as the integration itself', () => {
    const { hub, store, built } = setup()
    expect(hub.routeFor(NODE)).toBeUndefined()

    expect(hub.routeVia('nym')(NODE)).toBeDefined()
    expect(built.at(-1)).toEqual({ key: identityOf(NODE), target: NYM_TARGET })

    store.setEntry(SITE, 'socks5')
    expect(hub.routeVia('nym')(NODE)).toBeDefined()
    expect(built.at(-1)?.target).toEqual(NYM_TARGET)
    expect(hub.routeVia('socks5')(NODE)).toBeDefined()
    expect(built.at(-1)).toEqual({ key: identityOf(NODE), target: PROXY })
  })

  it('is one route for one integration and another for a sibling declaration, so they never share a circuit', () => {
    const { hub } = setup()
    const via = hub.routeVia('nym')
    expect(via(NODE)).toBe(via(NODE))
    expect(via(SIBLING)).not.toBe(via(NODE))
  })

  it('refuses, never goes direct, when the tunnel has no address, and for anything that is not an integration', async () => {
    const { hub } = setup({}, undefined)
    const route = hub.routeVia('socks5')(NODE)
    expect(route).toBeDefined()
    await expect(route?.provider.connect('x.test', 443, new AbortController().signal)).rejects.toThrow()
    const foreign = hub.routeVia('nym')(SITE)
    expect(foreign).toBeDefined()
    await expect(foreign?.provider.connect('x.test', 443, new AbortController().signal)).rejects.toThrow()
  })

  it('leaves directly only for the tunnel integration that is the tunnel, matched by its exact principal', () => {
    const { hub } = setup({ tunnelPrincipal: (kind) => kind === 'integration' ? NODE : undefined })
    expect(hub.routeVia('integration')(NODE)).toBeUndefined()
    expect(hub.routeVia('integration')(SIBLING)).toBeDefined()
    expect(hub.routeVia('nym')(NODE)).toBeDefined()
  })

  it('refuses on a tunnel that is gone, and goes by no other', async () => {
    const { hub, built } = setup({ targetOf: (kind) => kind === 'integration' ? undefined : PROXY })
    await expect(hub.routeVia('integration')(NODE)?.provider.connect('x.test', 443, new AbortController().signal)).rejects.toMatchObject({ code: 'unreachable' })
    expect(built).toEqual([])
  })
})

describe('a name looked up on a route whose provider has none of its own', () => {
  const ENDPOINTS = ['https://doh.test/dns-query']
  const APP = 'https://app.example'
  const asNode = { nodeHost: (principal: string) => principal === NODE, nodesFollow: () => true }

  it('is resolved over DNS-over-HTTPS through that same route for a network node when the hub is given endpoints: its own host and its instance on a tunnel', () => {
    const { hub } = setup({ lookupEndpoints: ENDPOINTS, everywhere: () => true, ...asNode })
    expect(hub.routeFor(NODE)?.provider.resolve, 'the host of a network node on the tunnel the whole browser is on').toBeDefined()
    expect(hub.routeVia('nym')(NODE)?.provider.resolve, 'its instance on a tunnel').toBeDefined()
    expect(hub.routeVia('socks5')(NODE)?.provider.resolve).toBeDefined()
  })

  it('is refused, as it was, to an app, a website and an integration that is not a network node: nothing is asked for them', () => {
    const { hub, store } = setup({ lookupEndpoints: ENDPOINTS, everywhere: () => true, isApp: (origin) => origin === APP, ...asNode })
    store.setEntry(APP, 'socks5')
    expect(hub.routeFor(APP)?.provider.resolve, 'an app on a tunnel').toBeUndefined()
    expect(hub.routeFor('https://website.example')?.provider.resolve, 'a website on a tunnel').toBeUndefined()
    expect(hub.routeFor(SIBLING)?.provider.resolve, 'the host of an integration that is not a node').toBeUndefined()
    expect(hub.routeVia('socks5')(SIBLING)?.provider.resolve, 'its instance on a tunnel').toBeUndefined()
  })

  it('is refused, as before, when the hub has no endpoints to ask: a route with no resolution of its own resolves nothing', () => {
    const { hub } = setup({ everywhere: () => true, ...asNode })
    expect(hub.routeVia('socks5')(NODE)?.provider.resolve).toBeUndefined()
    expect(hub.routeFor(NODE)?.provider.resolve).toBeUndefined()
  })

  it('leaves a provider that resolves for itself as it built it, and asks the route\'s own provider for the connections of the lookup', async () => {
    const own: RouteProvider = { connect: async () => { throw new Error('own') }, resolve: async () => [{ address: '93.184.216.34', family: 'IPv4' }] }
    const { hub } = setup({ lookupEndpoints: ENDPOINTS, providerFor: () => own, ...asNode })
    expect(await hub.routeVia('socks5')(NODE)?.provider.resolve?.('peer.test', new AbortController().signal)).toEqual([{ address: '93.184.216.34', family: 'IPv4' }])

    const connected: string[] = []
    const { hub: plain } = setup({ lookupEndpoints: ENDPOINTS, providerFor: (key) => ({ connect: async (host, port) => { connected.push(`${key} ${host}:${String(port)}`); throw new Error('fake') } }), ...asNode })
    await expect(plain.routeVia('socks5')(NODE)?.provider.resolve?.('peer.test', new AbortController().signal)).rejects.toBeDefined()
    expect(new Set(connected), 'the lookup dialled by the route, signed in as the integration, the endpoint by its name').toEqual(new Set([`${identityOf(NODE)} doh.test:443`]))
  })
})

describe('the person\'s setting for nodes decides the route of a network node\'s host', () => {
  const asNode = { nodeHost: (principal: string) => principal === NODE }

  it('leaves directly unless the whole browser is on a tunnel and the nodes were asked to follow it, whatever its site\'s own entry says', () => {
    let nodes = false
    let everywhere = false
    const { hub, store } = setup({ ...asNode, nodesFollow: () => nodes, everywhere: () => everywhere })
    store.setEntry(SITE, 'nym')
    expect(hub.hostKindOf(NODE)).toBeUndefined()
    expect(hub.routeFor(NODE)).toBeUndefined()

    everywhere = true
    expect(hub.hostKindOf(NODE)).toBeUndefined()
    expect(hub.routeFor(NODE)).toBeUndefined()

    nodes = true
    expect(hub.hostKindOf(NODE)).toBe('socks5')
    expect(hub.routeFor(NODE)).toBeDefined()

    everywhere = false
    expect(hub.hostKindOf(NODE)).toBeUndefined()
  })

  it('follows the default tunnel while a proxy of the system applies, whatever the nodes setting says: it has no other way out (T20), and leaves directly when none applies', () => {
    let proxied = true
    const { hub } = setup({ ...asNode, nodesFollow: () => false, everywhere: () => true, systemProxyApplies: () => proxied })
    expect(hub.hostKindOf(NODE)).toBe('socks5')
    expect(hub.routeFor(NODE)).toBeDefined()
    proxied = false
    expect(hub.hostKindOf(NODE)).toBeUndefined()
    expect(hub.routeFor(NODE)).toBeUndefined()
  })

  it('does not follow a tunnel the whole browser is not on because a proxy applies, and a host that is not a node is not moved by it', () => {
    const { hub } = setup({ ...asNode, nodesFollow: () => false, everywhere: () => false, systemProxyApplies: () => true })
    expect(hub.hostKindOf(NODE)).toBeUndefined()
    expect(hub.hostKindOf(SIBLING), 'a host that is not a node follows its site, not the proxy').toBeUndefined()
  })

  it('says where the host leaves and what decided it, each time that changes and not at every read', () => {
    const said: string[] = []
    let nodes = false
    let proxied = false
    let everywhere = true
    const { hub } = setup({ ...asNode, nodesFollow: () => nodes, everywhere: () => everywhere, systemProxyApplies: () => proxied, note: (line) => { said.push(line) } })
    hub.hostKindOf(NODE)
    hub.hostKindOf(NODE)
    expect(said).toEqual([`[route] the host of the network node ${NODE} leaves directly (the nodes setting is off and no proxy of the system applies)`])
    proxied = true
    hub.hostKindOf(NODE)
    expect(said.at(-1)).toBe(`[route] the host of the network node ${NODE} leaves by the socks5 tunnel (a proxy of the system)`)
    nodes = true
    hub.hostKindOf(NODE)
    expect(said.at(-1)).toBe(`[route] the host of the network node ${NODE} leaves by the socks5 tunnel (the nodes setting)`)
    everywhere = false
    hub.hostKindOf(NODE)
    expect(said.at(-1)).toBe(`[route] the host of the network node ${NODE} leaves directly (the whole browser is not on a tunnel)`)
    expect(said).toHaveLength(4)
  })

  it('follows the default tunnel the setting names, as the built-in nodes did, and its tunnel integration when that is the default', () => {
    const { hub, built } = setup({ ...asNode, nodesFollow: () => true, everywhere: () => true, defaultKind: () => 'nym' })
    expect(hub.hostKindOf(NODE)).toBe('nym')
    hub.routeFor(NODE)
    expect(built.at(-1)).toEqual({ key: identityOf(NODE), target: NYM_TARGET })
  })

  it('leaves an integration that is no node where its offering origin goes, and never reads the setting for it', () => {
    const { hub, store } = setup({ ...asNode, nodesFollow: () => true, everywhere: () => false })
    expect(hub.hostKindOf(SIBLING)).toBeUndefined()
    store.setEntry(SITE, 'nym')
    expect(hub.hostKindOf(SIBLING)).toBe('nym')
    expect(hub.hostKindOf(NODE)).toBeUndefined()
  })

  it('says nothing for a key that is not an integration', () => {
    const { hub } = setup({ ...asNode, nodesFollow: () => true, everywhere: () => true })
    expect(hub.hostKindOf(SITE)).toBeUndefined()
  })
})

describe('the route a network node\'s host has on the person\'s setting alone, which no proxy of the system moves', () => {
  const asNode = { nodeHost: (principal: string) => principal === NODE }

  it('is the default tunnel only while the whole browser is on it and the nodes were asked to follow it, whatever proxy applies', () => {
    for (const [everywhere, nodes, proxied, kind] of [[true, true, true, 'socks5'], [true, true, false, 'socks5'], [true, false, true, undefined], [true, false, false, undefined], [false, true, true, undefined]] as const) {
      const { hub } = setup({ ...asNode, nodesFollow: () => nodes, everywhere: () => everywhere, systemProxyApplies: () => proxied })
      expect(hub.hostKindBySetting(NODE), `whole browser on a tunnel ${String(everywhere)}, nodes follow ${String(nodes)}, proxy ${String(proxied)}`).toBe(kind)
    }
  })

  it('is what `hostKindOf` says for a host that is not a node, and nothing for a key that is not an integration; and says nothing in the log', () => {
    const said: string[] = []
    const { hub, store } = setup({ ...asNode, nodesFollow: () => true, everywhere: () => true, systemProxyApplies: () => true, note: (line) => { said.push(line) } })
    store.setEntry(SITE, 'nym')
    expect(hub.hostKindBySetting(SIBLING)).toBe('nym')
    expect(hub.hostKindBySetting(SIBLING)).toBe(hub.hostKindOf(SIBLING))
    expect(hub.hostKindBySetting(SITE)).toBeUndefined()
    hub.hostKindBySetting(NODE)
    expect(said).toEqual([])
  })

  it('keeps a tunnelled website\'s call off the own host while the host is on the tunnel only because of a proxy, so a proxy that goes in the middle of the call leaves nothing direct', () => {
    let proxied = true
    const { hub } = setup({ ...asNode, nodesFollow: () => false, everywhere: () => true, systemProxyApplies: () => proxied })
    const deps = { routedApp: () => false, siteTunnel: () => 'socks5' as const, ownTunnel: () => hub.hostKindBySetting(NODE) }
    expect(hub.hostKindOf(NODE), 'the own host is on the tunnel because the proxy applies').toBe('socks5')

    const served = serveRoute(deps, { caller: SITE })
    expect(served, 'the call is made by an instance on the website\'s tunnel, not by the own host').toBe('socks5')

    proxied = false
    expect(served === undefined ? undefined : hub.routeVia(served)(NODE), 'the instance\'s sockets leave by the tunnel whatever the proxy says now').toBeDefined()
    expect(hub.routeFor(NODE), 'the own host, which the call did not use, leaves directly now').toBeUndefined()
  })

  it('lets the own host answer a tunnelled website when the setting itself puts it on that tunnel, whatever the proxy says', () => {
    for (const proxied of [true, false]) {
      const { hub } = setup({ ...asNode, nodesFollow: () => true, everywhere: () => true, systemProxyApplies: () => proxied })
      expect(serveRoute({ routedApp: () => false, siteTunnel: () => 'socks5', ownTunnel: () => hub.hostKindBySetting(NODE) }, { caller: SITE }), `proxy ${String(proxied)}`).toBeUndefined()
    }
  })
})

// A host that answers a call goes on with the route its next connection reads. When a setting or an entry moves that route, the host is ended and nothing it opens leaves meanwhile.
describe('a host while the hosts whose route moved are ended', () => {
  const asNode = { nodeHost: (principal: string) => principal === NODE }
  const never = new AbortController().signal

  it('refuses every connection of the hosts the hold names, and of no other host, until it is released, then leaves by the route the setting now gives', async () => {
    let nodes = true
    const said: string[] = []
    const { hub } = setup({ ...asNode, nodesFollow: () => nodes, everywhere: () => true, defaultKind: () => 'nym', note: (line) => { said.push(line) } })
    expect(hub.routeFor(NODE), 'a call on nym is being answered by the node\'s own host').toBeDefined()

    nodes = false
    expect(hub.routeFor(NODE), 'the hub alone knows of no call: the next connection of the host would leave directly').toBeUndefined()

    const release = hub.holdHosts((principal) => principal === NODE)
    const route = hub.routeFor(NODE)
    expect(route).toBeDefined()
    await expect(route?.provider.connect('x.test', 443, never)).rejects.toThrow(/being ended/)
    await expect(hub.routeFor(SIBLING)?.provider.connect('x.test', 443, never), 'a host the hold does not name is not held: its own route answers').rejects.toThrow(/fake provider/)

    release()
    expect(hub.routeFor(NODE)).toBeUndefined()
    expect(said.join('\n')).toContain('refused every connection')
  })

  it('holds until each of several holds is released, and a hold released twice is released once', () => {
    const { hub } = setup({ ...asNode, nodesFollow: () => false, everywhere: () => true })
    const first = hub.holdHosts((principal) => principal === NODE)
    const second = hub.holdHosts((principal) => principal === NODE)
    first()
    first()
    expect(hub.routeFor(NODE), 'the second hold still stands').toBeDefined()
    second()
    expect(hub.routeFor(NODE)).toBeUndefined()
  })
})
