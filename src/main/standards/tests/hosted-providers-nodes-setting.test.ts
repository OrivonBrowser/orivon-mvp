// A network node's own host that answers a call it was handed no tunnel for goes on with the route its next connection reads. When the nodes setting, or the whole browser going onto a tunnel, then puts
// the node on a tunnel, the host is ended whether or not it holds a call for a tunnel: the call it began has no tunnel, so a read inside it would follow the profile of the node's site, which may be direct.

import { afterEach, describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { endHostsOnMove } from '../../integration-host/host-moves.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { TUNNEL_HOLDS } from '../../integration-host/tunnel-holds.js'
import type { NymSubsystem } from '../../route/nym-subsystem.js'
import { createRouteService } from '../../route/route-service.js'
import type { ProxySettings } from '../../route/route-service.js'
import { RouteStore } from '../../route/route-store.js'
import type { SubsystemContext } from '../../registry.js'
import { ownRouteOnly } from '../hosted-providers.js'
import { createIntegrationProvider } from '../integration-provider.js'

const SITE = 'https://nodes.example'
const HOST = integrationPrincipal(SITE, 'btc') ?? ('' as Principal)
const FAKE_NYM: NymSubsystem = { ensure: async () => ({ port: 1, secret: 's' }), endpoint: () => undefined, state: () => ({ state: 'off' }), onChange: () => () => {}, test: async () => ({ ok: true, ms: 1 }), tunnels: () => ({ connecting: 0, ready: 0 }), processInfo: () => undefined, setEnabled: () => {}, setPrivacy: () => {}, stop: () => {} }
const never = new AbortController().signal
const later = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

afterEach(() => { TUNNEL_HOLDS.clear(HOST) })

/**
 * The whole browser on the proxy (or off it, with `everywhere: false`), a network node whose host answers a call that serves it, the nodes setting (off to start, or on with `nodes: true`), and the integration
 * host ending hosts when the route moves: `leave` lets the host that was put to sleep go.
 */
function world (options: { readonly everywhere?: boolean, readonly nodes?: boolean } = {}) {
  let everywhere = options.everywhere ?? true
  let nodes = options.nodes ?? false
  const listeners = new Set<(change: { readonly key: string }) => void>()
  const read: ProxySettings = {
    get: ((key: string) => key === 'network.route.kind' ? 'socks5' : key === 'network.route.proxy' ? '127.0.0.1:9050' : key === 'network.nym.enabled' ? true : key === 'network.nym.privacy' ? 'balanced' : key === 'network.tunnel.everywhere' ? everywhere : nodes) as ProxySettings['get'],
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  const routes = createRouteService({
    store: new RouteStore(null), savedProxy: '127.0.0.1:9050', savedKind: 'socks5', savedEverywhere: everywhere, savedNodes: nodes, nym: FAKE_NYM,
    integrationBroker: () => ({ revokeIntegrations: async () => {} }),
    nodeHost: (principal) => principal === HOST,
    electron: { isApp: () => false, broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  routes.followSettings(read)
  const slept: string[] = []
  const restarted: string[] = []
  const calls: Array<{ readonly end: (error: Error) => void }> = []
  let leave: () => void = () => {}
  const leaving = new Promise<void>((resolve) => { leave = resolve })
  const channel = { call: async () => await new Promise<unknown>((_resolve, reject) => { calls.push({ end: reject }) }) } as unknown as IntegrationChannel
  endHostsOnMove({
    pool: { reading: () => ({ hosts: [{ principal: HOST, kind: 'page', background: false, source: 'installed', state: 'live' }] }), sleepAtOnce: async (principal) => { slept.push(principal); for (const call of calls.splice(0)) call.end(fail('unavailable', 'the host is gone')); await leaving } },
    holds: TUNNEL_HOLDS, onMoved: routes.onHostsMoved, restart: async (principal) => { restarted.push(principal) }, log: () => {}
  })
  const ctx = { routes, integrations: { entries: () => [{ principal: HOST, type: 'network-node' }] } } as unknown as SubsystemContext
  const provider = createIntegrationProvider({
    principal: HOST, name: 'BTC', where: 'a node of nodes.example', codes: ['NAMES_0_1'],
    channelFor: async () => channel,
    partiesOf: () => ({ caller: HOST }),
    registry: { checkResult: () => ({ ok: true }), lookup: () => null } as never,
    strike: () => {},
    ...ownRouteOnly(ctx, HOST, () => false, () => {})
  })
  const call = async (): Promise<unknown> => await provider.call('NAMES_0_1', 'resolve', ['x'], { depth: 1, deadlineAt: Number.MAX_SAFE_INTEGER, signal: never } as never)
  const tell = (key: string): void => { for (const listener of [...listeners]) listener({ key }) }
  return { routes, slept, restarted, call, leave, setNodes: (next: boolean) => { nodes = next; tell('network.tunnel.nodes') }, setEverywhere: (next: boolean) => { everywhere = next; tell('network.tunnel.everywhere') } }
}

describe('a network node\'s host that answers a call begun while the node left directly', () => {
  it('is ended when the nodes setting puts the node on a tunnel, the call ends unavailable, and nothing the host opens meanwhile leaves directly', async () => {
    const { routes, slept, restarted, call, leave, setNodes } = world()
    expect(routes.hub.hostKindOf(HOST), 'the nodes setting is off: the host leaves directly').toBeUndefined()
    const answering = call().then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
    await later()
    expect(TUNNEL_HOLDS.holding(HOST), 'a call handed no tunnel holds nothing for a tunnel').toBe(false)

    setNodes(true)

    expect(routes.hub.hostKindOf(HOST), 'its next connection reads the tunnel').toBe('socks5')
    await expect(routes.hub.routeFor(HOST)?.provider.connect('x.test', 443, never), 'but nothing leaves until the host has gone').rejects.toThrow(/being ended/)
    expect(slept, 'the host that holds no call for a tunnel is put to sleep all the same').toEqual([HOST])
    expect(await answering, 'the call it was answering ended, so no read inside it goes on by the profile of the node\'s site').toBe('unavailable')
    expect(restarted, 'it starts again only once it has left').toEqual([])
    leave()
    await later()
    expect(restarted).toEqual([HOST])
  })
})

describe('a network node\'s host that answers a call begun while the whole browser was off the tunnel', () => {
  it('is ended when the whole browser goes onto a tunnel with the nodes setting on, the call ends unavailable, and nothing the host opens meanwhile leaves directly', async () => {
    const { routes, slept, restarted, call, leave, setEverywhere } = world({ everywhere: false, nodes: true })
    expect(routes.hub.hostKindOf(HOST), 'the whole browser is off the tunnel: the node leaves directly, the nodes setting on or not').toBeUndefined()
    const answering = call().then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
    await later()
    expect(TUNNEL_HOLDS.holding(HOST), 'a call handed no tunnel holds nothing for a tunnel').toBe(false)

    setEverywhere(true)

    expect(routes.hub.hostKindOf(HOST), 'its next connection reads the tunnel the whole browser is on').toBe('socks5')
    await expect(routes.hub.routeFor(HOST)?.provider.connect('x.test', 443, never), 'but nothing leaves until the host has gone').rejects.toThrow(/being ended/)
    expect(slept, 'the host that holds no call for a tunnel is put to sleep all the same').toEqual([HOST])
    expect(await answering, 'the call it was answering ended, so no read inside it goes on by the profile of the node\'s site').toBe('unavailable')
    expect(restarted, 'it starts again only once it has left').toEqual([])
    leave()
    await later()
    expect(restarted).toEqual([HOST])
  })

  it('keeps the host when the nodes setting is off and no proxy of the system applies: the node leaves directly either way, and what the call began on is still true', async () => {
    const { routes, slept, call, setEverywhere } = world({ everywhere: false, nodes: false })
    void call().catch(() => {})
    await later()

    setEverywhere(true)

    expect(routes.hub.hostKindOf(HOST), 'the nodes setting is off and no proxy applies: the host still leaves directly').toBeUndefined()
    expect(slept).toEqual([])
  })
})
