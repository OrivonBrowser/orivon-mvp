// `netOn`: the net methods of a host instance that has a route and a loopback rule of its own. It is the same broker's grants, handles and
// allowance, so what differs is only where a connection leaves and which local ports it may reach; the broker's own `net` is untouched.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, manifestWith, okSecureSocket, okSocket, okUdpSocket } from './index.test-helpers.js'
import { echoServer, recordedRoute, registerAndGrant, routedBroker } from './net-route.test-helpers.js'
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

describe('the loopback rule of a host instance', () => {
  it('refuses a connection to a local port the gate says another route holds, before anything is dialled, and serves every other port', async () => {
    const deps = dialing()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['127.0.0.1:8080', '127.0.0.1:9090'] } } }, [['tcp.connect', ['127.0.0.1:8080', '127.0.0.1:9090']]])
    const instance = broker.netOn({ loopbackGate: (port) => port !== 8080 })

    expect((await rejection(instance.connect(APP, { host: '127.0.0.1', port: 8080 }))).code).toBe('denied')
    expect(deps.dial).not.toHaveBeenCalled()
    await instance.connect(APP, { host: '127.0.0.1', port: 9090 })
    expect(deps.dial).toHaveBeenCalledTimes(1)
  })

  it('refuses a secure connection to such a port the same way', async () => {
    const deps = dialing()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['localhost:8443'] } } }, [['https.connect', ['localhost:8443']]])
    const instance = broker.netOn({ loopbackGate: () => false })

    expect((await rejection(instance.connectSecure(APP, { host: 'localhost', port: 8443 }))).code).toBe('denied')
    expect(deps.dialSecure).not.toHaveBeenCalled()
  })

  // Datagrams cross routes no more than connections do: the send of a socket the instance bound is held to the same gate, per datagram, before the socket is asked to send.
  it('refuses a datagram to a local port the gate says another route holds, and sends to every other port, from a socket the instance bound', async () => {
    const send = vi.fn(async () => ({ sent: true as const }))
    const broker = routedBroker(undefined, { bind: async () => okUdpSocket({ send }) })
    await registerAndGrant(broker, { net: { udp: { bind: { local: ['30000-30010'] }, send: ['127.0.0.1:*'] } } }, [['udp.bind.local', ['30000-30010']], ['udp.send', ['127.0.0.1:*']]])
    const socket = await broker.netOn({ loopbackGate: (port) => port !== 8080 }).udpBind(APP, { port: 30000 })
    const datagram = (port: number) => ({ data: new Uint8Array([1]), address: '127.0.0.1', port, family: 'IPv4' as const })

    expect(await socket.send(datagram(8080))).toEqual({ sent: false, code: 'denied' })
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

  it('leaves the broker\'s own net without the gate', async () => {
    const deps = dialing()
    const broker = routedBroker(undefined, deps)
    await registerAndGrant(broker, { net: { tcp: { connect: ['127.0.0.1:8080'] } } }, [['tcp.connect', ['127.0.0.1:8080']]])
    broker.netOn({ loopbackGate: () => false })

    await broker.net.connect(APP, { host: '127.0.0.1', port: 8080 })

    expect(deps.dial).toHaveBeenCalledTimes(1)
  })
})
