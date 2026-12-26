import { describe, expect, it } from 'vitest'
import { WasiTerminated } from 'orivon-shim/wasi/termination.js'
import type { Datagram, LookupAddress, SendRefusal, TcpServer, TcpSocket, UdpSocket } from '../../../../contracts/index.js'
import { checkConnect } from '../../../../broker/policy/connect.js'
import { SWARM_API_PORT, SWARM_NODE_DECLARATION, SWARM_P2P_PORT, SWARM_RESOLVERS } from '../declaration.js'
import { swarmNodeNet } from '../page-net.js'
import type { PageNet } from '../page-net.js'

function ending (): { closed: Promise<void>, close: () => Promise<void>, closes: () => number } {
  let end: () => void = () => {}
  const closed = new Promise<void>((resolve) => { end = resolve })
  let closes = 0
  return { closed, closes: () => closes, close: async () => { closes += 1; end() } }
}

function socket (): TcpSocket & { closes: () => number } {
  const base = ending()
  return { id: 'tcp', closed: base.closed, close: base.close, closes: base.closes, readable: new ReadableStream<Uint8Array>(), writable: new WritableStream<Uint8Array>(), remoteAddress: '1.1.1.1', remotePort: 1, localAddress: '10.0.0.2', localPort: 2, setNoDelay: async () => {}, setKeepAlive: async () => {} }
}

function server (): TcpServer {
  const base = ending()
  return { id: 'server', closed: base.closed, close: base.close, localAddress: '127.0.0.1', localPort: SWARM_API_PORT, connections: new ReadableStream<TcpSocket>() }
}

function datagrams (received: readonly Datagram[]): UdpSocket & { sent: Datagram[] } {
  const base = ending()
  const sent: Datagram[] = []
  return {
    id: 'udp', closed: base.closed, close: base.close, sent,
    readable: new ReadableStream<Datagram>({ start (controller) { for (const datagram of received) controller.enqueue(datagram); controller.close() } }),
    writable: new WritableStream<Datagram>({ write (datagram) { sent.push(datagram) } }),
    localAddress: '0.0.0.0', localPort: 50_000, droppedInbound: 0, droppedOutbound: 0, refusals: new ReadableStream<SendRefusal>()
  }
}

const rig = (received: readonly Datagram[] = []): { net: PageNet, sockets: Array<TcpSocket & { closes: () => number }>, udp: Array<UdpSocket & { sent: Datagram[] }> } => {
  const sockets: Array<TcpSocket & { closes: () => number }> = []
  const udp: Array<UdpSocket & { sent: Datagram[] }> = []
  return {
    sockets,
    udp,
    net: {
      connect: async () => { const one = socket(); sockets.push(one); return one },
      listen: async () => server(),
      udpBind: async () => { const one = datagrams(received); udp.push(one); return one },
      lookup: async () => Array.from({ length: 100 }, (_, index): LookupAddress => ({ address: `8.8.8.${String(index)}`, family: 'IPv4' }))
    }
  }
}

const code = async (work: Promise<unknown>): Promise<unknown> => await work.then(() => undefined, (error: { code?: unknown }) => error.code)

