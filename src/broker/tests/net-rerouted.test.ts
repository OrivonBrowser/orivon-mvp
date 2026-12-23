// A route that appears or moves under an origin's sockets: what was opened the old way is closed, what is being opened is
// refused, and what stays on this computer or belongs to an integration is left alone.

import { afterEach, describe, expect, it } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { createBroker } from '../index.js'
import { integrationPrincipal } from '../policy/principal.js'
import type { Route } from '../route/provider.js'
import { APP, baseDeps, okListenedServer, okSecureSocket, okSocket, okUdpSocket } from './index.test-helpers.js'
import { echoServer, recordedRoute, registerAndGrant } from './net-route.test-helpers.js'
import type { EchoServer } from './net-route.test-helpers.js'

const PEER = 'peer.example'
const PORTS = ['40000-40010']
const servers: EchoServer[] = []
afterEach(async () => { while (servers.length > 0) await servers.pop()?.close() })

async function setup (deps: Parameters<typeof baseDeps>[0] = {}) {
  const echo = await echoServer()
  servers.push(echo)
  let route: Route | undefined
  const broker = createBroker(baseDeps({
    routeFor: () => route,
    resolve: async () => ['93.184.216.34'],
    bind: async () => okUdpSocket({ localPort: 40005 }),
    listen: async () => okListenedServer({ localPort: 40005 }),
    ...deps
  }))
  const connect = [`${PEER}:443`, 'localhost:443']
  await registerAndGrant(broker, { net: { tcp: { connect, listen: { local: PORTS, network: PORTS } }, udp: { bind: { local: PORTS, network: PORTS } }, https: { connect } } }, [
    ['tcp.connect', connect], ['https.connect', connect], ['udp.bind.local', PORTS], ['udp.bind.network', PORTS], ['tcp.listen.local', PORTS], ['tcp.listen.network', PORTS]
  ])
  return { broker, echo, move: (next: Route | undefined) => { route = next }, proxied: () => recordedRoute({ target: echo.port }).route }
}

const stillOpen = async (closed: Promise<void>): Promise<boolean> => await Promise.race([closed.then(() => false, () => false), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(true) }, 20) })])

describe('dropRerouted', () => {
  it('closes a socket dialled directly once the origin has a route, and keeps one opened through it', async () => {
    const { broker, move, proxied } = await setup({ dial: async () => okSocket() })
    const direct = await broker.net.connect(APP, { host: PEER, port: 443 })
    await broker.dropRerouted()
    expect(await stillOpen(direct.closed)).toBe(true)

    move(proxied())
    const through = await broker.net.connect(APP, { host: PEER, port: 443 })
    await broker.dropRerouted()

    expect(await stillOpen(direct.closed)).toBe(false)
    expect(await stillOpen(through.closed)).toBe(true)
    await through.close()
  })

  it('closes a TLS socket, a datagram socket of any scope and a listener other devices reach, and keeps a listener of this computer', async () => {
    const { broker, move, proxied } = await setup({ dialSecure: async () => okSecureSocket() })
    const secure = await broker.net.connectSecure(APP, { host: PEER, port: 443 })
    const datagrams = [await broker.net.udpBind(APP, { port: 40005, scope: 'local' }), await broker.net.udpBind(APP, { port: 40005, scope: 'network' })]
    const network = await broker.net.listen(APP, { port: 40005, scope: 'network' })
    const local = await broker.net.listen(APP, { port: 40005, scope: 'local' })
    await broker.dropRerouted()
    expect(broker.app.socketUsageSync(APP).open).toBe(5)

    move(proxied())
    await broker.dropRerouted()

    for (const socket of [secure, ...datagrams, network]) expect(await stillOpen(socket.closed)).toBe(false)
    expect(await stillOpen(local.closed)).toBe(true)
    await local.close()
  })

  it('closes a socket whose route was exchanged for another, and keeps it when the route is only taken away', async () => {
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

  it('leaves a socket to this computer alone', async () => {
    const { broker, move, proxied } = await setup({ resolve: async () => ['127.0.0.1'], dial: async () => okSocket() })
    const local = await broker.net.connect(APP, { host: 'localhost', port: 443 })

    move(proxied())
    await broker.dropRerouted()

    expect(await stillOpen(local.closed)).toBe(true)
    await local.close()
  })

  it('leaves the sockets of an integration\'s host alone, whose route is no page\'s', async () => {
    const { broker, move, proxied } = await setup({ dial: async () => okSocket() })
    const principal = integrationPrincipal(APP, 'node') as string
    await broker.grant(principal, 'tcp.connect', [`${PEER}:443`])
    const held = await broker.net.connect(principal, { host: PEER, port: 443 })

    move(proxied())
    await broker.dropRerouted()

    expect(await stillOpen(held.closed)).toBe(true)
    await held.close()
  })

  it('refuses a socket whose origin got a route while its peer was being dialled, or its port was being opened, and destroys it', async () => {
    let move!: () => void
    const reasons: string[] = []
    const destroy = async (reason: string): Promise<void> => { reasons.push(reason) }
    const context = await setup({
      dial: async () => { move(); return okSocket({ destroy }) },
      dialSecure: async () => { move(); return okSecureSocket({ destroy }) },
      bind: async () => { move(); return okUdpSocket({ localPort: 40005, destroy }) },
      listen: async () => { move(); return okListenedServer({ localPort: 40005, destroy }) }
    })
    const { broker } = context
    move = () => { context.move(context.proxied()) }
    const calls = [
      async () => await broker.net.connect(APP, { host: PEER, port: 443 }),
      async () => await broker.net.connectSecure(APP, { host: PEER, port: 443 }),
      async () => await broker.net.udpBind(APP, { port: 40005, scope: 'network' }),
      async () => await broker.net.listen(APP, { port: 40005, scope: 'network' })
    ]
    for (const call of calls) {
      context.move(undefined)
      expect((await rejection(call())).code).toBe('revoked')
    }
    expect(reasons).toEqual(['revoked', 'revoked', 'revoked', 'revoked'])
    expect(broker.app.socketUsageSync(APP).open).toBe(0)
  })
})
