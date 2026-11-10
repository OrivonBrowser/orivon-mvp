// The node's net behind the WASI host, as a program drives it: a socket binds a port and then connects, the way a TCP transport that dials from a
// port it chose does. A bind the net refuses fails there, so the program can dial without the port; a bind it accepts is the port the dial comes from.

import { describe, expect, it } from 'vitest'
import type { Dial, DialedSocket, Listen } from '../../../broker/broker-contracts.js'
import type { LookupAddress } from '../../../contracts/index.js'
import type { IpSocketAddress } from '../../../shim/wasi-p2/addresses.js'
import { socketInterfaces } from '../../../shim/wasi-p2/sockets.js'
import type { TcpSocket } from '../../../shim/wasi-p2/tcp.js'
import { createNodeNet } from '../node-net.js'
import type { NodeNetHooks } from '../node-net.js'

const API_PORT = 24_242
const PEERS = 51_234
const PUNCH = 52_000

const v4 = (a: number, b: number, c: number, d: number, port: number): IpSocketAddress => ({ tag: 'ipv4', val: { port, address: [a, b, c, d] } })
const v6 = (port: number, address: number[]): IpSocketAddress => ({ tag: 'ipv6', val: { port, flowInfo: 0, address, scopeId: 0 } })
const ANY4 = (port: number): IpSocketAddress => v4(0, 0, 0, 0, port)
const PEER = v4(93, 184, 216, 34, 4001)

function fakeSocket (): DialedSocket {
  return {
    readable: new ReadableStream<Uint8Array>({ start () {} }),
    writable: new WritableStream<Uint8Array>(),
    remoteAddress: '93.184.216.34',
    remotePort: 4001,
    localAddress: '10.0.0.2',
    localPort: 41_234,
    setNoDelay: async () => {},
    setKeepAlive: async () => {},
    destroy: async () => {}
  }
}

function node (hooks: NodeNetHooks, dialError?: Error): { create: (family: 'ipv4' | 'ipv6') => TcpSocket, dials: Array<{ addresses: readonly string[], localPort: number | undefined }> } {
  const dials: Array<{ addresses: readonly string[], localPort: number | undefined }> = []
  const dial: Dial = async (addresses, _port, _signal, localPort) => {
    dials.push({ addresses, localPort })
    if (dialError !== undefined) throw dialError
    return fakeSocket()
  }
  const listen: Listen = async () => ({ localAddress: '127.0.0.1', localPort: API_PORT, accept: async () => await new Promise(() => {}), destroy: async () => {} })
  const lookup = async (): Promise<readonly LookupAddress[]> => []
  const net = createNodeNet(API_PORT, { dial, listen, bind: async () => { throw new Error('unused') }, lookup }, hooks)
  const interfaces = socketInterfaces(net)
  return { create: (family) => (interfaces['wasi:sockets/tcp-create-socket']?.createTcpSocket as (family: string) => TcpSocket)(family), dials }
}

async function connected (socket: TcpSocket): Promise<void> {
  socket.startConnect({}, PEER)
  await socket.subscribe().block()
  socket.finishConnect()
}

