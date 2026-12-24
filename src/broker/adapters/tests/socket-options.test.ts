// A chosen listen address, a chosen outgoing port and a reset, against real
// loopback sockets. 127.0.0.2 needs no setup on Linux and Windows; macOS has
// only 127.0.0.1 unless the person added more, so those cases are skipped there.

import { connect, createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import { afterEach, describe, expect, it } from 'vitest'
import type { IpFamily } from '../../../contracts/index.js'
import { dialTcp, listenTcp } from '../node-adapters.js'
import { createDialTls } from '../tls-adapter.js'
import { bindUdp } from '../udp-adapter.js'
import { bindFamilies } from '../family-bind.js'
import { generateSelfSignedFixture } from './tls-adapter.test-helpers.js'

const NEVER = new AbortController().signal
const closing: Array<() => unknown> = []
afterEach(async () => { for (const close of closing.splice(0).reverse()) await close() })

async function serve (server: Server, host = '127.0.0.1'): Promise<number> {
  await new Promise<void>((resolve) => { server.listen(0, host, resolve) })
  closing.push(() => { server.close() })
  return (server.address() as AddressInfo).port
}

/** A server that reads nothing, and the connection it last accepted. */
async function deafServer (server: Server = createServer({ pauseOnConnect: true }), event = 'connection'): Promise<{ port: number, peer: () => Promise<Socket> }> {
  let accepted: (socket: Socket) => void = () => {}
  const first = new Promise<Socket>((resolve) => { accepted = resolve })
  server.on(event, (socket: Socket) => { socket.on('error', () => {}); closing.push(() => { socket.destroy() }); accepted(socket) })
  return { port: await serve(server), peer: async () => await first }
}

/** What the peer's next write meets: a reset connection says so, one closed with FIN takes it. */
async function writeFrom (peer: Socket): Promise<string> {
  return await new Promise((resolve) => { peer.write('x', (error) => { resolve((error as NodeJS.ErrnoException | null | undefined)?.code ?? 'sent') }) })
}

async function freePort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => { server.listen(0, '0.0.0.0', resolve) })
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  return port
}

async function reaches (host: string, port: number): Promise<boolean> {
  return await new Promise((resolve) => {
    const socket = connect({ host, port }, () => { socket.destroy(); resolve(true) })
    socket.on('error', () => { resolve(false) })
  })
}

const RANGE = [{ lo: 20000, hi: 60000 }]

describe.skipIf(process.platform === 'darwin')('a chosen address', () => {
  it('opens a listener there and nowhere else', async () => {
    const listener = await listenTcp(RANGE, NEVER, 'local', undefined, 'ipv4', undefined, '127.0.0.2')
    closing.push(async () => { await listener.destroy('closed') })
    expect(listener.localAddress).toBe('127.0.0.2')
    expect(await reaches('127.0.0.2', listener.localPort)).toBe(true)
    expect(await reaches('127.0.0.1', listener.localPort)).toBe(false)
  })

  it('binds a datagram socket there', async () => {
    const socket = await bindUdp(RANGE, NEVER, 'local', undefined, 'ipv4', undefined, '127.0.0.2')
    closing.push(async () => { await socket.destroy('closed') })
    expect(socket.localAddress).toBe('127.0.0.2')
  })

  it('is unreachable with EADDRNOTAVAIL when the computer does not have it', async () => {
    await expect(listenTcp(RANGE, NEVER, 'network', undefined, 'ipv4', undefined, '10.255.254.253'))
      .rejects.toMatchObject({ code: 'unreachable', platformCode: 'EADDRNOTAVAIL' })
  })
})

