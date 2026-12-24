// A routed socket's DNS question where the route opens no datagram channel: it is asked of the same address over one of the route's own streams, and nothing else changes. The tunnels are the real
// providers against the SOCKS5 fixture and a tunnel integration's server; the name server is a stand-in on loopback the tunnel is pointed at.

import { connect as netConnect, createServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createIntegrationTunnelProvider, startIntegrationTunnelServer } from '../../main/route/integration-tunnel-server.js'
import { LIMITS } from '../../contracts/index.js'
import type { Datagram } from '../../contracts/index.js'
import { ANSWER_TIMEOUT_MS } from '../route/dns-questions.js'
import type { Route, RouteProvider } from '../route/provider.js'
import { createSocks5Provider } from '../route/socks5.js'
import { startSocks5Fixture } from '../route/tests/socks5-fixture.test-helpers.js'
import type { Socks5FixtureOptions } from '../route/tests/socks5-fixture.test-helpers.js'
import { APP, okUdpSocket } from './index.test-helpers.js'
import { datagramTo, recordedRoute, registerAndGrant, routedBroker } from './net-route.test-helpers.js'

const SEND = ['1.1.1.1:53', '1.1.1.1:5300', '10.0.0.1:53', 'dns.example.com:53'] as const
const ID = [0xab, 0xcd]
const QUESTION = [...ID, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 7]

const closers: Array<() => unknown> = []
afterEach(async () => {
  vi.useRealTimers()
  for (const close of closers.splice(0).reverse()) await close()
})

/** An answer under `id`, as the bytes of one DNS message over TCP: two of length, then the message. */
function framed (id: readonly number[], length = 12): Buffer {
  const message = Buffer.alloc(length)
  message.set([...id, 0x81, 0x80])
  const prefix = Buffer.alloc(2)
  prefix.writeUInt16BE(length)
  return Buffer.concat([prefix, message])
}

/** A name server on loopback that does `reply` once a question is whole, and keeps what it was asked and which streams ended. */
async function nameServer (reply: (socket: Socket, id: number[]) => void = (socket, id) => { socket.write(framed(id)) }) {
  const asked: Buffer[] = []
  const state = { open: 0, seen: 0 }
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    state.open += 1
    state.seen += 1
    sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => { state.open -= 1; sockets.delete(socket) })
    let held = Buffer.alloc(0)
    socket.on('data', (chunk: Buffer) => {
      held = Buffer.concat([held, chunk])
      if (held.length < 2 || held.length < held.readUInt16BE(0) + 2) return
      asked.push(held.subarray(2))
      reply(socket, [...held.subarray(2, 4)])
      held = Buffer.alloc(0)
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  closers.push(() => { for (const socket of sockets) socket.destroy(); server.close() })
  return { port: (server.address() as AddressInfo).port, asked, state }
}

async function tcpOnlyProxy (port: number, options: Socks5FixtureOptions = {}) {
  const fixture = await startSocks5Fixture({ noUdp: true, refuseUnmapped: true, names: { '1.1.1.1:53': { host: '127.0.0.1', port } }, ...options })
  closers.push(async () => { await fixture.close() })
  return { fixture, provider: createSocks5Provider({ host: fixture.host, port: fixture.port }) }
}

/** A socket of a routed app over `route`, with every way out of this computer watched. */
async function routedSocket (route: Route) {
  const deps = { dial: vi.fn(), resolve: vi.fn(async (): Promise<readonly string[]> => { throw new Error('resolved locally') }), proxyConfigured: vi.fn(async () => true) }
  const rawSend = vi.fn(async () => ({ sent: true } as const))
  const broker = routedBroker(route, { ...deps, bind: async () => okUdpSocket({ send: rawSend }) })
  await registerAndGrant(broker, { net: { udp: { bind: { local: ['40000-40010'] }, send: [...SEND] } } }, [['udp.bind.local', ['40000-40010']], ['udp.send', SEND]])
  const socket = await broker.net.udpBind(APP, { port: 40005 })
  closers.push(async () => { await socket.close() })
  const received: Datagram[] = []
  const reader = socket.readable.getReader()
  const pump = async (): Promise<void> => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      received.push(value)
    }
  }
  pump().catch(() => {})
  const nothingLeftDirectly = (): void => {
    expect(rawSend).not.toHaveBeenCalled()
    expect(deps.dial).not.toHaveBeenCalled()
    expect(deps.resolve).not.toHaveBeenCalled()
  }
  return { broker, socket, received, nothingLeftDirectly }
}

