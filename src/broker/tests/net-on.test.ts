// `netOn`: the net methods of a host instance that has a route and a loopback rule of its own. It is the same broker's grants, handles and
// allowance, so what differs is only where a connection leaves and which local ports it may reach; the broker's own `net` is untouched.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, manifestWith, okSecureSocket, okSocket, okUdpSocket, skippingTaken } from './index.test-helpers.js'
import { datagramTo, echoServer, recordedRoute, registerAndGrant, routedBroker } from './net-route.test-helpers.js'
import type { EchoServer } from './net-route.test-helpers.js'
import type { DialedSecureSocket, DialedSocket } from '../broker-contracts.js'

const servers: EchoServer[] = []
afterEach(async () => { while (servers.length > 0) await servers.pop()?.close() })
async function target (): Promise<EchoServer> {
  const server = await echoServer()
  servers.push(server)
  return server
}

/** Deps that fail the test when the broker dials a name it should have carried by a route. */
const dialing = () => ({
  dial: vi.fn(async (): Promise<DialedSocket> => okSocket()),
  dialSecure: vi.fn(async (_target: { readonly port: number }): Promise<DialedSecureSocket> => okSecureSocket())
})

describe('the route of a host instance', () => {
  it('carries a connection by the route the instance was given, and the broker\'s own net by its own, under one grant', async () => {
    const echo = await target()
    const own = recordedRoute({ target: echo.port })
    const onNym = recordedRoute({ target: echo.port })
    const deps = { ...dialing(), proxyConfigured: vi.fn(async () => true) }
    const broker = routedBroker(own.route, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['carried.example:443'] } } }, [['tcp.connect', ['carried.example:443']]])
    const instance = broker.netOn({ routeFor: (key) => key === APP ? onNym.route : undefined })

    await (await instance.connect(APP, { host: 'carried.example', port: 443 })).close()
    expect(onNym.connects).toEqual([{ host: 'carried.example', port: 443 }])
    expect(own.connects).toEqual([])

    await (await broker.net.connect(APP, { host: 'carried.example', port: 443 })).close()
    expect(own.connects).toEqual([{ host: 'carried.example', port: 443 }])
    expect(onNym.connects).toHaveLength(1)
    expect(deps.dial).not.toHaveBeenCalled()
  })

  it('goes by its route alone: with the route\'s tunnel refusing, nothing is dialled directly', async () => {
    const refusing = recordedRoute({ connect: async () => { throw new Error('refused') } })
    const deps = dialing()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['carried.example:443'] } } }, [['tcp.connect', ['carried.example:443']]])
    const instance = broker.netOn({ routeFor: () => refusing.route })

    const error = await rejection(instance.connect(APP, { host: 'carried.example', port: 443 }))

    expect(error.code).toBe('unreachable')
    expect(deps.dial).not.toHaveBeenCalled()
  })

  it('holds the instance to the grants of the integration it runs for: no grant, no connection', async () => {
    const route = recordedRoute({ target: 1 })
    const broker = routedBroker(undefined, dialing())
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['carried.example:443'] } } }))
    const instance = broker.netOn({ routeFor: () => route.route })

    expect((await rejection(instance.connect(APP, { host: 'carried.example', port: 443 }))).code).toBe('denied')
  })
})

describe('a test\'s stand-in server', () => {
  const stood = () => ({ ...dialing(), testServer: (server: string) => server === 'carried.example:443' ? 4443 : undefined })

  it('answers a secure connection of the broker\'s own net and of an instance with no route, as it is for a test\'s server', async () => {
    const deps = stood()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['carried.example:443'] } } }, [['https.connect', ['carried.example:443']]])

    await broker.net.connectSecure(APP, { host: 'carried.example', port: 443 })
    await broker.netOn({ loopbackGate: () => true }).connectSecure(APP, { host: 'carried.example', port: 443 })

    expect(deps.dialSecure).toHaveBeenCalledTimes(2)
    expect(deps.dialSecure.mock.calls.map(([target]) => target.port)).toEqual([4443, 4443])
  })

  it('answers a plain connection to a local node\'s port only after its pattern matched, and dials every other port as it is', async () => {
    const asked: string[] = []
    const deps = {
      ...dialing(),
      dial: vi.fn(async (_addresses: readonly string[], _port: number): Promise<DialedSocket> => okSocket()),
      testServer: (server: string) => { asked.push(server); return server === 'localhost:24451' ? 4451 : undefined }
    }
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['localhost:24451', 'localhost:8080'] } } }, [['tcp.connect', ['localhost:24451', 'localhost:8080']]])

    await broker.netOn({ loopbackGate: () => true }).connect(APP, { host: 'localhost', port: 24451 })
    await broker.net.connect(APP, { host: 'localhost', port: 8080 })
    expect((await rejection(broker.net.connect(APP, { host: 'localhost', port: 9090 }))).code).toBe('denied')

    expect(deps.dial.mock.calls.map((call) => [call[0], call[1]])).toEqual([[['127.0.0.1'], 4451], [expect.arrayContaining(['127.0.0.1']), 8080]])
    expect(asked).toEqual(['localhost:24451', 'localhost:8080'])
  })

  it('never answers for an instance that has a route: the connection goes by the route, so a test sees what the route carried', async () => {
    const deps = stood()
    const route = recordedRoute()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['carried.example:443'] } } }, [['https.connect', ['carried.example:443']]])

    await rejection(broker.netOn({ routeFor: () => route.route }).connectSecure(APP, { host: 'carried.example', port: 443 }))

    expect(route.connects).toEqual([{ host: 'carried.example', port: 443 }])
    expect(deps.dialSecure).not.toHaveBeenCalled()
  })
})