describe('a chosen address on a system that lets it sit beside every interface', () => {
  const bind = (platform: NodeJS.Platform, taken: ReadonlySet<string>): Promise<unknown> => bindFamilies<string>({
    ranges: [{ lo: 7000, hi: 7000 }], family: 'ipv4', scope: 'network', signal: NEVER, address: '192.168.1.20', platform,
    open: async (address) => {
      if (taken.has(address)) throw Object.assign(new Error('taken'), { code: 'EADDRINUSE' })
      return address
    },
    close: async () => {}
  })

  it('takes a port held on every interface as taken', async () => {
    await expect(bind('darwin', new Set(['0.0.0.0']))).rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
    await expect(bind('win32', new Set(['0.0.0.0']))).rejects.toMatchObject({ code: 'limit' })
    await expect(bind('darwin', new Set())).resolves.toMatchObject({ address: '192.168.1.20' })
  })

  // `listen` and `udpBind` both open through `bindFamilies`, so this holds for TCP and UDP.
  it.each(['linux', 'darwin', 'win32'] as const)('opens no address the network reaches for a local bind, not even to ask (%s)', async (platform) => {
    const opened = async (family: IpFamily, address?: string): Promise<string[]> => {
      const tried: string[] = []
      await bindFamilies<string>({
        ranges: [{ lo: 7000, hi: 7000 }], family, scope: 'local', signal: NEVER, address, platform,
        open: async (at) => { tried.push(at); return at }, close: async () => {}
      })
      return tried
    }
    expect(await opened('ipv4', '127.0.0.2')).toEqual(['127.0.0.2'])
    expect(await opened('ipv4', '127.0.0.1')).toEqual(['127.0.0.1'])
    expect(await opened('ipv6', '::1')).toEqual(['127.0.0.1', '::1'])
    expect(await opened('ipv4')).toEqual(['127.0.0.1'])
    expect(await opened('ipv6')).toEqual(['127.0.0.1', '::1'])
    expect(await opened('both')).toEqual(['127.0.0.1', '::1'])
  })

  it('leaves the question to Linux, which refuses that bind itself', async () => {
    await expect(bind('linux', new Set(['0.0.0.0']))).resolves.toMatchObject({ address: '192.168.1.20' })
  })
})

describe('a chosen outgoing port', () => {
  it('is where the connection arrives from, over IPv4 and IPv6 addresses raced together', async () => {
    const server = await deafServer()
    const localPort = await freePort()
    const dialed = await dialTcp(['::1', '127.0.0.1'], server.port, NEVER, localPort)
    closing.push(async () => { await dialed.destroy('aborted') })
    expect(dialed.localPort).toBe(localPort)
    expect((await server.peer()).remotePort).toBe(localPort)
  })

  async function from (localPort: number, port: number): Promise<void> {
    const dialed = await dialTcp(['127.0.0.1'], port, NEVER, localPort)
    closing.push(async () => { await dialed.destroy('aborted') })
  }

  it('refuses the same destination again, and a port that is listening, with EADDRINUSE', async () => {
    const server = await deafServer()
    const localPort = await freePort()
    await from(localPort, server.port)
    await expect(from(localPort, server.port)).rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })

    const heldPort = await serve(createServer(), '0.0.0.0')
    await expect(from(heldPort, server.port)).rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
  })

  // Windows gives a port one socket, and macOS is not measured.
  it.runIf(process.platform === 'linux')('serves a second destination while nothing listens on the port', async () => {
    const [first, second] = [await deafServer(), await deafServer()]
    const localPort = await freePort()
    await from(localPort, first.port)
    await from(localPort, second.port)
  })

  it('is where a secure connection arrives from too', async () => {
    const identity = generateSelfSignedFixture()
    const server = await deafServer(createTlsServer({ cert: identity.cert, key: identity.key }), 'secureConnection')
    const localPort = await freePort()
    const dialed = await createDialTls()({ host: '127.0.0.1', port: server.port, localPort }, { rejectUnauthorized: false }, NEVER)
    closing.push(async () => { await dialed.destroy('aborted') })
    expect(dialed.localPort).toBe(localPort)
    expect((await server.peer()).remotePort).toBe(localPort)

    const held = createServer()
    const heldPort = await serve(held, '0.0.0.0')
    await expect(createDialTls()({ host: '127.0.0.1', port: server.port, localPort: heldPort }, { rejectUnauthorized: false }, NEVER))
      .rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
  })
})

describe('destroying a connection whose peer has stopped reading', () => {
  async function stalledWrite (writable: WritableStream<Uint8Array>): Promise<void> {
    const writer = writable.getWriter()
    writer.write(new Uint8Array(32 * 1024 * 1024)).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 200))
  }

  it('as a reset, sends RST with the write still queued', async () => {
    const server = await deafServer()
    const dialed = await dialTcp(['127.0.0.1'], server.port, NEVER)
    const peer = await server.peer()
    await stalledWrite(dialed.writable)
    await dialed.destroy('aborted')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await writeFrom(peer)).toBe('ECONNRESET')
  })

  it('as a reset of a secure connection, sends RST on the TCP connection under it', async () => {
    const identity = generateSelfSignedFixture()
    const server = await deafServer(createTlsServer({ cert: identity.cert, key: identity.key }), 'secureConnection')
    const dialed = await createDialTls()({ host: '127.0.0.1', port: server.port }, { rejectUnauthorized: false }, NEVER)
    const peer = await server.peer()
    peer.pause()
    await stalledWrite(dialed.writable)
    await dialed.destroy('aborted')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await writeFrom(peer)).toBe('ECONNRESET')
  })
})
