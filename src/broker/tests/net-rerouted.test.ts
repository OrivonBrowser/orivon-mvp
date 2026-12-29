// The way of the page that calls, and the route of that way: a call goes the way it was made with and what it opens keeps it; a
// route that appears or moves under it closes what was opened the old way and refuses what is being opened; what stays on this
// computer is left alone.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { LIMITS } from '../../contracts/index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { createBroker } from '../index.js'
import { integrationPrincipal } from '../policy/principal.js'
import type { Route } from '../route/provider.js'
import { APP, baseDeps, okListenedServer, okSecureSocket, okSocket, okUdpSocket } from './index.test-helpers.js'
import { datagramTo, echoServer, fakeUdp, recordedRoute, registerAndGrant } from './net-route.test-helpers.js'
import type { EchoServer } from './net-route.test-helpers.js'

const PEER = 'peer.example'
const ADDRESS = '93.184.216.34'
const PORTS = ['9000-9010']
const servers: EchoServer[] = []
afterEach(async () => { while (servers.length > 0) await servers.pop()?.close() })

const GRANTS: ReadonlyArray<readonly [CapabilityKind, readonly Pattern[]]> = [
  ['tcp.connect', [`${PEER}:443`, 'localhost:443']], ['https.connect', [`${PEER}:443`, 'localhost:443']], ['udp.send', [`${PEER}:443`]],
  ['udp.bind.local', PORTS], ['udp.bind.network', PORTS], ['tcp.listen.local', PORTS], ['tcp.listen.network', PORTS]
]

/** Everything that would leave this computer without a route, recorded. */
function directWays () {
  return {
    dial: vi.fn<CreateBrokerOptions['dial']>(async () => okSocket()),
    dialSecure: vi.fn<CreateBrokerOptions['dialSecure']>(async () => okSecureSocket()),
    bind: vi.fn<CreateBrokerOptions['bind']>(async () => okUdpSocket({ localPort: 9001 })),
    listen: vi.fn<CreateBrokerOptions['listen']>(async () => okListenedServer({ localPort: 9002 })),
    resolve: vi.fn<CreateBrokerOptions['resolve']>(async () => [ADDRESS]),
    resolveLookup: vi.fn<CreateBrokerOptions['resolveLookup']>(async () => [{ address: ADDRESS, family: 'IPv4' }])
  }
}

async function setup (deps: Partial<CreateBrokerOptions> = {}) {
  const echo = await echoServer()
  servers.push(echo)
  let route: Route | undefined
  const direct = directWays()
  const broker = createBroker(baseDeps({ routeFor: () => route, ...direct, ...deps }))
  const connect = GRANTS[0]?.[1] as readonly Pattern[]
  await registerAndGrant(broker, { net: { tcp: { connect, listen: { local: PORTS, network: PORTS } }, https: { connect }, udp: { send: [`${PEER}:443`], bind: { local: PORTS, network: PORTS } } } }, GRANTS)
  return { broker, direct, move: (next: Route | undefined) => { route = next }, proxied: () => recordedRoute({ target: echo.port, udp: fakeUdp() }).route }
}

const stillOpen = async (closed: Promise<void>): Promise<boolean> => await Promise.race([closed.then(() => false, () => false), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(true) }, 20) })])

/** Each socket that leaves this computer, opened with no route. */
const OPENED: ReadonlyArray<readonly [string, (broker: Broker) => Promise<{ readonly closed: Promise<void> }>]> = [
  ['a TCP socket', async (broker) => await broker.net.connect(APP, { host: PEER, port: 443 })],
  ['a TLS socket', async (broker) => await broker.net.connectSecure(APP, { host: PEER, port: 443 })],
  ['a UDP socket', async (broker) => await broker.net.udpBind(APP, { port: 0, scope: 'local' })],
  ['a listener other devices reach', async (broker) => await broker.net.listen(APP, { port: 0, scope: 'network' })]
]