describe('a test\'s stand-in server and the broker\'s own route for a key', () => {
  const stood = () => ({ ...dialing(), testServer: (server: string) => server === 'carried.example:443' ? 4443 : undefined })

  it('never answers a secure connection of a key that has a route: the route carries it, as it carries a plain one', async () => {
    const deps = stood()
    const route = recordedRoute()
    const broker = routedBroker(route.route, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['carried.example:443'] } } }, [['https.connect', ['carried.example:443']], ['tcp.connect', ['carried.example:443']]])

    await rejection(broker.net.connectSecure(APP, { host: 'carried.example', port: 443 }))
    await rejection(broker.net.connect(APP, { host: 'carried.example', port: 443 }))

    expect(route.connects).toEqual([{ host: 'carried.example', port: 443 }, { host: 'carried.example', port: 443 }])
    expect(deps.dialSecure).not.toHaveBeenCalled()
    expect(deps.dial).not.toHaveBeenCalled()
  })
})

describe('the loopback rule of a host instance', () => {
  it('refuses a connection to a local port the gate says another route holds, as a port nothing listens on, before anything is dialled, and serves every other port', async () => {
    const deps = dialing()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['127.0.0.1:8080', '127.0.0.1:9090'] } } }, [['tcp.connect', ['127.0.0.1:8080', '127.0.0.1:9090']]])
    const instance = broker.netOn({ loopbackGate: (port) => port !== 8080 })

    const refused = await rejection(instance.connect(APP, { host: '127.0.0.1', port: 8080 }))
    expect({ code: refused.code, message: refused.message, platformCode: refused.platformCode }).toEqual({ code: 'unreachable', message: 'the network operation failed', platformCode: 'ECONNREFUSED' })
    expect(deps.dial).not.toHaveBeenCalled()
    await instance.connect(APP, { host: '127.0.0.1', port: 9090 })
    expect(deps.dial).toHaveBeenCalledTimes(1)
  })

  it('tells an instance whose grant does not cover a gated local port nothing about it: denied, as for any port the grant does not cover', async () => {
    const deps = dialing()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['127.0.0.1:9090'] } } }, [['tcp.connect', ['127.0.0.1:9090']]])
    const instance = broker.netOn({ loopbackGate: (port) => port !== 8080 })

    expect((await rejection(instance.connect(APP, { host: '127.0.0.1', port: 8080 }))).code).toBe('denied')
    expect((await rejection(instance.connect(APP, { host: '127.0.0.1', port: 8081 }))).code).toBe('denied')
    expect(deps.dial).not.toHaveBeenCalled()
  })

  it('refuses a secure connection to such a port the same way, as a port nothing listens on, and a grant that does not cover it is denied', async () => {
    const deps = { ...dialing(), resolve: async () => ['127.0.0.1', '::1'] }
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['localhost:8443'] } } }, [['https.connect', ['localhost:8443']]])
    const instance = broker.netOn({ loopbackGate: () => false })

    const refused = await rejection(instance.connectSecure(APP, { host: 'localhost', port: 8443 }))
    expect({ code: refused.code, message: refused.message, platformCode: refused.platformCode }).toEqual({ code: 'unreachable', message: 'the network operation failed', platformCode: 'ECONNREFUSED' })
    expect((await rejection(instance.connectSecure(APP, { host: 'localhost', port: 8444 }))).code).toBe('denied')
    expect(deps.dialSecure).not.toHaveBeenCalled()
  })

  // The gate judges what a connection would reach, the addresses a name resolves to as the address itself: a name is no way to a local port another route holds.
  it.each([['127.0.0.1', '127.0.0.1'], ['::1', '[::1]'], ['0.0.0.0', '0.0.0.0']])('refuses a name that resolves to %s on a gated local port as the address is, and dials nothing', async (address, pattern) => {
    const deps = { ...dialing(), resolve: async () => [address] }
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: [`${pattern}:8080-9090`] } } }, [['tcp.connect', [`${pattern}:8080-9090`]]])
    const instance = broker.netOn({ loopbackGate: (port) => port !== 8080 })

    const byAddress = await rejection(instance.connect(APP, { host: address, port: 8080 }))
    const byName = await rejection(instance.connect(APP, { host: 'nas.example', port: 8080 }))

    expect({ code: byName.code, message: byName.message, platformCode: byName.platformCode }).toEqual({ code: byAddress.code, message: byAddress.message, platformCode: byAddress.platformCode })
    expect([byName.code, byName.platformCode]).toEqual(['unreachable', 'ECONNREFUSED'])
    expect(deps.dial).not.toHaveBeenCalled()
    await instance.connect(APP, { host: 'nas.example', port: 9090 })
    expect(deps.dial).toHaveBeenCalledTimes(1)
  })

  it('refuses a name a handshake binds, that resolves to this computer, on a gated local port, and dials nothing', async () => {
    const deps = { ...dialing(), resolve: async () => ['127.0.0.1'] }
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { https: { connect: ['nas.example:8080-9090'] } } }, [['https.connect', ['nas.example:8080-9090']]])
    const instance = broker.netOn({ loopbackGate: (port) => port !== 8080 })

    const refused = await rejection(instance.connectSecure(APP, { host: 'nas.example', port: 8080 }))

    expect([refused.code, refused.message, refused.platformCode]).toEqual(['unreachable', 'could not resolve nas.example', 'net::ERR_NAME_NOT_RESOLVED'])
    expect(deps.dialSecure).not.toHaveBeenCalled()
    await instance.connectSecure(APP, { host: 'nas.example', port: 9090 })
    expect(deps.dialSecure).toHaveBeenCalledTimes(1)
  })

  it('refuses a listener Orivon runs itself (the verifier\'s ports, a node\'s) to an instance on a route as to the broker\'s own net, whatever its gate says, for a raw and a secure connection', async () => {
    const OWN_PORT = 23456
    const echo = await target()
    const route = recordedRoute({ target: echo.port })
    const deps = { ...dialing(), ownLoopbackPort: (port: number) => port === OWN_PORT }
    const broker = routedBroker(undefined, deps)
    const hosts = ['127.0.0.1', 'localhost', '[::1]']
    await registerAndGrant(broker, { net: { tcp: { connect: hosts.map((host) => `${host}:20000-32767`) } } }, [['tcp.connect', hosts.map((host) => `${host}:20000-32767`)], ['https.connect', ['localhost:20000-32767', '127.0.0.1:20000-32767']]])
    for (const instance of [broker.netOn({ loopbackGate: () => true }), broker.netOn({ routeFor: () => route.route, loopbackGate: () => true })]) {
      for (const host of hosts) expect((await rejection(instance.connect(APP, { host: host.replace(/[[\]]/g, ''), port: OWN_PORT }))).code, host).toBe('unreachable')
      for (const host of ['127.0.0.1', 'localhost']) expect((await rejection(instance.connectSecure(APP, { host, port: OWN_PORT, rejectUnauthorized: false }))).code, host).toBe('unreachable')
    }
    expect(deps.dial).not.toHaveBeenCalled()
    expect(deps.dialSecure).not.toHaveBeenCalled()
    expect(route.connects).toEqual([])
  })

  // A datagram to a held port is dropped and reported sent, as one to a port nothing listens on is, so it tells the sender nothing a closed port does not; a bind of one is refused as a port in use.
  it('drops a datagram to a listener Orivon runs itself, and refuses a bind of a port held for another principal, to an instance on a route as to the broker\'s own net', async () => {
    const OWN_PORT = 23456
    const send = vi.fn(async () => ({ sent: true as const }))
    const bind = vi.fn(async () => okUdpSocket({ send }))
    const broker = routedBroker(undefined, { bind: skippingTaken.bind(bind), ownLoopbackPort: (port: number) => port === OWN_PORT })
    const hosts = ['127.0.0.1', 'localhost']
    await registerAndGrant(broker, { net: { udp: { bind: { local: ['20000-32767'] }, send: hosts.map((host) => `${host}:20000-32767`) } } }, [['udp.bind.local', ['20000-32767']], ['udp.send', hosts.map((host) => `${host}:20000-32767`)]])
    for (const instance of [broker.netOn({ loopbackGate: () => true }), broker.netOn({ routeFor: () => undefined, loopbackGate: () => true })]) {
      const socket = await instance.udpBind(APP, { port: 0, scope: 'local' })
      for (const address of hosts) expect(await socket.send({ data: new Uint8Array([1]), address, port: OWN_PORT, family: 'IPv4' }), address).toEqual({ sent: true })
      expect((await rejection(instance.udpBind(APP, { port: OWN_PORT, scope: 'local' }))).code).toBe('limit')
    }
    expect(send).not.toHaveBeenCalled()
  })

  // Datagrams cross routes no more than connections do: the send of a socket the instance bound is held to the same gate, per datagram, before the socket is asked to send. The datagram is dropped and reported
  // sent, as a datagram to a port nothing listens on is, so the gate tells the sender nothing a closed port does not.
  it('drops a datagram to a local port the gate says another route holds, and sends to every other port, from a socket the instance bound', async () => {
    const send = vi.fn(async () => ({ sent: true as const }))
    const broker = routedBroker(undefined, { bind: async () => okUdpSocket({ send }) })
    await registerAndGrant(broker, { net: { udp: { bind: { local: ['30000-30010'] }, send: ['127.0.0.1:*'] } } }, [['udp.bind.local', ['30000-30010']], ['udp.send', ['127.0.0.1:*']]])
    const socket = await broker.netOn({ loopbackGate: (port) => port !== 8080 }).udpBind(APP, { port: 30000 })
    const datagram = (port: number) => ({ data: new Uint8Array([1]), address: '127.0.0.1', port, family: 'IPv4' as const })

    expect(await socket.send(datagram(8080))).toEqual({ sent: true })
    expect(send).not.toHaveBeenCalled()
    expect(await socket.send(datagram(9090))).toEqual({ sent: true })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('does not look at a port of any other host: a gate never refuses a name that is no address of this machine', async () => {
    const echo = await target()
    const route = recordedRoute({ target: echo.port })
    const broker = routedBroker(undefined, dialing())
    await registerAndGrant(broker, { net: { tcp: { connect: ['carried.example:8080'] } } }, [['tcp.connect', ['carried.example:8080']]])
    const instance = broker.netOn({ routeFor: () => route.route, loopbackGate: () => false })

    await (await instance.connect(APP, { host: 'carried.example', port: 8080 })).close()
    expect(route.connects).toEqual([{ host: 'carried.example', port: 8080 }])
  })

  it('refuses a connection to a port nobody listens on yet, on a gate that refuses every port, and dials nothing: a program that starts at its first connection is never started', async () => {
    const deps = dialing()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['localhost:24451', '127.0.0.1:24451'] } } }, [['tcp.connect', ['localhost:24451', '127.0.0.1:24451']]])
    const instance = broker.netOn({ loopbackGate: () => false })

    for (const host of ['localhost', '127.0.0.1']) {
      const refused = await rejection(instance.connect(APP, { host, port: 24451 }))
      expect({ code: refused.code, platformCode: refused.platformCode }, host).toEqual({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
    }
    expect(deps.dial).not.toHaveBeenCalled()
  })

  it('sends no datagram out of a host instance on a route that carries no UDP: a public address is denied, a local one is gated, a network scope is refused, and the raw socket is never written', async () => {
    const { route } = recordedRoute({ udp: null })
    const rawSend = vi.fn(async () => ({ sent: true } as const))
    const deps = { ...dialing(), resolve: vi.fn(async (): Promise<readonly string[]> => { throw new Error('resolved locally') }), bind: async () => okUdpSocket({ send: rawSend }) }
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { udp: { bind: { local: ['40000-40010'], network: ['40000-40010'] }, send: ['*:*', '127.0.0.1:*'] } } }, [['udp.bind.local', ['40000-40010']], ['udp.bind.network', ['40000-40010']], ['udp.send', ['*:*', '127.0.0.1:*']]])
    const instance = broker.netOn({ routeFor: (key) => key === APP ? route : undefined, loopbackGate: () => false })

    expect((await rejection(instance.udpBind(APP, { port: 40005, scope: 'network' }))).code).toBe('denied')
    const socket = await instance.udpBind(APP, { port: 40005 })
    await expect(socket.send(datagramTo('peer.example', 6881))).resolves.toEqual({ sent: false, code: 'denied' })
    await expect(socket.send(datagramTo('93.184.216.34', 6881))).resolves.toEqual({ sent: false, code: 'denied' })
    await expect(socket.send(datagramTo('127.0.0.1', 6881))).resolves.toEqual({ sent: true })
    expect(rawSend).not.toHaveBeenCalled()
    expect(deps.resolve).not.toHaveBeenCalled()
  })

  it('leaves the broker\'s own net without the gate', async () => {
    const deps = dialing()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['127.0.0.1:8080'] } } }, [['tcp.connect', ['127.0.0.1:8080']]])
    broker.netOn({ loopbackGate: () => false })

    await broker.net.connect(APP, { host: '127.0.0.1', port: 8080 })

    expect(deps.dial).toHaveBeenCalledTimes(1)
  })
})
