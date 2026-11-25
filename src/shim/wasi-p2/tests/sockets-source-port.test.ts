// A WASI program that binds a TCP socket and then connects names the port it connects from. A net with a rule for source ports is asked at the bind
// (`bindSource`): it accepts the port, which the connect then names as `localPort`, or refuses the bind. A net with no such rule is never asked, and
// every connect leaves from a port the system picks.

import { describe, expect, it, vi } from 'vitest'
import type { TcpServer, TcpSocket as OrivonTcpSocket, UdpSocket as OrivonUdpSocket } from '../../../contracts/handles.js'
import { createFakeTcpServer } from '../../tests/support/fake-tcp-server.js'
import { createFakeTcpSocket } from '../../tests/support/fake-tcp-socket.js'
import { createFakeUdpSocket } from '../../tests/support/fake-udp-socket.js'
import type { IpSocketAddress, SocketNet, SourceBind } from '../addresses.js'
import { socketInterfaces } from '../sockets.js'
import type { TcpSocket } from '../tcp.js'

const v4 = (a: number, b: number, c: number, d: number, port: number): IpSocketAddress => ({ tag: 'ipv4', val: { port, address: [a, b, c, d] } })
const v6 = (port: number, address: number[]): IpSocketAddress => ({ tag: 'ipv6', val: { port, flowInfo: 0, address, scopeId: 0 } })
const REMOTE = v4(93, 184, 216, 34, 443)

type Net = SocketNet & { connect: ReturnType<typeof vi.fn> }

function netWith (extra: Partial<SocketNet> = {}, connect: SocketNet['connect'] = async () => createFakeTcpSocket({ remoteAddress: '93.184.216.34', remotePort: 443 }).socket as OrivonTcpSocket): Net {
  return {
    connect: vi.fn(connect),
    listen: vi.fn(async () => createFakeTcpServer().server as TcpServer),
    udpBind: vi.fn(async () => createFakeUdpSocket().socket as OrivonUdpSocket),
    lookup: vi.fn(async () => []),
    ...extra
  } as never
}

const create = (net: SocketNet, family: 'ipv4' | 'ipv6'): TcpSocket => (socketInterfaces(net)['wasi:sockets/tcp-create-socket']?.createTcpSocket as (family: string) => TcpSocket)(family)

async function connect (socket: TcpSocket, to: IpSocketAddress = REMOTE): Promise<void> {
  socket.startConnect({}, to)
  await socket.subscribe().block()
  socket.finishConnect()
}

function bound (socket: TcpSocket, to: IpSocketAddress): void {
  socket.startBind({}, to)
  socket.finishBind()
}

