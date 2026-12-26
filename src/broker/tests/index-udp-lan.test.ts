// `udp.send.lan` at the assembly layer: a grant beside `udp.send`, each read live for every datagram, neither implying
// the other. The address rules themselves are ../policy/tests/lan-send.test.ts's.

import { describe, expect, it, vi } from 'vitest'
import { APP, baseDeps, manifestWith, okUdpSocket } from './index.test-helpers.js'
import { fakeUdp, recordedRoute } from './net-route.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions, SendOutcome } from '../broker-contracts.js'
import type { Datagram } from '../../contracts/index.js'

const DECLARED = { net: { udp: { bind: { local: ['6881-6889'], network: ['6881-6889'] }, send: ['*:*'], sendLan: ['*'] } } }
const SENT = { sent: true }
const DENIED = { sent: false, code: 'denied' }
/** What a name that does not exist is answered with, and one whose addresses no grant reaches. */
const MISSING = { sent: false, code: 'unreachable', platformCode: 'net::ERR_NAME_NOT_RESOLVED' }

type RawSend = (datagram: Datagram) => Promise<SendOutcome>

function to (address: string, port = 49_737): Datagram {
  return { data: new Uint8Array([1]), address, port, family: address.includes(':') ? 'IPv6' : 'IPv4' }
}

async function boundWith (grants: ReadonlyArray<readonly ['udp.send' | 'udp.send.lan', readonly string[]]>, overrides: Partial<CreateBrokerOptions> = {}) {
  const send = vi.fn<RawSend>(async () => ({ sent: true }))
  const resolve = vi.fn(async (): Promise<readonly string[]> => ['93.184.216.34'])
  const broker: Broker = createBroker(baseDeps({ bind: async () => okUdpSocket({ send }), resolve, isNetworkBroadcast: (address) => address === '192.168.1.255', ...overrides }))
  broker.registerApp(APP, manifestWith(DECLARED))
  await broker.grant(APP, 'udp.bind.network', ['6881-6889'])
  for (const [capability, patterns] of grants) await broker.grant(APP, capability, [...patterns])
  const socket = await broker.net.udpBind(APP, { port: 6881, scope: 'network' })
  return { broker, socket, send, resolve }
}

