// The route the broker hands an app's names to: it carries every name but one on the integration path, and but one under a found domain the route is not the carrier of.

import { Socket } from 'node:net'
import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { APP, baseDeps, manifestWith, okUdpSocket } from '../../../broker/tests/index.test-helpers.js'
import { NameRouter } from '../../../protocols/name-router.js'
import { withoutIntegrationNames, withoutNames } from '../integration-names.js'
import { createFoundNameJudge } from '../found-domain-fence.js'
import { foundFor } from '../../../protocols/found-domains.js'
import type { FoundDomain } from '../../../protocols/found-domains.js'
import type { TunnelKind } from '../route-state.js'

const router = new NameRouter()
router.setGroups([{ key: '.foo', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
const pathOf = (host: string) => router.pathOf(host)
const signal = new AbortController().signal

function provider (calls: string[], extra: Partial<RouteProvider> = {}): RouteProvider {
  return { connect: async (host, port) => { calls.push(`connect ${host}:${String(port)}`); return new Socket() }, ...extra }
}

describe('a route that carries names', () => {
  it('connects an ordinary name and an address, and refuses a name on the path in the words of a name that does not resolve, before the route is asked', async () => {
    const calls: string[] = []
    const route = withoutIntegrationNames(() => ({ provider: provider(calls) }), pathOf)('app')?.provider
    await route?.connect('shop.example', 443, signal)
    await route?.connect('93.184.216.34', 443, signal)
    await expect(route?.connect('shop.foo', 443, signal)).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve shop.foo', platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
    await expect(route?.connect('SHOP.FOO.', 443, signal)).rejects.toMatchObject({ code: 'unreachable' })
    expect(calls).toEqual(['connect shop.example:443', 'connect 93.184.216.34:443'])
  })

  it('resolves an ordinary name through the route\'s own resolver and refuses a name on the path without asking it', async () => {
    const calls: string[] = []
    const route = withoutIntegrationNames(() => ({ provider: provider(calls, { resolve: async (host) => { calls.push(`resolve ${host}`); return [] } }) }), pathOf)('app')?.provider
    await route?.resolve?.('shop.example', signal)
    await expect(route?.resolve?.('shop.foo', signal)).rejects.toMatchObject({ code: 'unreachable' })
    expect(calls).toEqual(['resolve shop.example'])
  })

  it('sends a datagram that names an ordinary host and refuses one that names a host on the path, without sending it', async () => {
    const sent: string[] = []
    const base = provider([], { udp: async () => ({ send: async (datagram) => { sent.push(datagram.host) }, onDatagram: () => {}, onClose: () => {}, close: async () => {} }) })
    const channel = await withoutIntegrationNames(() => ({ provider: base }), pathOf)('app')?.provider.udp?.(signal)
    await channel?.send({ host: 'shop.example', port: 53, data: new Uint8Array(1) })
    await expect(channel?.send({ host: 'shop.foo', port: 53, data: new Uint8Array(1) })).rejects.toMatchObject({ code: 'unreachable' })
    expect(sent).toEqual(['shop.example'])
  })

  it('has what the route has and no more: no resolver or datagram channel is made up, and the dial budget is kept', () => {
    const route = withoutIntegrationNames(() => ({ provider: provider([], { dialBudgetMs: 90_000 }) }), pathOf)('app')?.provider
    expect(route?.dialBudgetMs).toBe(90_000)
    expect(route?.resolve).toBeUndefined()
    expect(route?.udp).toBeUndefined()
  })

  it('is one route for as long as the route under it stands, so what was opened through it is told from what was not, and another when that one moves', () => {
    let current: RouteProvider | undefined = provider([])
    const first = current
    const routeFor = withoutNames(withoutIntegrationNames(() => current === undefined ? undefined : { provider: current }, pathOf), () => false)
    const opened = routeFor('app')
    expect(routeFor('app')).toBe(opened)
    expect(routeFor('other'), 'each caller is judged by its own names').not.toBe(opened)
    current = undefined
    expect(routeFor('app')).toBeUndefined()
    current = first
    expect(routeFor('app')).toBe(opened)
    current = provider([])
    expect(routeFor('app')?.provider).not.toBe(opened?.provider)
  })

  it('carries every datagram of an app\'s socket by one channel, and leaves its connections open while the route stands', async () => {
    let channels = 0
    const base = provider([], { udp: async () => { channels += 1; return { send: async () => {}, onDatagram: () => {}, onClose: () => {}, close: async () => {} } } })
    const broker = createBroker(baseDeps({ bind: async () => okUdpSocket({ localAddress: '127.0.0.1' }), routeFor: withoutNames(withoutIntegrationNames(() => ({ provider: base }), pathOf), () => false) }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['peer.example:443'] }, udp: { bind: { local: ['40000-40010'] }, send: ['peer.example:53'] } } }))
    for (const [kind, patterns] of [['tcp.connect', ['peer.example:443']], ['udp.bind.local', ['40000-40010']], ['udp.send', ['peer.example:53']]] as const) await broker.grant(APP, kind, patterns)
    const socket = await broker.net.connect(APP, { host: 'peer.example', port: 443 })
    const datagrams = await broker.net.udpBind(APP, { port: 40005 })
    for (let sent = 0; sent < 3; sent += 1) expect(await datagrams.send({ data: new Uint8Array(1), address: 'peer.example', port: 53, family: 'IPv4' })).toEqual({ sent: true })
    expect(channels).toBe(1)
    await broker.dropRerouted()
    expect(broker.app.socketUsageSync(APP).open).toBe(2)
    await Promise.all([socket.close(), datagrams.close()])
  })

  it('is no route where the app has none, and reads the route anew on every call', () => {
    let current: RouteProvider | undefined
    const routeFor = withoutIntegrationNames(() => current === undefined ? undefined : { provider: current }, pathOf)
    expect(routeFor('app')).toBeUndefined()
    current = provider([])
    expect(routeFor('app')).toBeDefined()
    current = undefined
    expect(routeFor('app')).toBeUndefined()
  })

  it('is one object for a key as long as its route is the same one, and another for another key or another route', async () => {
    const calls: string[] = []
    let route = { provider: provider(calls) }
    const routeFor = withoutNames(() => route, (key, host) => key === 'other' && host === 'shop.example')
    const first = routeFor('app')
    expect(routeFor('app')).toBe(first)
    expect(routeFor('other')).not.toBe(first)
    await expect(routeFor('other')?.provider.connect('shop.example', 443, signal)).rejects.toMatchObject({ code: 'unreachable' })
    await first?.provider.connect('shop.example', 443, signal)
    route = { provider: provider(calls) }
    expect(routeFor('app')).not.toBe(first)
    expect(calls).toEqual(['connect shop.example:443'])
  })
})

