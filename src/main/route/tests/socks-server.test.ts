import { connect as netConnect, createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { createSocket } from 'node:dgram'
import { afterEach, describe, expect, it } from 'vitest'
import { SocksClient } from 'socks'
import type { Lease, TcpStream, Tunnel, UdpChannel } from '../socks-server.js'
import { Reader, startSocksServer } from '../socks-server.js'
import type { SocksServer } from '../socks-server.js'

const SECRET = 'a-secret-made-for-this-start'

interface Recorder {
  readonly tcp: string[]
  readonly udpSent: string[]
  readonly acquired: string[]
  released: number
}

/** A tunnel that connects to an echo server on this computer whatever the name, and answers a datagram with the same bytes. */
function fakeTunnel (echoPort: number, record: Recorder, options: { failConnect?: boolean, lookup?: Error } = {}): Tunnel {
  return {
    connectTcp: async (host, port) => {
      record.tcp.push(`${host}:${String(port)}`)
      if (options.lookup !== undefined) throw options.lookup
      if (options.failConnect === true) throw new Error('no route')
      const socket: Socket = netConnect(echoPort, '127.0.0.1')
      await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
      const chunks: Array<Uint8Array | null> = []
      let wake: (() => void) | undefined
      socket.on('data', (data) => { chunks.push(new Uint8Array(data)); wake?.() })
      socket.on('close', () => { chunks.push(null); wake?.() })
      const stream: TcpStream = {
        read: async () => {
          while (chunks.length === 0) await new Promise<void>((resolve) => { wake = resolve })
          return chunks.shift() ?? null
        },
        write: async (bytes) => { socket.write(bytes) },
        close: async () => { socket.end() }
      }
      return stream
    },
    bindUdp: async () => {
      const queue: Array<{ data: Uint8Array, host: string, port: number }> = []
      let wake: (() => void) | undefined
      let closed = false
      const channel: UdpChannel = {
        sendTo: async (host, port, bytes) => {
          record.udpSent.push(`${host}:${String(port)}`)
          queue.push({ data: bytes, host, port })
          wake?.()
        },
        recv: async (timeoutMs) => {
          const deadline = Date.now() + (timeoutMs ?? 60_000)
          while (queue.length === 0) {
            if (closed) throw new Error('UDP socket closed')
            if (Date.now() > deadline) throw new Error('UDP receive timed out')
            await new Promise<void>((resolve) => { wake = resolve; setTimeout(resolve, 50) })
          }
          return queue.shift() as { data: Uint8Array, host: string, port: number }
        },
        close: () => { closed = true }
      }
      return channel
    }
  }
}

let servers: Server[] = []
let socks: SocksServer | undefined

async function echoServer (): Promise<number> {
  const server = createServer((socket) => { socket.on('error', () => {}); socket.on('data', (data) => socket.write(data)) })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

async function start (acquire: (name: string) => Promise<Lease>, record: Recorder, limits: { connectTimeoutMs?: number, halfCloseGraceMs?: number } = {}): Promise<number> {
  socks = await startSocksServer(0, { secret: SECRET, ...limits, acquire: async (name) => { record.acquired.push(name); return await acquire(name) } })
  return socks.port
}

function recorder (): Recorder {
  return { tcp: [], udpSent: [], acquired: [], released: 0 }
}

function leaseOf (tunnel: Tunnel, record: Recorder): Lease {
  return { tunnel, release: () => { record.released += 1 } }
}

afterEach(async () => {
  await socks?.close()
  socks = undefined
  await Promise.all(servers.map(async (server) => await new Promise<void>((resolve) => { server.close(() => { resolve() }) })))
  servers = []
})

const proxyOf = (port: number, password = SECRET, userId = 'app-one'): { host: string, port: number, type: 5, userId: string, password: string } => ({ host: '127.0.0.1', port, type: 5, userId, password })

describe('the SOCKS5 server of a tunnel', () => {
  it('carries a CONNECT by name through the tunnel of the user name, and echoes what the destination sends', async () => {
    const record = recorder()
    const echo = await echoServer()
    const port = await start(async () => leaseOf(fakeTunnel(echo, record), record), record, { halfCloseGraceMs: 30 })
    const { socket } = await SocksClient.createConnection({ proxy: proxyOf(port), command: 'connect', destination: { host: 'service.example', port: 4242 } })
    const received = new Promise<string>((resolve) => { socket.once('data', (data) => { resolve(data.toString()) }) })
    socket.write('hello through the tunnel')
    expect(await received).toBe('hello through the tunnel')
    expect(record.tcp).toEqual(['service.example:4242'])
    expect(record.acquired).toEqual(['app-one'])
    socket.destroy()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(record.released).toBe(1)
  })

  it('carries a CONNECT to an address literal too, with the name unresolved here', async () => {
    const record = recorder()
    const echo = await echoServer()
    const port = await start(async () => leaseOf(fakeTunnel(echo, record), record), record)
    const { socket } = await SocksClient.createConnection({ proxy: proxyOf(port), command: 'connect', destination: { host: '93.184.216.34', port: 443 } })
    socket.destroy()
    expect(record.tcp).toEqual(['93.184.216.34:443'])
  })

  it('refuses a wrong secret, and never asks for a tunnel', async () => {
    const record = recorder()
    const port = await start(async () => { throw new Error('must not be asked') }, record)
    await expect(SocksClient.createConnection({ proxy: proxyOf(port, 'not-the-secret'), command: 'connect', destination: { host: 'service.example', port: 80 } })).rejects.toThrow()
    expect(record.acquired).toEqual([])
  })

  it('refuses a user name that is not one an app is given', async () => {
    const record = recorder()
    const port = await start(async () => { throw new Error('must not be asked') }, record)
    await expect(SocksClient.createConnection({ proxy: proxyOf(port, SECRET, '../etc'), command: 'connect', destination: { host: 'service.example', port: 80 } })).rejects.toThrow()
    expect(record.acquired).toEqual([])
  })

  it('offers no way in without a password: a greeting with only "no authentication" is told none is acceptable', async () => {
    const record = recorder()
    const port = await start(async () => { throw new Error('must not be asked') }, record)
    const answer = await new Promise<Buffer>((resolve) => {
      const socket = netConnect(port, '127.0.0.1', () => { socket.write(Buffer.from([5, 1, 0])) })
      socket.once('data', (data) => { resolve(data); socket.destroy() })
    })
    expect([...answer]).toEqual([5, 0xff])
  })

  it('does not support BIND', async () => {
    const record = recorder()
    const port = await start(async () => leaseOf(fakeTunnel(0, record), record), record)
    await expect(SocksClient.createConnection({ proxy: proxyOf(port), command: 'bind', destination: { host: '0.0.0.0', port: 0 } })).rejects.toThrow(/CommandNotSupported|command/i)
    expect(record.acquired).toEqual(['app-one'].slice(0, 0))
  })

  it('answers a name no resolver knows as a host it cannot reach, and gives the tunnel back', async () => {
    const record = recorder()
    const echo = await echoServer()
    const port = await start(async () => leaseOf(fakeTunnel(echo, record, { lookup: Object.assign(new Error('service.example does not exist'), { code: 'notFound' }) }), record), record)
    await expect(SocksClient.createConnection({ proxy: proxyOf(port), command: 'connect', destination: { host: 'service.example', port: 80 } })).rejects.toThrow(/ - HostUnreachable$/)
    expect(record.released).toBe(1)
  })

  it('answers every other failure of a stream as a failure, never as a host it cannot reach: only a missing name is that', async () => {
    const echo = await echoServer()
    for (const options of [{ failConnect: true }, { lookup: Object.assign(new Error('refused'), { code: 'reset' }) }, { lookup: Object.assign(new Error('the tunnel is closed'), { code: 'closed' }) }]) {
      const record = recorder()
      const port = await start(async () => leaseOf(fakeTunnel(echo, record, options), record), record)
      await expect(SocksClient.createConnection({ proxy: proxyOf(port), command: 'connect', destination: { host: 'service.example', port: 80 } })).rejects.toThrow(/ - Failure$/)
      expect(record.released).toBe(1)
      await socks?.close()
    }
  })

  it('gives up on a stream that never opens, answers that its time expired, and closes it should it open late', async () => {
    const record = recorder()
    let open: (stream: TcpStream) => void = () => {}
    const closed: string[] = []
    const hanging: Tunnel = { connectTcp: async () => await new Promise<TcpStream>((resolve) => { open = resolve }), bindUdp: async () => { throw new Error('no') } }
    const port = await start(async () => leaseOf(hanging, record), record, { connectTimeoutMs: 150 })
    await expect(SocksClient.createConnection({ proxy: proxyOf(port), command: 'connect', destination: { host: 'service.example', port: 80 } })).rejects.toThrow(/ - TTLExpired$/)
    expect(record.released).toBe(1)
    open({ read: async () => null, write: async () => {}, close: async () => { closed.push('closed') } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(closed).toEqual(['closed'])
  })

  /** Signs in and sends a request, then says it will send nothing more, as a client that gave up does; the server is half-open. */
  function askAndLeave (port: number, command: 1 | 3, afterMs: number): void {
    const text = (value: string): Buffer => Buffer.concat([Buffer.from([value.length]), Buffer.from(value)])
    const socket = netConnect(port, '127.0.0.1', () => {
      socket.write(Buffer.from([5, 1, 2]))
      socket.once('data', () => {
        socket.write(Buffer.concat([Buffer.from([1]), text('app-one'), text(SECRET)]))
        socket.once('data', () => {
          socket.write(Buffer.from([5, command, 0, 1, 127, 0, 0, 1, 0, 80]))
          if (afterMs === 0) socket.end()
          else setTimeout(() => { socket.end() }, afterMs)
        })
      })
    })
    socket.on('error', () => {})
    socket.on('data', () => {})
  }

  const LEFT = [['CONNECT', 1, 50], ['CONNECT', 1, 0], ['UDP ASSOCIATE', 3, 50], ['UDP ASSOCIATE', 3, 0]] as const

  it.each(LEFT)('gives up a %s (command %i) whose client left %i ms into its opening, and closes what opens late', async (_name, command, afterMs) => {
    const record = recorder()
    let open: () => void = () => {}
    const closed: string[] = []
    const slow: Tunnel = {
      connectTcp: async () => await new Promise<TcpStream>((resolve) => { open = () => { resolve({ read: async () => null, write: async () => {}, close: async () => { closed.push('stream') } }) } }),
      bindUdp: async () => await new Promise<UdpChannel>((resolve) => { open = () => { resolve({ sendTo: async () => {}, recv: async () => await new Promise<never>(() => {}), close: () => { closed.push('channel') } }) } })
    }
    const port = await start(async () => leaseOf(slow, record), record)
    askAndLeave(port, command, afterMs)
    await expect.poll(() => record.released, { timeout: 2000 }).toBe(1)
    open()
    await expect.poll(() => closed.length, { timeout: 2000 }).toBe(1)
    expect(record.released).toBe(1)
  })

  it.each(LEFT)('gives back the tunnel of a %s (command %i) whose client left %i ms into the wait for it', async (_name, command, afterMs) => {
    const record = recorder()
    let give: () => void = () => {}
    const port = await start(async () => await new Promise<Lease>((resolve) => { give = () => { resolve(leaseOf(fakeTunnel(1, record), record)) } }), record)
    askAndLeave(port, command, afterMs)
    await new Promise((resolve) => setTimeout(resolve, 300))
    give()
    await expect.poll(() => record.released, { timeout: 2000 }).toBe(1)
    expect(record.tcp).toEqual([])
  })

  it('keeps reading after the client has sent all it will, because some tunnels cannot half-close, and closes the stream once the grace is over', async () => {
    const record = recorder()
    const echo = await echoServer()
    const closes: string[] = []
    const inner = fakeTunnel(echo, record)
    const tunnel: Tunnel = { ...inner, connectTcp: async (host, port) => { const stream = await inner.connectTcp(host, port); return { ...stream, close: async () => { closes.push('close'); await stream.close() } } } }
    const port = await start(async () => leaseOf(tunnel, record), record, { halfCloseGraceMs: 200 })
    const { socket } = await SocksClient.createConnection({ proxy: proxyOf(port), command: 'connect', destination: { host: 'service.example', port: 80 } })
    const received: Buffer[] = []
    socket.on('data', (data) => received.push(data))
    socket.end('request')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(Buffer.concat(received).toString(), 'the answer still comes after the client\'s end').toBe('request')
    expect(closes, 'the end of the client was not passed on at once').toEqual([])
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(closes).toEqual(['close'])
    expect(record.released).toBe(1)
  })

  it.each([['has sent all it will', true], ['is still open', false]] as const)('delivers the whole body to a client that takes it slowly and %s, after the far end has closed', async (_how, ends) => {
    const record = recorder()
    const body = Buffer.alloc(8 * 1024 * 1024, 7)
    let at = 0
    const tunnel: Tunnel = {
      ...fakeTunnel(0, record),
      connectTcp: async () => ({
        read: async () => at >= body.length ? null : new Uint8Array(body.subarray(at, at += 16 * 1024)),
        write: async () => {},
        close: async () => {}
      })
    }
    const port = await start(async () => leaseOf(tunnel, record), record, { halfCloseGraceMs: 40 })
    const socket = await connected(port)
    if (ends) socket.end()
    await new Promise((resolve) => setTimeout(resolve, 300))
    let received = 0
    const over = new Promise<void>((resolve) => { socket.on('close', () => { resolve() }) })
    socket.on('data', (data) => { received += data.length })
    socket.on('end', () => { socket.end() })
    socket.resume()
    await over
    expect(received).toBe(body.length)
    // The tunnel is kept while the client may still send, and given back once it has ended.
    await expect.poll(() => record.released).toBe(1)
  })

  /** A raw client through the handshake and a CONNECT, left paused: nothing of the body is taken until the test takes it. */
  async function connected (port: number): Promise<Socket> {
    const text = (value: string): Buffer => Buffer.concat([Buffer.from([value.length]), Buffer.from(value)])
    const socket = netConnect({ port, host: '127.0.0.1', allowHalfOpen: true })
    const answer = async (bytes: Buffer, length: number): Promise<void> => {
      socket.write(bytes)
      while (socket.read(length) === null) await new Promise<void>((resolve) => { socket.once('readable', () => { resolve() }) })
    }
    await answer(Buffer.from([5, 1, 2]), 2)
    await answer(Buffer.concat([Buffer.from([1]), text('app-one'), text(SECRET)]), 2)
    await answer(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, 0, 80]), 10)
    return socket
  }

  /** A stream whose far end says `hello` and ends at once; `write` is what the tunnel does with what is written after that. */
  function endingTunnel (record: Recorder, closes: string[], write: (bytes: Uint8Array) => Promise<void>): Tunnel {
    const chunks: Array<Uint8Array | null> = [new Uint8Array(Buffer.from('hello')), null]
    return { ...fakeTunnel(0, record), connectTcp: async () => ({ read: async () => chunks.shift() ?? null, write, close: async () => { closes.push('close') } }) }
  }

  it('goes on carrying what the client sends once the far end has ended, until the client ends too', async () => {
    const record = recorder()
    const closes: string[] = []
    let heard = ''
    const port = await start(async () => leaseOf(endingTunnel(record, closes, async (bytes) => { heard += Buffer.from(bytes).toString() }), record), record)
    const socket = await connected(port)
    let received = ''
    socket.on('data', (data) => { received += String(data) })
    await new Promise<void>((resolve) => { socket.once('end', resolve) })
    expect(received).toBe('hello')
    socket.write('after ')
    await expect.poll(() => heard).toBe('after ')
    expect(closes, 'the stream is kept for the client').toEqual([])
    socket.end('your end')
    await expect.poll(() => closes.length).toBe(1)
    expect(heard).toBe('after your end')
    expect(record.released).toBe(1)
  })

  it('resets the client whose bytes the tunnel no longer takes, instead of taking them for nothing', async () => {
    const record = recorder()
    const closes: string[] = []
    const port = await start(async () => leaseOf(endingTunnel(record, closes, async () => { throw new Error('closed') }), record), record)
    const socket = await connected(port)
    let received = ''
    socket.on('data', (data) => { received += String(data) })
    await new Promise<void>((resolve) => { socket.once('end', resolve) })
    const failed = new Promise<string>((resolve) => { socket.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) }) })
    // A client that has read the end hears of a reset with its next write.
    const writing = setInterval(() => { socket.write('after your end') }, 20)
    expect(await failed).toMatch(/^(ECONNRESET|EPIPE)$/)
    clearInterval(writing)
    expect(received).toBe('hello')
    expect(closes).toEqual(['close'])
    expect(record.released).toBe(1)
  })

  it('drops a connection whose handshake ends without an answer, so it holds no slot', async () => {
    const record = recorder()
    const port = await start(async () => { throw new Error('must not be asked') }, record)
    const closed = await new Promise<boolean>((resolve) => {
      const socket = netConnect(port, '127.0.0.1', () => { socket.write(Buffer.from([4, 1, 0])) })
      socket.on('close', () => { resolve(true) })
      socket.on('error', () => {})
      setTimeout(() => { resolve(false) }, 4_000)
    })
    expect(closed).toBe(true)
  })

  it('closes the connection of a tunnel that did not come up', async () => {
    const record = recorder()
    const port = await start(async () => { throw new Error('the tunnel did not come up') }, record)
    await expect(SocksClient.createConnection({ proxy: proxyOf(port), command: 'connect', destination: { host: 'service.example', port: 80 } })).rejects.toThrow()
  })

  /** Binds a datagram socket first, as a client must, and declares its port in the request. */
  async function associateFrom (port: number, declared?: number): Promise<{ socket: Socket, udp: ReturnType<typeof createSocket>, relayPort: number }> {
    const udp = createSocket('udp4')
    await new Promise<void>((resolve) => { udp.bind(0, '127.0.0.1', resolve) })
    const client = new SocksClient({ proxy: proxyOf(port), command: 'associate', destination: { host: '127.0.0.1', port: declared ?? udp.address().port } })
    try {
      const { socket, remoteHost } = await new Promise<{ socket: Socket, remoteHost?: { host: string, port: number } }>((resolve, reject) => {
        client.once('established', resolve)
        client.once('error', reject)
        client.connect()
      })
      return { socket, udp, relayPort: remoteHost?.port ?? 0 }
    } catch (error) {
      udp.close()
      throw error
    }
  }

  it('carries UDP ASSOCIATE through the tunnel, the relay being on loopback and the datagrams only the declared port\'s', async () => {
    const record = recorder()
    const port = await start(async () => leaseOf(fakeTunnel(0, record), record), record)
    const { socket, udp, relayPort } = await associateFrom(port)
    const answer = new Promise<{ host: string, port: number, data: string }>((resolve) => {
      udp.once('message', (message) => {
        const frame = SocksClient.parseUDPFrame(message)
        resolve({ host: frame.remoteHost.host, port: frame.remoteHost.port, data: frame.data.toString() })
      })
    })
    udp.send(SocksClient.createUDPFrame({ remoteHost: { host: 'dns.example', port: 53 }, data: Buffer.from('query') }), relayPort, '127.0.0.1')
    expect(await answer).toEqual({ host: 'dns.example', port: 53, data: 'query' })
    expect(record.udpSent).toEqual(['dns.example:53'])

    socket.destroy()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(record.released).toBe(1)
    udp.close()
  })

  it('takes no datagram from a program that is not at the declared port, even one that sends before the client does', async () => {
    const record = recorder()
    const port = await start(async () => leaseOf(fakeTunnel(0, record), record), record)
    const { socket, udp, relayPort } = await associateFrom(port)

    const stranger = createSocket('udp4')
    await new Promise<void>((resolve) => { stranger.bind(0, '127.0.0.1', resolve) })
    const strangerHeard: Buffer[] = []
    stranger.on('message', (message) => { strangerHeard.push(message) })
    stranger.send(SocksClient.createUDPFrame({ remoteHost: { host: 'other.example', port: 53 }, data: Buffer.from('x') }), relayPort, '127.0.0.1')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(record.udpSent).toEqual([])

    udp.send(SocksClient.createUDPFrame({ remoteHost: { host: 'dns.example', port: 53 }, data: Buffer.from('query') }), relayPort, '127.0.0.1')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(record.udpSent).toEqual(['dns.example:53'])
    expect(strangerHeard, 'and is never answered').toEqual([])

    socket.destroy()
    udp.close()
    stranger.close()
  })

  it('refuses an ASSOCIATE that declares no port, and never asks for a tunnel for it', async () => {
    const record = recorder()
    const port = await start(async () => { throw new Error('must not be asked') }, record)
    await expect(associateFrom(port, 0)).rejects.toThrow(/NotAllowed/i)
    expect(record.acquired).toEqual([])
  })

  it('reads no more than a few kilobytes ahead of what it is asked for, leaving the rest of what a client sends in the kernel', async () => {
    const accepted = new Promise<Socket>((resolve) => {
      const server = createServer((socket) => { resolve(socket) })
      servers.push(server)
      server.listen(0, '127.0.0.1', () => {
        const sender = netConnect((server.address() as AddressInfo).port, '127.0.0.1')
        sender.on('error', () => {})
        const chunk = Buffer.alloc(64 * 1024, 0x41)
        for (let i = 0; i < 64; i += 1) sender.write(chunk)
        servers.push({ close: (done?: () => void) => { sender.destroy(); done?.() } } as unknown as Server)
      })
    })
    const server = await accepted
    const reader = new Reader(server)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(server.bytesRead, 'of four megabytes sent, only what fits before it pauses was read').toBeLessThan(200_000)
    expect(server.isPaused()).toBe(true)
    // Asking for bytes lets it go on.
    expect((await reader.read(4)).length).toBe(4)
    server.destroy()
  })

  it('serves a client with the secret while many connections that never sign in are held open, the oldest of them making room', async () => {
    const record = recorder()
    const echo = await echoServer()
    const port = await start(async () => leaseOf(fakeTunnel(echo, record), record), record, { halfCloseGraceMs: 30 })
    const idle = Array.from({ length: 64 }, () => { const one = netConnect(port, '127.0.0.1'); one.on('error', () => {}); return one })
    await new Promise((resolve) => setTimeout(resolve, 100))
    // Every one of them is still open and silent; the client that signs in is served all the same.
    const { socket } = await SocksClient.createConnection({ proxy: proxyOf(port), command: 'connect', destination: { host: 'service.example', port: 4242 } })
    socket.destroy()
    expect(record.tcp).toEqual(['service.example:4242'])
    for (const one of idle) one.destroy()
  })
})