describe('udp.send.lan -- a second grant beside udp.send', () => {
  it('sends to a device on the network under the local-network grant alone, and nowhere else', async () => {
    const { socket, send } = await boundWith([['udp.send.lan', ['*']]])
    expect(await socket.send(to('192.168.1.5'))).toEqual(SENT)
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ address: '192.168.1.5', port: 49_737 }))
    for (const address of ['93.184.216.34', '127.0.0.1', '169.254.169.254', '224.0.0.251', '255.255.255.255', '192.168.1.255', '100.64.0.1']) {
      expect(await socket.send(to(address)), address).toEqual(DENIED)
    }
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('refuses the network to a person\'s "the internet, yes" alone: *:* reaches no private address', async () => {
    const { socket, send } = await boundWith([['udp.send', ['*:*']]])
    expect(await socket.send(to('192.168.1.5'))).toEqual(DENIED)
    expect(await socket.send(to('::ffff:192.168.1.5'))).toEqual(DENIED)
    expect(await socket.send(to('93.184.216.34'))).toEqual(SENT)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('reaches both under both, and keeps an address udp.send names whatever the network grant leaves out', async () => {
    const { socket } = await boundWith([['udp.send', ['*:*', '192.168.1.20:161', '127.0.0.1:4000']], ['udp.send.lan', ['*']]])
    for (const target of [to('93.184.216.34'), to('10.0.0.7'), to('192.168.1.20', 161), to('127.0.0.1', 4000)]) expect(await socket.send(target), target.address).toEqual(SENT)
    expect(await socket.send(to('192.168.1.21', 161))).toEqual(DENIED)
    expect(await socket.send(to('192.168.1.1', 5351))).toEqual(DENIED)
  })

  it('stops the next datagram the moment it is taken back, on an open socket, and leaves the internet as it was', async () => {
    const { broker, socket, send } = await boundWith([['udp.send', ['*:*']]])
    const lan = await broker.grant(APP, 'udp.send.lan', ['*'])
    expect(await socket.send(to('192.168.1.5'))).toEqual(SENT)
    await broker.revoke(APP, lan.id)
    expect(await socket.send(to('192.168.1.5'))).toEqual(DENIED)
    expect(await socket.send(to('93.184.216.34'))).toEqual(SENT)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('remembers a device apart from the internet: each grant takes back what it allowed, and nothing the other did', async () => {
    const ask = vi.fn(async () => false)
    const { broker, socket, send } = await boundWith([['udp.send', ['*:*']]], { proxyConfigured: Object.assign(ask, { known: () => false }) })
    const lan = await broker.grant(APP, 'udp.send.lan', ['*'])
    await socket.send(to('192.168.1.5'))
    const asked = ask.mock.calls.length
    for (let n = 0; n < 5; n++) expect(await socket.send(to('192.168.1.5'))).toEqual(SENT)
    expect(ask, 'a remembered device asks nothing again').toHaveBeenCalledTimes(asked)
    await broker.revoke(APP, lan.id)
    expect(await socket.send(to('192.168.1.5'))).toEqual(DENIED)
    expect(send).toHaveBeenCalledTimes(6)
  })

  it('asks for every datagram whether a remembered address is still one device', async () => {
    const broadcast = { now: '' }
    const { socket } = await boundWith([['udp.send.lan', ['*']]], {
      proxyConfigured: Object.assign(async () => false, { known: () => false }), isNetworkBroadcast: (address) => address === broadcast.now
    })
    for (let n = 0; n < 2; n++) expect(await socket.send(to('10.0.0.255'))).toEqual(SENT)
    broadcast.now = '10.0.0.255'
    expect(await socket.send(to('10.0.0.255')), 'the computer joined a network whose broadcast it is').toEqual(DENIED)
  })

  it('checks the address a name resolved to, and sends to the address it checked', async () => {
    const { socket, send } = await boundWith([['udp.send', ['*:*']], ['udp.send.lan', ['*']]], { resolve: async () => ['192.168.1.5'] })
    expect(await socket.send(to('nas.example'))).toEqual(SENT)
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ address: '192.168.1.5' }))
  })

  it('refuses a name that resolves to this computer, to a cloud\'s metadata service or to a network\'s broadcast', async () => {
    for (const answer of ['127.0.0.1', '169.254.169.254', '192.168.1.255']) {
      const { socket, send } = await boundWith([['udp.send', ['*:*']], ['udp.send.lan', ['*']]], { resolve: async () => ['192.168.1.5', answer] })
      expect(await socket.send(to('evil.example')), answer).toEqual(MISSING)
      expect(send).not.toHaveBeenCalled()
    }
  })

  it('looks no name up for an app that holds the local-network grant alone', async () => {
    const { socket, resolve } = await boundWith([['udp.send.lan', ['*']]])
    expect(await socket.send(to('what-i-stole.attacker.example'))).toEqual(DENIED)
    expect(resolve).not.toHaveBeenCalled()
  })

  it('refuses while the system\'s traffic goes through a proxy, as every direct send does', async () => {
    const proxied = { on: false }
    const { socket } = await boundWith([['udp.send.lan', ['*']]], { proxyConfigured: async () => proxied.on })
    expect(await socket.send(to('192.168.1.5'))).toEqual(SENT)
    proxied.on = true
    expect(await socket.send(to('192.168.1.5'))).toEqual(DENIED)
  })

  it('authorises nothing for an app the person sends through a tunnel: neither round it nor through it', async () => {
    const udp = fakeUdp()
    const { route } = recordedRoute({ udp })
    const current: { route: typeof route | undefined } = { route: undefined }
    const { broker, socket, send } = await boundWith([['udp.send', ['*:*']], ['udp.send.lan', ['*']]], { routeFor: () => current.route })
    expect(await socket.send(to('192.168.1.5'))).toEqual(SENT)
    current.route = route
    expect(await socket.send(to('192.168.1.5'))).toEqual(DENIED)
    await broker.grant(APP, 'udp.bind.local', ['6881-6889'])
    const routed = await broker.net.udpBind(APP, { port: 6882 })
    expect(await routed.send(to('192.168.1.5'))).toEqual(DENIED)
    current.route = undefined
    expect(await routed.send(to('192.168.1.5')), 'the route is gone, the socket is still the routed one').toEqual(DENIED)
    expect(udp.sent).toEqual([])
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends nothing through the tunnel for an app that holds the local-network grant alone', async () => {
    const udp = fakeUdp()
    const { route } = recordedRoute({ udp })
    const send = vi.fn<RawSend>(async () => ({ sent: true }))
    const routed = createBroker(baseDeps({ bind: async () => okUdpSocket({ send }), routeFor: () => route, isNetworkBroadcast: () => false }))
    routed.registerApp(APP, manifestWith(DECLARED))
    await routed.grant(APP, 'udp.bind.local', ['6881-6889'])
    await routed.grant(APP, 'udp.send.lan', ['*'])
    const socket = await routed.net.udpBind(APP, { port: 6881 })
    for (const address of ['192.168.1.5', '93.184.216.34', '127.0.0.1']) expect(await socket.send(to(address)), address).toEqual(DENIED)
    expect(udp.sent).toEqual([])
    expect(send).not.toHaveBeenCalled()
  })

  it('authorises nothing where the broker cannot tell a broadcast address', async () => {
    const send = vi.fn<RawSend>(async () => ({ sent: true }))
    const broker = createBroker(baseDeps({ bind: async () => okUdpSocket({ send }) }))
    broker.registerApp(APP, manifestWith(DECLARED))
    await broker.grant(APP, 'udp.bind.network', ['6881-6889'])
    await broker.grant(APP, 'udp.send.lan', ['*'])
    const socket = await broker.net.udpBind(APP, { port: 6881, scope: 'network' })
    expect(await socket.send(to('192.168.1.5'))).toEqual(DENIED)
    expect(send).not.toHaveBeenCalled()
  })
})