describe('a route that is not the carrier of a found domain', () => {
  const record: FoundDomain[] = [{ domain: '.tunnelled', carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state: 'on' }, { domain: '.hidden', carrier: { kind: 'integration', principal: 'integration:https://tunnel.example/' }, foundAt: 1, state: 'on' }]
  const kinds = new Map<string, TunnelKind>()
  const judge = createFoundNameJudge({ found: () => ({ list: () => record, foundFor: (host) => foundFor(record, host) }), kindOf: (key) => kinds.get(key), principal: () => 'integration:https://tunnel.example/', log: () => {} })
  const routeFor = (calls: string[]) => withoutNames(() => ({ provider: provider(calls, { resolve: async (host) => { calls.push(`resolve ${host}`); return [] } }) }), (key, host) => judge.refuses(key, host))

  it('carries a name under the domain found for its own tunnel, by name, and refuses a name under the domain found for the other, in the words of a name that does not resolve and before the route is asked', async () => {
    kinds.set('app', 'socks5')
    const calls: string[] = []
    const route = routeFor(calls)('app')?.provider
    await route?.connect('shop.tunnelled', 443, signal)
    await expect(route?.connect('shop.hidden', 443, signal)).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve shop.hidden' })
    await expect(route?.resolve?.('shop.hidden', signal)).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve shop.hidden' })
    kinds.set('app', 'integration')
    await route?.connect('shop.hidden', 443, signal)
    await expect(route?.connect('shop.tunnelled', 443, signal)).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve shop.tunnelled' })
    expect(calls).toEqual(['connect shop.tunnelled:443', 'connect shop.hidden:443'])
  })

  it('refuses a datagram for a name it is not the carrier of, without sending it, and sends one for any other name', async () => {
    kinds.set('app', 'nym')
    const sent: string[] = []
    const base = provider([], { udp: async () => ({ send: async (datagram) => { sent.push(datagram.host) }, onDatagram: () => {}, onClose: () => {}, close: async () => {} }) })
    const channel = await withoutNames(() => ({ provider: base }), (key, host) => judge.refuses(key, host))('app')?.provider.udp?.(signal)
    await channel?.send({ host: 'shop.example', port: 53, data: new Uint8Array(1) })
    await expect(channel?.send({ host: 'shop.tunnelled', port: 53, data: new Uint8Array(1) })).rejects.toMatchObject({ code: 'unreachable' })
    expect(sent).toEqual(['shop.example'])
  })

  it('judges the route of the key it is asked for, at every call, and is no route where the app has none', () => {
    kinds.delete('other')
    expect(withoutNames(() => undefined, () => true)('other')).toBeUndefined()
  })

  it('asks for the route of the page\'s way and judges the name by it, handing out one route for each way however often it is read', () => {
    const routes = new Map([['own', { provider: provider([]) }], ['socks5', { provider: provider([]) }]])
    const judged: Array<string | undefined> = []
    const routeFor = withoutNames((_key, way = 'own') => routes.get(way), (_key, _host, way) => { judged.push(way); return true })
    const [own, tunnelled] = [routeFor('app'), routeFor('app', 'socks5')]
    expect(own).not.toBe(tunnelled)
    expect(routeFor('app', 'socks5')).toBe(tunnelled)
    expect(routeFor('app', 'unknown')).toBeUndefined()
    tunnelled?.provider.connect('found.example', 443, new AbortController().signal).catch(() => {})
    expect(judged).toContain('socks5')
  })
})