describe('dropRerouted', () => {
  it.each(OPENED)('closes %s opened directly once its call would take a route, and leaves it alone before', async (_what, open) => {
    const { broker, move, proxied } = await setup()
    const opened = await open(broker)
    await broker.dropRerouted()
    expect(await stillOpen(opened.closed)).toBe(true)

    move(proxied())
    await broker.dropRerouted()
    expect(await stillOpen(opened.closed)).toBe(false)
  })

  it('closes a stream whose route was exchanged for another, and keeps it when the route is only taken away', async () => {
    const { broker, move, proxied } = await setup()
    move(proxied())
    const first = await broker.net.connect(APP, { host: PEER, port: 443 })
    move(undefined)
    await broker.dropRerouted()
    expect(await stillOpen(first.closed)).toBe(true)

    move(proxied())
    await broker.dropRerouted()
    expect(await stillOpen(first.closed)).toBe(false)
  })

  it('closes a routed UDP socket when its route goes, which could send nothing more', async () => {
    const { broker, move, proxied } = await setup()
    move(proxied())
    const socket = await broker.net.udpBind(APP, { port: 0, scope: 'local' })
    move(undefined)
    expect(await socket.send(datagramTo(PEER, 443))).toEqual({ sent: false, code: 'denied' })
    await broker.dropRerouted()
    expect(await stillOpen(socket.closed)).toBe(false)
  })

  it.each([
    ['a socket to this computer', async (broker: Broker) => await broker.net.connect(APP, { host: 'localhost', port: 443 })],
    ['a TLS socket to this computer', async (broker: Broker) => await broker.net.connectSecure(APP, { host: 'localhost', port: 443 })],
    ['a listener only this computer reaches', async (broker: Broker) => await broker.net.listen(APP, { port: 0, scope: 'local' })]
  ] as const)('leaves %s alone', async (_what, open) => {
    const { broker, move, proxied } = await setup({ resolve: async () => ['127.0.0.1'] })
    const local = await open(broker)
    move(proxied())
    await broker.dropRerouted()
    expect(await stillOpen(local.closed)).toBe(true)
  })

  it('leaves the sockets of an integration\'s host alone, whose route is no page\'s', async () => {
    const { broker, move, proxied } = await setup()
    const principal = integrationPrincipal(APP, 'node') as string
    await broker.grant(principal, 'tcp.connect', [`${PEER}:443`])
    const held = await broker.net.connect(principal, { host: PEER, port: 443 })
    move(proxied())
    await broker.dropRerouted()
    expect(await stillOpen(held.closed)).toBe(true)
    await held.close()
  })
})

describe('a call whose route changes while it is carried out', () => {
  it('is refused, and what it opened is released, when the route appears during the dial', async () => {
    for (const [method, dep] of [['connect', 'dial'], ['connectSecure', 'dialSecure']] as const) {
      const context = await setup()
      const socket = okSecureSocket()
      const release = vi.spyOn(socket, 'destroy')
      ;(context.direct[dep] as ReturnType<typeof vi.fn>).mockImplementation(async () => { context.move(context.proxied()); return socket })
      expect((await rejection(context.broker.net[method](APP, { host: PEER, port: 443 }))).code, method).toBe('revoked')
      expect(release, method).toHaveBeenCalledWith('revoked')
    }
    for (const [method, dep, made] of [['udpBind', 'bind', okUdpSocket({ localPort: 9001 })], ['listen', 'listen', okListenedServer({ localPort: 9002 })]] as const) {
      const context = await setup()
      const release = vi.spyOn(made, 'destroy')
      ;(context.direct[dep] as ReturnType<typeof vi.fn>).mockImplementation(async () => { context.move(context.proxied()); return made })
      expect((await rejection(context.broker.net[method](APP, { port: 0, scope: 'network' }))).code, method).toBe('revoked')
      expect(release, method).toHaveBeenCalledWith('revoked')
    }
  })

  it('sends no datagram through a tunnel the socket no longer goes by, when that tunnel was slow to take it', async () => {
    const udp = fakeUdp()
    const { route } = recordedRoute({ target: 1, udp })
    const opening: Array<() => void> = []
    const slow: Route = { ...route, provider: { ...route.provider, udp: async () => { await new Promise<void>((resolve) => { opening.push(resolve) }); return udp } } }
    const context = await setup()
    context.move(slow)
    const socket = await context.broker.net.udpBind(APP, { port: 0, scope: 'local' })
    const sending = socket.send(datagramTo(PEER, 443))
    await vi.waitFor(() => { expect(opening).toHaveLength(1) })
    context.move(context.proxied())
    for (const open of opening) open()
    expect(await sending).toEqual({ sent: false, code: 'denied' })
    expect(udp.sent).toEqual([])
  })

  it('asks nothing of a translator for a node whose socket goes by a route', async () => {
    const nodeBind = vi.fn(async () => okUdpSocket({ localPort: 9001 }))
    const context = await setup({ nodeWay: { applies: () => true, dial: async () => okSocket(), bind: nodeBind } })
    await context.broker.net.udpBind(APP, { port: 0, scope: 'local' })
    expect(nodeBind).toHaveBeenCalledTimes(1)
    context.move(context.proxied())
    await context.broker.net.udpBind(APP, { port: 0, scope: 'local' })
    expect(nodeBind).toHaveBeenCalledTimes(1)
  })

  it('sends no datagram, and looks its name up nowhere, when the route appears during the proxy question or the look-up', async () => {
    for (const moment of ['proxyConfigured', 'resolve'] as const) {
      const appear = { now: () => {} }
      const context = await setup(moment === 'proxyConfigured' ? { proxyConfigured: async () => { appear.now(); return false } } : {})
      const sent = vi.fn(async () => ({ sent: true as const }))
      context.direct.bind.mockImplementation(async () => ({ ...okUdpSocket({ localPort: 9001 }), send: sent }))
      const socket = await context.broker.net.udpBind(APP, { port: 0, scope: 'local' })
      appear.now = () => { context.move(context.proxied()) }
      if (moment === 'resolve') context.direct.resolve.mockImplementation(async () => { appear.now(); return [ADDRESS] })
      expect(await socket.send(datagramTo(PEER, 443)), moment).toEqual({ sent: false, code: 'denied' })
      expect(sent, moment).not.toHaveBeenCalled()
      expect(context.direct.resolve, moment).toHaveBeenCalledTimes(moment === 'resolve' ? 1 : 0)
    }
  })

  it('neither looks a name up nor dials when it had to wait for its turn and the route appeared meanwhile', async () => {
    const context = await setup()
    const release: Array<() => void> = []
    context.direct.dial.mockImplementation(async () => { await new Promise<void>((resolve) => { release.push(resolve) }); return okSocket() })
    const busy = Array.from({ length: LIMITS.inFlightOperations }, async () => await context.broker.net.connect(APP, { host: 'localhost', port: 443 }).catch(() => {}))
    context.direct.resolve.mockResolvedValue(['127.0.0.1'])
    await vi.waitFor(() => { expect(release).toHaveLength(LIMITS.inFlightOperations) })
    context.direct.resolve.mockClear()
    context.direct.resolve.mockResolvedValue([ADDRESS])

    const waiting = [
      context.broker.net.connect(APP, { host: PEER, port: 443 }), context.broker.net.connectSecure(APP, { host: PEER, port: 443 }),
      context.broker.net.udpBind(APP, { port: 0, scope: 'network' }), context.broker.net.listen(APP, { port: 0, scope: 'network' })
    ].map(async (call) => (await rejection(call as Promise<unknown>)).code)
    const lookup = rejection(context.broker.net.lookup(APP, { hostname: PEER }))
    context.move(context.proxied())
    for (const go of release) go()

    expect(await Promise.all(waiting)).toEqual(['revoked', 'revoked', 'revoked', 'revoked'])
    // A lookup reads its route when its turn comes: this one cannot resolve names.
    expect((await lookup).code).toBe('denied')
    expect(context.direct.resolve).not.toHaveBeenCalled()
    expect(context.direct.resolveLookup).not.toHaveBeenCalled()
    for (const way of ['dialSecure', 'bind', 'listen'] as const) expect(context.direct[way], way).not.toHaveBeenCalled()
    await Promise.all(busy)
  })
})