describe('a program that binds a port and then connects, on the node\'s net', () => {
  it('leaves from the port the host chose when it binds that port on the IPv4 wildcard address, while publishing', async () => {
    const { create, dials } = node({ punchPort: PUNCH, publishPort: PEERS })
    const socket = create('ipv4')
    socket.startBind({}, ANY4(PUNCH))
    socket.finishBind()
    await connected(socket)
    expect(dials).toEqual([{ addresses: ['93.184.216.34'], localPort: PUNCH }])
  })

  it.each([
    ['an IPv6 bind to the wildcard address', 'ipv6' as const, v6(PUNCH, [0, 0, 0, 0, 0, 0, 0, 0])],
    ['an IPv6 bind to a single address', 'ipv6' as const, v6(PUNCH, [0, 0, 0, 0, 0, 0, 0, 1])],
    ['an IPv4 bind to a single address', 'ipv4' as const, v4(10, 0, 0, 2, PUNCH)],
    ['an IPv4 bind to loopback', 'ipv4' as const, v4(127, 0, 0, 1, PUNCH)]
  ])('refuses %s to that port at the bind, with access-denied, and the next connect leaves from a port the system picks', async (_name, family, address) => {
    const { create, dials } = node({ punchPort: PUNCH })
    const refused = create(family)
    expect(() => { refused.startBind({}, address) }).toThrow('access-denied')
    const fresh = create('ipv4')
    await connected(fresh)
    expect(dials).toEqual([{ addresses: ['93.184.216.34'], localPort: undefined }])
  })

  it('lets the socket whose bind was refused connect itself, from a port the system picks', async () => {
    const { create, dials } = node({ punchPort: PUNCH })
    const socket = create('ipv4')
    expect(() => { socket.startBind({}, v4(10, 0, 0, 2, PUNCH)) }).toThrow('access-denied')
    await connected(socket)
    expect(dials).toEqual([{ addresses: ['93.184.216.34'], localPort: undefined }])
  })

  it('takes a bind to that port, when the host chose none, as a bind that names no source: nothing is refused, and the connect leaves from a port the system picks', async () => {
    const { create, dials } = node({ publishPort: PEERS })
    for (const [family, address] of [['ipv4', ANY4(PUNCH)], ['ipv4', v4(10, 0, 0, 2, PUNCH)], ['ipv6', v6(PUNCH, [0, 0, 0, 0, 0, 0, 0, 0])]] as const) {
      const socket = create(family)
      socket.startBind({}, address)
      socket.finishBind()
    }
    const socket = create('ipv4')
    socket.startBind({}, ANY4(PUNCH))
    socket.finishBind()
    await connected(socket)
    expect(dials).toEqual([{ addresses: ['93.184.216.34'], localPort: undefined }])
  })

  it('takes a bind to the port the node listens on, then a connect, as it always did: from a port the system picks', async () => {
    const { create, dials } = node({ punchPort: PUNCH, publishPort: PEERS })
    const socket = create('ipv4')
    socket.startBind({}, ANY4(PEERS))
    socket.finishBind()
    await connected(socket)
    expect(dials).toEqual([{ addresses: ['93.184.216.34'], localPort: undefined }])
  })

  it('reports a dial from the chosen port that finds the port in use as address-in-use, which is the answer a program that dials again without it looks for', async () => {
    const inUse = Object.assign(new Error('could not connect to 93.184.216.34:4001'), { code: 'unreachable', platformCode: 'EADDRINUSE' })
    const { create, dials } = node({ punchPort: PUNCH }, inUse)
    const socket = create('ipv4')
    socket.startBind({}, ANY4(PUNCH))
    socket.finishBind()
    socket.startConnect({}, PEER)
    await socket.subscribe().block()
    expect(() => socket.finishConnect()).toThrow('address-in-use')
    expect(dials).toEqual([{ addresses: ['93.184.216.34'], localPort: PUNCH }])
  })

  it('reports a dial from the chosen port that finds no such address here as address-not-bindable', async () => {
    const { create } = node({ punchPort: PUNCH }, Object.assign(new Error('could not connect'), { code: 'unreachable', platformCode: 'EADDRNOTAVAIL' }))
    const socket = create('ipv4')
    socket.startBind({}, ANY4(PUNCH))
    socket.finishBind()
    socket.startConnect({}, PEER)
    await socket.subscribe().block()
    expect(() => socket.finishConnect()).toThrow('address-not-bindable')
  })

  it('keeps the rule for a destination at the connect: a dial from the chosen port to a non-public address is denied, as every dial is', async () => {
    const { create, dials } = node({ punchPort: PUNCH })
    const socket = create('ipv4')
    socket.startBind({}, ANY4(PUNCH))
    socket.finishBind()
    socket.startConnect({}, v4(10, 0, 0, 7, 4001))
    await socket.subscribe().block()
    expect(() => socket.finishConnect()).toThrow('access-denied')
    expect(dials).toEqual([])
  })
})