const ask = (socket: { send: (datagram: Datagram) => Promise<unknown> }, bytes = QUESTION, address = '1.1.1.1', port = 53) => socket.send(datagramTo(address, port, bytes))
const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 150) }) }

describe('a DNS question through a route that opens no datagram channel', () => {
  it('is asked over TCP of the address it named, and answered as a datagram from there under its id, through a SOCKS5 proxy without UDP', async () => {
    const server = await nameServer()
    const { fixture, provider } = await tcpOnlyProxy(server.port)
    const { socket, received, nothingLeftDirectly } = await routedSocket({ provider })

    await expect(ask(socket)).resolves.toEqual({ sent: true })
    await vi.waitFor(() => { expect(received).toHaveLength(1) })

    expect(received[0]).toMatchObject({ address: '1.1.1.1', port: 53, family: 'IPv4' })
    expect([...(received[0]?.data.subarray(0, 4) ?? [])]).toEqual([...ID, 0x81, 0x80])
    expect([...(server.asked[0] ?? [])]).toEqual(QUESTION)
    expect(fixture.requests.map((r) => [r.command, r.destination, r.port])).toEqual([['connect', '1.1.1.1', 53]])
    await vi.waitFor(() => { expect(server.state.open).toBe(0) })
    nothingLeftDirectly()
  })

  it('is asked the same way through a tunnel integration that carries no datagrams', async () => {
    const server = await nameServer()
    const opened: string[] = []
    const tunnel = await startIntegrationTunnelServer({
      principal: 'p' as never,
      profileSecret: new Uint8Array(32),
      openThrough: async (host, port) => {
        opened.push(`${host}:${String(port)}`)
        const stream = netConnect({ host: '127.0.0.1', port: server.port })
        const chunks = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>
        return { read: async () => { const { done, value } = await chunks.next(); return done === true ? null : new Uint8Array(value) }, write: async (data) => { stream.write(data) }, close: async () => { stream.destroy() } }
      }
    })
    closers.push(async () => { await tunnel.close() })
    const provider = createIntegrationTunnelProvider({ endpoint: async () => ({ port: tunnel.port, secret: tunnel.secret }) }, 'a'.repeat(32))
    const { socket, received, nothingLeftDirectly } = await routedSocket({ provider })

    await expect(ask(socket)).resolves.toEqual({ sent: true })
    await vi.waitFor(() => { expect(received).toHaveLength(1) })
    expect(opened).toEqual(['1.1.1.1:53'])
    nothingLeftDirectly()
  })

  it('gets no answer and leaves by no other way when the tunnel refuses the stream', async () => {
    const server = await nameServer()
    const { fixture, provider } = await tcpOnlyProxy(server.port, { connectReply: 2 })
    const { socket, received, nothingLeftDirectly } = await routedSocket({ provider })

    await expect(ask(socket)).resolves.toEqual({ sent: true })
    await vi.waitFor(() => { expect(fixture.requests).toHaveLength(1) })
    await settle()

    expect(received).toEqual([])
    expect(server.state.seen).toBe(0)
    nothingLeftDirectly()
  })

  it('refuses every other datagram as before: another port, a private address, a name', async () => {
    const server = await nameServer()
    const { fixture, provider } = await tcpOnlyProxy(server.port)
    const { socket, nothingLeftDirectly } = await routedSocket({ provider })

    for (const [address, port] of [['1.1.1.1', 5300], ['10.0.0.1', 53], ['dns.example.com', 53]] as const) {
      await expect(ask(socket, QUESTION, address, port)).resolves.toEqual({ sent: false, code: 'unreachable' })
    }
    const bare = recordedRoute({ udp: null })
    const other = await routedSocket(bare.route)
    await expect(ask(other.socket, QUESTION, '1.1.1.1', 5300)).resolves.toEqual({ sent: false, code: 'denied' })
    expect(fixture.requests).toEqual([])
    expect(bare.connects).toEqual([])
    nothingLeftDirectly()
  })

  it('does not wait for another refused channel on the same route, while any other datagram still asks for one', async () => {
    const server = await nameServer()
    const opener = vi.fn(async (): Promise<never> => { throw new Error('command not supported') })
    const route = recordedRoute({ udp: opener, target: server.port })
    const { socket, received } = await routedSocket(route.route)

    await ask(socket)
    await ask(socket)
    await vi.waitFor(() => { expect(received).toHaveLength(2) })
    expect(opener).toHaveBeenCalledTimes(1)
    await expect(ask(socket, QUESTION, '1.1.1.1', 5300)).resolves.toEqual({ sent: false, code: 'unreachable' })
    expect(opener).toHaveBeenCalledTimes(2)
  })

  it('leaves a route that opens its channel alone', async () => {
    const sent: unknown[] = []
    const route = recordedRoute({ udp: { send: vi.fn(async (datagram) => { sent.push(datagram) }), onDatagram: () => {}, onClose: () => {}, close: async () => {}, arrive: () => {} } as never })
    const { socket } = await routedSocket(route.route)

    await expect(ask(socket)).resolves.toEqual({ sent: true })
    expect(sent).toHaveLength(1)
    expect(route.connects).toEqual([])
  })
})

