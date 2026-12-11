import { describe, expect, it } from 'vitest'
import { WasiTerminated } from '@orivon/shim/wasi/termination.js'
import type { Datagram, LookupAddress, SendRefusal, TcpServer, TcpSocket, UdpSocket } from '../../../../contracts/index.js'
import { SWARM_API_PORT, SWARM_P2P_PORT } from '../declaration.js'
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