describe('the port a program binds before it connects', () => {
  it('is asked of the net at the bind, with its port, its family and whether the address is the wildcard', () => {
    const asked: SourceBind[] = []
    const net = netWith({ bindSource: (local) => { asked.push(local); return false } })
    bound(create(net, 'ipv4'), v4(0, 0, 0, 0, 52_000))
    bound(create(net, 'ipv4'), v4(10, 0, 0, 2, 52_001))
    bound(create(net, 'ipv6'), v6(52_002, [0, 0, 0, 0, 0, 0, 0, 0]))
    bound(create(net, 'ipv6'), v6(52_003, [0, 0, 0, 0, 0, 0, 0, 1]))
    expect(asked).toEqual([
      { port: 52_000, family: 'ipv4', wildcard: true },
      { port: 52_001, family: 'ipv4', wildcard: false },
      { port: 52_002, family: 'ipv6', wildcard: true },
      { port: 52_003, family: 'ipv6', wildcard: false }
    ])
  })

  it('goes to the net on the connect when the net accepted it as a source port', async () => {
    const net = netWith({ bindSource: () => true })
    const socket = create(net, 'ipv4')
    bound(socket, v4(0, 0, 0, 0, 52_000))
    await connect(socket)
    expect(net.connect).toHaveBeenCalledWith({ host: '93.184.216.34', port: 443, signal: expect.any(AbortSignal), localPort: 52_000 })
  })

  it('is not sent when the net did not accept it as a source port', async () => {
    const net = netWith({ bindSource: () => false })
    const socket = create(net, 'ipv4')
    bound(socket, v4(0, 0, 0, 0, 52_000))
    await connect(socket)
    expect(net.connect.mock.calls[0]?.[0]).not.toHaveProperty('localPort')
  })

  it('is not asked for a port of 0, which asks for one the system picks, and is not sent', async () => {
    const asked = vi.fn(() => true)
    const net = netWith({ bindSource: asked })
    const socket = create(net, 'ipv4')
    bound(socket, v4(0, 0, 0, 0, 0))
    await connect(socket)
    expect(asked).not.toHaveBeenCalled()
    expect(net.connect.mock.calls[0]?.[0]).not.toHaveProperty('localPort')
  })

  it('is not sent by a socket that was never bound', async () => {
    const net = netWith({ bindSource: () => true })
    await connect(create(net, 'ipv4'))
    expect(net.connect.mock.calls[0]?.[0]).not.toHaveProperty('localPort')
  })

  it('is never asked of, nor sent by, a net with no rule for source ports: the bind is as it always was', async () => {
    const net = netWith()
    const socket = create(net, 'ipv4')
    bound(socket, v4(0, 0, 0, 0, 52_000))
    await connect(socket)
    expect(net.connect).toHaveBeenCalledWith({ host: '93.184.216.34', port: 443, signal: expect.any(AbortSignal) })
    expect(socket.localAddress()).toMatchObject({ tag: 'ipv4' })
  })

  it.each([
    ['nothing', (): unknown => undefined],
    ['a truthy value that is not true', (): unknown => 1],
    ['a string', (): unknown => 'yes'],
    ['a Promise of true', async (): Promise<boolean> => await Promise.resolve(true)]
  ])('is no rule when the net answers %s instead of a boolean: the bind is as it always was', async (_name, answer) => {
    const net = netWith({ bindSource: answer as unknown as NonNullable<SocketNet['bindSource']> })
    const socket = create(net, 'ipv4')
    bound(socket, v4(0, 0, 0, 0, 52_000))
    await connect(socket)
    expect(net.connect.mock.calls[0]?.[0]).not.toHaveProperty('localPort')
  })

  it('leaves no unhandled rejection when what the net answers is a Promise that rejects', async () => {
    const unhandled: unknown[] = []
    const watch = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', watch)
    try {
      const stub = async (): Promise<never> => { throw new Error('orivon has no method net.bindSource') }
      const net = netWith({ bindSource: stub as unknown as NonNullable<SocketNet['bindSource']> })
      const socket = create(net, 'ipv4')
      bound(socket, v4(0, 0, 0, 0, 52_000))
      await connect(socket)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(net.connect.mock.calls[0]?.[0]).not.toHaveProperty('localPort')
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', watch)
    }
  })

  it('is a refused bind when the net refuses it: access-denied from start-bind, and the socket stays unbound and connects from a port the system picks', async () => {
    const refusing = Object.assign(new Error('no'), { code: 'denied' })
    const net = netWith({ bindSource: () => { throw refusing } })
    const socket = create(net, 'ipv4')
    expect(() => { socket.startBind({}, v4(0, 0, 0, 0, 52_000)) }).toThrow('access-denied')
    await connect(socket)
    expect(net.connect.mock.calls[0]?.[0]).not.toHaveProperty('localPort')
  })

  it('is a bind that may be tried again after a refusal, on the same socket, with a port that is accepted', async () => {
    const net = netWith({ bindSource: (local) => { if (local.port === 52_000) throw Object.assign(new Error('no'), { code: 'denied' }); return true } })
    const socket = create(net, 'ipv4')
    expect(() => { socket.startBind({}, v4(0, 0, 0, 0, 52_000)) }).toThrow('access-denied')
    bound(socket, v4(0, 0, 0, 0, 52_001))
    await connect(socket)
    expect(net.connect).toHaveBeenCalledWith({ host: '93.184.216.34', port: 443, signal: expect.any(AbortSignal), localPort: 52_001 })
  })

  it('reports a bind the net failed some other way as that error code', () => {
    const net = netWith({ bindSource: () => { throw Object.assign(new Error('busy'), { code: 'failed', platformCode: 'EADDRINUSE' }) } })
    expect(() => { create(net, 'ipv4').startBind({}, v4(0, 0, 0, 0, 52_000)) }).toThrow('address-in-use')
  })

  it('reports a connect that fails because the port is in use as address-in-use, which a program can try again without a port', async () => {
    const inUse = Object.assign(new Error('could not connect'), { code: 'unreachable', platformCode: 'EADDRINUSE' })
    const net = netWith({ bindSource: () => true }, async () => { throw inUse })
    const socket = create(net, 'ipv4')
    bound(socket, v4(0, 0, 0, 0, 52_000))
    socket.startConnect({}, REMOTE)
    await socket.subscribe().block()
    expect(() => socket.finishConnect()).toThrow('address-in-use')
  })

  it('leaves a net that ignores the field as it was: the socket connects and reports what the net gave', async () => {
    const net = netWith({ bindSource: () => true }, async () => createFakeTcpSocket({ remoteAddress: '93.184.216.34', remotePort: 443, localPort: 41_234 }).socket as OrivonTcpSocket)
    const socket = create(net, 'ipv4')
    bound(socket, v4(0, 0, 0, 0, 52_000))
    await connect(socket)
    expect(socket.localAddress()).toMatchObject({ tag: 'ipv4', val: { port: 41_234 } })
  })
})