describe('the way of the page that calls', () => {
  /** `APP` has no route of its own; a page of its that leaves by `tunnel` goes through `routed`. */
  async function twoWays () {
    const udp = fakeUdp()
    const echo = await echoServer()
    servers.push(echo)
    const recorded = recordedRoute({ target: echo.port, udp })
    const context = await setup({ routeFor: (_key, way) => way === 'tunnel' ? recorded.route : undefined })
    return { ...context, udp, recorded }
  }

  it('sends every call of a page in a tunnel through it or refuses it, and none directly, while the origin has no route', async () => {
    const { broker, direct, recorded, udp } = await twoWays()
    await broker.net.connect(APP, { host: PEER, port: 443 }, 'tunnel')
    await broker.net.connectSecure(APP, { host: PEER, port: 443 }, 'tunnel').catch(() => {})
    const socket = await broker.net.udpBind(APP, { port: 0, scope: 'local' }, 'tunnel')
    expect(await socket.send(datagramTo(PEER, 443))).toEqual({ sent: true })
    const refused = [broker.net.lookup(APP, { hostname: PEER }, 'tunnel'), ...(['ipv4', 'ipv6', 'both'] as const).flatMap((family) => [broker.net.listen(APP, { port: 0, scope: 'network', family }, 'tunnel'), broker.net.udpBind(APP, { port: 0, scope: 'network', family }, 'tunnel')])]
    expect(await Promise.all(refused.map(async (call) => (await rejection(call as Promise<unknown>)).code))).toEqual(refused.map(() => 'denied'))

    expect(recorded.connects).toEqual([{ host: PEER, port: 443 }, { host: PEER, port: 443 }])
    expect(udp.sent).toHaveLength(1)
    for (const way of ['dial', 'dialSecure', 'listen', 'resolve', 'resolveLookup'] as const) expect(direct[way], way).not.toHaveBeenCalled()
  })

  it('leaves the sockets of the origin\'s other pages as they are, and keeps each on its own way', async () => {
    const { broker, direct, udp } = await twoWays()
    const plain = await broker.net.connect(APP, { host: PEER, port: 443 })
    const plainUdp = await broker.net.udpBind(APP, { port: 0, scope: 'network' })
    const tunnelledUdp = await broker.net.udpBind(APP, { port: 0, scope: 'local' }, 'tunnel')
    await broker.dropRerouted()
    expect(await Promise.all([plain, plainUdp, tunnelledUdp].map(async (socket) => await stillOpen(socket.closed)))).toEqual([true, true, true])

    direct.resolve.mockClear()
    await tunnelledUdp.send(datagramTo(PEER, 443))
    expect([direct.resolve.mock.calls.length, udp.sent.length]).toEqual([0, 1])
    await plainUdp.send(datagramTo(PEER, 443))
    expect([direct.resolve.mock.calls.length, udp.sent.length]).toEqual([1, 1])
  })

  it('tells the loader\'s reach of a page in a tunnel that no proxy of the system\'s applies to it', async () => {
    const { broker } = await twoWays()
    expect(await broker.app.reachBypassesProxy(APP, PEER, 443, 'tunnel')).toBe(false)
  })
})