describe('the node\'s sockets over the page\'s net', () => {
  it('dials public addresses only: the node\'s peers are never put to the person as a question about this computer or the home network', async () => {
    const world = rig()
    const { net } = swarmNodeNet(world.net)
    for (const host of ['127.0.0.1', '192.168.1.10', '10.0.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1', 'localhost']) {
      expect([host, await code(net.connect({ host, port: 1633 }))]).toEqual([host, 'denied'])
    }
    expect(world.sockets).toHaveLength(0)
    await net.connect({ host: '1.1.1.1', port: 1634 })
    await net.connect({ host: '2606:4700:4700::1111', port: 1634 })
    expect(world.sockets).toHaveLength(2)
  })

  it('refuses a listener past four, a lookup answers at most 64 addresses, and a connect past the limit is refused `limit`', async () => {
    const { net } = swarmNodeNet(rig().net, { sockets: 2, accepted: 128, listeners: 4, answers: 64 })
    expect((await net.lookup({ hostname: 'bootnode.example' })).length).toBe(64)
    await net.connect({ host: '1.1.1.1', port: 1 })
    await net.connect({ host: '1.1.1.2', port: 1 })
    expect(await code(net.connect({ host: '1.1.1.3', port: 1 }))).toBe('limit')
    for (let index = 0; index < 4; index += 1) await net.listen({ port: SWARM_API_PORT })
    expect(await code(net.listen({ port: SWARM_P2P_PORT }))).toBe('limit')
  })

  it('drops a datagram to or from anything but a public resolver\'s port 53, and sends the others as the address that was checked', async () => {
    const answer: Datagram = { address: '8.8.8.8', port: 53, data: new Uint8Array([1]), family: 'IPv4' }
    const stranger: Datagram = { address: '8.8.4.4', port: 4000, data: new Uint8Array([2]), family: 'IPv4' }
    const parts = rig([stranger, answer])
    const { net } = swarmNodeNet(parts.net)
    const socketOf = await net.udpBind({ port: 0 })
    const writer = socketOf.writable.getWriter()
    await writer.write({ address: '8.8.8.8', port: 53, data: new Uint8Array([3]), family: 'IPv4' })
    await writer.write({ address: '10.0.0.1', port: 53, data: new Uint8Array([4]), family: 'IPv4' })
    await writer.write({ address: '8.8.8.8', port: 443, data: new Uint8Array([5]), family: 'IPv4' })
    expect(parts.udp[0]?.sent.map((datagram) => datagram.data[0])).toEqual([3])
    const reader = socketOf.readable.getReader()
    expect((await reader.read()).value).toEqual(answer)
    expect((await reader.read()).done).toBe(true)
    expect(socketOf.droppedInbound).toBe(1)
    expect(socketOf.droppedOutbound).toBe(2)
  })

  it('reaches each declared resolver at port 53 through the grants, and no other public address at that port, which only the grants refuse', async () => {
    const send = SWARM_NODE_DECLARATION.capabilities?.net?.udp?.send ?? []
    const noNames = async (): Promise<readonly string[]> => { throw new Error('a literal address is never resolved') }
    /** The broker's send of a datagram: the grant's patterns decide it one datagram at a time (`authorisedSend` over `checkConnect`), and a refused datagram is dropped. */
    const wire = (patterns: readonly string[]): { net: PageNet, onTheWire: () => string[] } => {
      const sent: string[] = []
      const bound = datagrams([])
      const granted: UdpSocket = { ...bound, writable: new WritableStream<Datagram>({ async write (datagram) { if ((await checkConnect(patterns, datagram.address, datagram.port, noNames)).allowed) sent.push(`${datagram.address}:${String(datagram.port)}`) } }) }
      return { net: { ...rig().net, udpBind: async () => granted }, onTheWire: () => sent }
    }
    const lookups = async (patterns: readonly string[]): Promise<string[]> => {
      const { net, onTheWire } = wire(patterns)
      const socketOf = await swarmNodeNet(net).net.udpBind({ port: 0 })
      const writer = socketOf.writable.getWriter()
      for (const address of [...SWARM_RESOLVERS, '8.8.8.8', '9.9.9.9']) await writer.write({ address, port: 53, data: new Uint8Array([1]), family: 'IPv4' })
      return onTheWire()
    }
    expect(await lookups(send)).toEqual(['1.1.1.1:53', '1.0.0.1:53'])
    // The wildcard alone: the node's own rule lets each datagram pass, and the grant drops every one.
    expect(await lookups(['*:*'])).toEqual([])
  })

  it('on stop closes what is open and ends the node at its next call', async () => {
    const parts = rig()
    const stoppable = swarmNodeNet(parts.net)
    await stoppable.net.connect({ host: '1.1.1.1', port: 1 })
    await stoppable.stop()
    expect(parts.sockets[0]?.closes()).toBe(1)
    await expect(stoppable.net.connect({ host: '1.1.1.1', port: 1 })).rejects.toBeInstanceOf(WasiTerminated)
    await expect(stoppable.net.lookup({ hostname: 'x.example' })).rejects.toBeInstanceOf(WasiTerminated)
    await expect(stoppable.net.listen({ port: SWARM_API_PORT })).rejects.toBeInstanceOf(WasiTerminated)
  })
})