describe('the answer over the stream', () => {
  async function answeredBy (reply: (socket: Socket, id: number[]) => void) {
    const server = await nameServer(reply)
    const route = recordedRoute({ udp: null, target: server.port })
    const run = await routedSocket(route.route)
    await ask(run.socket)
    await vi.waitFor(() => { expect(server.asked).toHaveLength(1) })
    await settle()
    return { ...run, server }
  }

  it('is dropped under another transaction id', async () => {
    const { received, server } = await answeredBy((socket) => { socket.write(framed([9, 9])) })
    expect(received).toEqual([])
    expect(server.state.open).toBe(0)
  })

  it('is one datagram however many the server sends, and whole however it arrives', async () => {
    const two = await answeredBy((socket, id) => { socket.write(Buffer.concat([framed(id), framed(id)])) })
    expect(two.received).toHaveLength(1)
    const split = await answeredBy((socket, id) => { const bytes = framed(id, 40); socket.write(bytes.subarray(0, 1)); setTimeout(() => { socket.write(bytes.subarray(1)) }, 20) })
    expect(split.received[0]?.data).toHaveLength(40)
  })

  it('is nothing from a server that closes before it is whole, or sends more than a datagram holds', async () => {
    const early = await answeredBy((socket, id) => { socket.end(framed(id, 40).subarray(0, 20)) })
    expect(early.received).toEqual([])
    const long = await answeredBy((socket, id) => { socket.write(framed(id, LIMITS.maxDatagramBytes + 1)) })
    expect(long.received).toEqual([])
    expect(long.server.state.open).toBe(0)
  })

  it('is never asked for once `udp.send` was withdrawn while the stream was opening', async () => {
    const server = await nameServer()
    let release: () => void = () => {}
    const slow: RouteProvider = {
      connect: async () => await new Promise<Socket>((resolve) => { release = () => { const socket = netConnect({ host: '127.0.0.1', port: server.port }, () => { resolve(socket) }) } })
    }
    const { broker, socket, received } = await routedSocket({ provider: slow })
    const grant = await broker.grant(APP, 'udp.send', SEND)

    await expect(ask(socket)).resolves.toEqual({ sent: true })
    await broker.revoke(APP, grant.id)
    release()
    await vi.waitFor(() => { expect(server.state).toEqual({ open: 0, seen: 1 }) })
    await settle()

    expect(server.asked).toEqual([])
    expect(received).toEqual([])
  })

  it('has the route\'s own time to open its stream and ten seconds from then, and no stream outlives the socket', async () => {
    const server = await nameServer(() => {})
    let release: () => void = () => {}
    const slow: RouteProvider = {
      dialBudgetMs: 60_000,
      connect: async () => await new Promise<Socket>((resolve) => { release = () => { const socket = netConnect({ host: '127.0.0.1', port: server.port }, () => { resolve(socket) }) } })
    }
    const { socket } = await routedSocket({ provider: slow })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await ask(socket)
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS * 3)
    release()
    await vi.waitFor(() => { expect(server.asked).toHaveLength(1) })
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS - 1)
    expect(server.state.open).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => { expect(server.state.open).toBe(0) })

    await ask(socket)
    release()
    await vi.waitFor(() => { expect(server.asked).toHaveLength(2) })
    await socket.close()
    await vi.waitFor(() => { expect(server.state.open).toBe(0) })
  })
})
