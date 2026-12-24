// The person puts the app behind a tunnel while a call that was checked for the direct way still waits: nothing of it
// leaves this computer beside the tunnel (../capabilities/still-direct.ts).
import { describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import type { Route } from '../route/provider.js'
import { APP, baseDeps, manifestWith, okListenedServer, okSocket, okUdpSocket } from './index.test-helpers.js'
import { recordedRoute } from './net-route.test-helpers.js'

const DECLARED = {
  net: {
    tcp: { listen: { network: ['8000'] }, connect: ['*:*'] },
    https: { connect: ['*:443'] },
    udp: { bind: { local: ['7100'], network: ['8100'] }, send: ['*:*'], discovery: true as const }
  }
}

/** A broker whose tunnel comes on during the `at`-th wait for the proxy's answer or for a name, and what left directly. */
async function switching (during: 'proxy' | 'name'): Promise<{ broker: Broker, left: string[], arm: () => void }> {
  const left: string[] = []
  let armed = false
  let route: Route | undefined
  const wait = async (step: 'proxy' | 'name'): Promise<void> => {
    await Promise.resolve()
    if (armed && step === during) route = recordedRoute().route
  }
  const deps: Partial<CreateBrokerOptions> = {
    routeFor: () => route,
    proxyConfigured: async () => { await wait('proxy'); return false },
    resolve: async (host) => { left.push(`name ${host}`); await wait('name'); return ['93.184.216.34'] },
    resolveLookup: async (host) => { left.push(`name ${host}`); return [{ address: '93.184.216.34', family: 'IPv4' }] },
    dial: async () => { left.push('tcp'); return okSocket() },
    dialSecure: async () => { left.push('tls'); throw new Error('unused') },
    listen: async () => { left.push('listen'); return okListenedServer({ localPort: 8000 }) },
    bind: async (_ranges, _signal, scope) => { left.push(`bind ${scope}`); return okUdpSocket({ localPort: 7100, send: async () => { left.push('udp'); return { sent: true } } }) }
  }
  const broker = createBroker(baseDeps(deps))
  broker.registerApp(APP, manifestWith(DECLARED))
  await broker.grant(APP, 'tcp.connect', ['*:*'])
  await broker.grant(APP, 'https.connect', ['*:443'])
  await broker.grant(APP, 'tcp.listen.network', ['8000'])
  await broker.grant(APP, 'udp.bind.local', ['7100'])
  await broker.grant(APP, 'udp.bind.network', ['8100'])
  await broker.grant(APP, 'udp.send', ['*:*'])
  return { broker, left, arm: () => { armed = true; left.length = 0 } }
}

describe('a tunnel that comes on while a call waits', () => {
  it.each([
    ['connect', async (broker: Broker) => await broker.net.connect(APP, { host: 'example.com', port: 80 })],
    ['connectSecure', async (broker: Broker) => await broker.net.connectSecure(APP, { host: 'example.com', port: 443 })],
    ['lookup', async (broker: Broker) => await broker.net.lookup(APP, { hostname: 'example.com' })],
    ['listen', async (broker: Broker) => await broker.net.listen(APP, { port: 8000, scope: 'network' })],
    ['udpBind', async (broker: Broker) => await broker.net.udpBind(APP, { port: 8100, scope: 'network' })]
  ] as const)('ends %s before a name is asked for or a socket opened', async (_name, call) => {
    const { broker, left, arm } = await switching('proxy')
    arm()
    await expect(call(broker)).rejects.toMatchObject({ code: 'revoked' })
    expect(left).toEqual([])
  })

  it.each([
    ['connect', async (broker: Broker) => await broker.net.connect(APP, { host: 'example.com', port: 80 })],
    ['connectSecure', async (broker: Broker) => await broker.net.connectSecure(APP, { host: 'example.com', port: 443 })]
  ] as const)('ends %s before it dials, when it comes on while the name is looked up', async (_name, call) => {
    const { broker, left, arm } = await switching('name')
    arm()
    await expect(call(broker)).rejects.toMatchObject({ code: 'revoked' })
    expect(left).toEqual(['name example.com'])
  })

  it.each(['proxy', 'name'] as const)('sends no datagram to another computer (%s), and still sends one to this computer', async (during) => {
    const { broker, left, arm } = await switching(during)
    const socket = await broker.net.udpBind(APP, { port: 7100 })
    arm()
    const datagram = (address: string) => ({ data: new Uint8Array([1]), address, port: 6881, family: 'IPv4' as const })
    await expect(socket.send(datagram('peer.example'))).resolves.toMatchObject({ sent: false, code: 'denied' })
    expect(left).not.toContain('udp')
    await expect(socket.send(datagram('127.0.0.1'))).resolves.toMatchObject({ sent: false })
  })
})
