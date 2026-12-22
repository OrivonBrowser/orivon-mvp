import { connect as netConnect } from 'node:net'
import type { Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { SocksClient } from 'socks'
import { ownLoopbackPortCheck } from '../../../broker/transport/own-loopback-ports.js'
import { createSocks5Provider } from '../../../broker/route/socks5.js'
import type { TcpStream, UdpChannel } from '../socks-server.js'
import { heldNodePorts, verifierPorts } from '../../verifier/loopback-port.js'
import { INTEGRATION_DIAL_BUDGET_MS, INTEGRATION_TUNNEL_TARGET, createIntegrationTunnelProvider, createIntegrationTunnels, isIntegrationTunnelTarget, isolationToken, startIntegrationTunnelServer } from '../integration-tunnel-server.js'
import type { IntegrationTunnelServer, OpenThrough } from '../integration-tunnel-server.js'

const PROFILE = new Uint8Array(32).fill(7)
const TUNNEL = 'integration:https://tor.example#tunnel'
const OTHER_TUNNEL = 'integration:https://other.example#tunnel'
const ALICE = '0123456789abcdef0123456789abcdef'
const BOB = 'fedcba9876543210fedcba9876543210'

interface Opened {
  readonly host: string
  readonly port: number
  readonly isolation: string
  readonly signal: AbortSignal
}

/** A tunnel whose far end answers every byte with the same bytes, and records what it was asked to open. */
function echoTunnel (record: Opened[], options: { readonly refuse?: boolean } = {}): OpenThrough {
  return async (host, port, isolation, signal) => {
    record.push({ host, port, isolation, signal })
    if (options.refuse === true) throw new Error('the tunnel could not open it')
    const chunks: Array<Uint8Array | null> = []
    let wake: (() => void) | undefined
    const stream: TcpStream = {
      read: async () => {
        while (chunks.length === 0) await new Promise<void>((resolve) => { wake = resolve })
        return chunks.shift() ?? null
      },
      write: async (bytes) => { chunks.push(new Uint8Array(bytes)); wake?.() },
      close: async () => { chunks.push(null); wake?.() }
    }
    return stream
  }
}

const servers: IntegrationTunnelServer[] = []
const sockets: Socket[] = []
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy()
  await Promise.all(servers.splice(0).map(async (server) => { await server.close() }))
})

async function serve (opened: Opened[], principal = TUNNEL, options: { readonly refuse?: boolean } = {}): Promise<IntegrationTunnelServer> {
  const server = await startIntegrationTunnelServer({ principal, profileSecret: PROFILE, openThrough: echoTunnel(opened, options) })
  servers.push(server)
  return server
}

async function viaServer (server: IntegrationTunnelServer, userName: string, password = server.secret, host = 'example.test', port = 443): Promise<Socket> {
  const { socket } = await SocksClient.createConnection({
    proxy: { host: '127.0.0.1', port: server.port, type: 5, userId: userName, password },
    command: 'connect',
    destination: { host, port }
  })
  sockets.push(socket)
  return socket
}

const echoed = async (socket: Socket, payload: string): Promise<string> => await new Promise<string>((resolve, reject) => {
  socket.once('data', (data: Buffer) => { resolve(data.toString('utf8')) })
  socket.once('error', reject)
  socket.resume()
  socket.write(payload)
})

describe('the token an integration is told of an identity', () => {
  it('is the same for every stream of one identity and differs between identities', () => {
    expect(isolationToken(PROFILE, TUNNEL, ALICE)).toBe(isolationToken(PROFILE, TUNNEL, ALICE))
    expect(isolationToken(PROFILE, TUNNEL, ALICE)).not.toBe(isolationToken(PROFILE, TUNNEL, BOB))
  })

  it('differs between two tunnel integrations for the same identity, and between profiles', () => {
    expect(isolationToken(PROFILE, TUNNEL, ALICE)).not.toBe(isolationToken(PROFILE, OTHER_TUNNEL, ALICE))
    expect(isolationToken(PROFILE, TUNNEL, ALICE)).not.toBe(isolationToken(new Uint8Array(32).fill(8), TUNNEL, ALICE))
  })

  it('is bounded, and holds neither the user name nor the integration', () => {
    const token = isolationToken(PROFILE, TUNNEL, ALICE)

    expect(token).toMatch(/^[0-9a-f]{32}$/)
    expect(token).not.toContain(ALICE)
    expect(token).not.toBe(ALICE)
  })
})

describe('the server of a tunnel integration', () => {
  it('carries a client that signs in with its secret, to the target it names, and hands the integration the token of its identity', async () => {
    const opened: Opened[] = []
    const server = await serve(opened)
    const socket = await viaServer(server, ALICE, undefined, 'example.test', 8443)

    expect(await echoed(socket, 'through the tunnel')).toBe('through the tunnel')
    expect(opened).toHaveLength(1)
    expect(opened[0]).toMatchObject({ host: 'example.test', port: 8443, isolation: isolationToken(PROFILE, TUNNEL, ALICE) })
  })

  it('gives one identity the same token on every stream and another identity another', async () => {
    const opened: Opened[] = []
    const server = await serve(opened)
    await viaServer(server, ALICE)
    await viaServer(server, ALICE, undefined, 'second.test')
    await viaServer(server, BOB)

    expect(opened.map((entry) => entry.isolation)).toEqual([isolationToken(PROFILE, TUNNEL, ALICE), isolationToken(PROFILE, TUNNEL, ALICE), isolationToken(PROFILE, TUNNEL, BOB)])
    expect(new Set(opened.map((entry) => entry.isolation)).size).toBe(2)
  })

  it('refuses a client that signs in with any other password, and opens nothing for it', async () => {
    const opened: Opened[] = []
    const server = await serve(opened)

    await expect(viaServer(server, ALICE, 'the password of the route\'s credentials')).rejects.toBeDefined()
    await expect(viaServer(server, ALICE, '')).rejects.toBeDefined()
    expect(opened).toEqual([])
  })

  it('refuses a client that offers no sign-in, and opens nothing for it', async () => {
    const opened: Opened[] = []
    const server = await serve(opened)
    const socket = netConnect(server.port, '127.0.0.1')
    sockets.push(socket)
    const answer = await new Promise<Buffer>((resolve) => {
      socket.once('data', resolve)
      socket.write(Buffer.from([5, 1, 0]))
    })

    expect(Array.from(answer)).toEqual([5, 0xff])
    expect(opened).toEqual([])
  })

  it('has a secret of its own at each start', async () => {
    const first = await serve([])
    const second = await serve([])

    expect(first.secret).not.toBe(second.secret)
    expect(first.secret).toMatch(/^[0-9a-f]{64}$/)
    await expect(viaServer(first, ALICE, second.secret)).rejects.toBeDefined()
  })

  it('answers a client whose stream the tunnel could not open as a failure, never as a host that does not exist: only notFound says that', async () => {
    const opened: Opened[] = []
    const server = await serve(opened, TUNNEL, { refuse: true })

    await expect(viaServer(server, ALICE)).rejects.toThrow(/ - Failure$/)
    expect(opened).toHaveLength(1)
  })

  it('answers a name the tunnel says does not exist as a host it cannot reach', async () => {
    const server = await startIntegrationTunnelServer({ principal: TUNNEL, profileSecret: PROFILE, openThrough: async () => { throw Object.assign(new Error('no such name'), { code: 'notFound' }) } })
    servers.push(server)

    await expect(viaServer(server, ALICE)).rejects.toThrow(/ - HostUnreachable$/)
  })

  it('carries datagrams through the channel the tunnel opens for the identity, out and back', async () => {
    const asked: string[] = []
    const queue: Array<{ data: Uint8Array, host: string, port: number }> = []
    let wake: (() => void) | undefined
    const channel: UdpChannel = {
      sendTo: async (host, port, data) => { queue.push({ data, host, port }); wake?.() },
      recv: async () => {
        while (queue.length === 0) await new Promise<void>((resolve) => { wake = resolve })
        return queue.shift()!
      },
      close: () => {}
    }
    const server = await startIntegrationTunnelServer({ principal: TUNNEL, profileSecret: PROFILE, openThrough: echoTunnel([]), openDatagrams: async (isolation) => { asked.push(isolation); return channel } })
    servers.push(server)
    const provider = createIntegrationTunnelProvider({ endpoint: async () => ({ port: server.port, secret: server.secret, datagrams: true }) }, ALICE)
    const udp = await provider.udp!(new AbortController().signal)
    const answered = new Promise<string>((resolve) => { udp.onDatagram((datagram) => { resolve(Buffer.from(datagram.data).toString()) }) })
    await udp.send({ host: 'dns.example', port: 53, data: Buffer.from('question') })

    expect(await answered).toBe('question')
    expect(asked).toEqual([isolationToken(PROFILE, TUNNEL, ALICE)])
    await udp.close()
  })

  it('carries no datagrams: an association is refused and nothing is opened', async () => {
    const opened: Opened[] = []
    const server = await serve(opened)

    await expect(SocksClient.createConnection({
      proxy: { host: '127.0.0.1', port: server.port, type: 5, userId: ALICE, password: server.secret },
      command: 'associate',
      destination: { host: '0.0.0.0', port: 53_000 }
    })).rejects.toBeDefined()
    expect(opened).toEqual([])
  })

  it('stops carrying when it is closed: the connection it held is gone and the port is refused', async () => {
    const server = await serve([])
    const socket = await viaServer(server, ALICE)
    const closed = new Promise<void>((resolve) => { socket.once('close', () => { resolve() }) })
    await server.close()
    servers.length = 0

    await closed
    await expect(viaServer(server, ALICE)).rejects.toBeDefined()
  })
})

describe('the route provider of an identity on the tunnel', () => {
  it('connects through the server with the identity\'s user name and the server\'s secret, as the integration\'s own token', async () => {
    const opened: Opened[] = []
    const server = await serve(opened)
    const provider = createIntegrationTunnelProvider({ endpoint: async () => ({ port: server.port, secret: server.secret }) }, ALICE)
    const socket = await provider.connect('example.test', 443, new AbortController().signal)
    sockets.push(socket)

    expect(await echoed(socket, 'hello')).toBe('hello')
    expect(opened[0]?.isolation).toBe(isolationToken(PROFILE, TUNNEL, ALICE))
  })

  it('is refused by the server when it signs in the way the route\'s default does, with a password of its own', async () => {
    const server = await serve([])
    const defaults = createSocks5Provider({ host: '127.0.0.1', port: server.port, credentials: { userId: ALICE, password: 'per-key hmac of the route' } })

    await expect(defaults.connect('example.test', 443, new AbortController().signal)).rejects.toBeDefined()
  })

  it('carries no datagrams, declares the time a connection may take, and is a refusal when the tunnel cannot run', async () => {
    const provider = createIntegrationTunnelProvider({ endpoint: async () => { throw new Error('this tunnel integration cannot run now') } }, ALICE)

    expect(provider.dialBudgetMs).toBe(INTEGRATION_DIAL_BUDGET_MS)
    const tcpOnly = createIntegrationTunnelProvider({ endpoint: async () => ({ port: 1, secret: 'x' }) }, ALICE)
    await expect(tcpOnly.udp?.(new AbortController().signal)).rejects.toMatchObject({ code: 'denied' })
    await expect(provider.udp?.(new AbortController().signal)).rejects.toMatchObject({ code: 'unreachable' })
    await expect(provider.connect('example.test', 443, new AbortController().signal)).rejects.toMatchObject({ code: 'unreachable', message: 'this tunnel integration cannot run now' })
  })

  it('stands for a target that names no address', () => {
    expect(isIntegrationTunnelTarget(INTEGRATION_TUNNEL_TARGET)).toBe(true)
    expect(isIntegrationTunnelTarget({ host: '127.0.0.1', port: 9050 })).toBe(false)
  })
})

describe('the servers of the tunnel integrations that carry something', () => {
  function manager (allowed: Set<string>, started: string[] = []) {
    const opened: Opened[] = []
    const tunnels = createIntegrationTunnels({
      profileSecret: PROFILE,
      canRun: (principal) => allowed.has(principal),
      openThrough: async (principal, host, port, isolation, signal) => {
        started.push(principal)
        return await echoTunnel(opened)(host, port, isolation, signal)
      }
    })
    return { tunnels, opened }
  }

  it('starts one server per integration at the first ask, and answers the same address and secret to every ask after', async () => {
    const { tunnels } = manager(new Set([TUNNEL]))
    const [first, second] = await Promise.all([tunnels.endpoint(TUNNEL), tunnels.endpoint(TUNNEL)])

    expect(second).toEqual(first)
    expect(await tunnels.endpoint(TUNNEL)).toEqual(first)
    expect(tunnels.running()).toEqual([TUNNEL])
    await tunnels.stopAll()
  })

  it('opens the streams of an integration for that integration only', async () => {
    const started: string[] = []
    const { tunnels } = manager(new Set([TUNNEL, OTHER_TUNNEL]), started)
    const one = await tunnels.endpoint(TUNNEL)
    const two = await tunnels.endpoint(OTHER_TUNNEL)
    const first = createIntegrationTunnelProvider({ endpoint: async () => one }, ALICE)
    const second = createIntegrationTunnelProvider({ endpoint: async () => two }, ALICE)
    sockets.push(await first.connect('a.test', 443, new AbortController().signal), await second.connect('b.test', 443, new AbortController().signal))

    expect(one.port).not.toBe(two.port)
    expect(started.sort()).toEqual([OTHER_TUNNEL, TUNNEL].sort())
    await tunnels.stopAll()
  })

  it('refuses an integration that cannot run, and starts no server for it', async () => {
    const { tunnels } = manager(new Set())

    await expect(tunnels.endpoint(TUNNEL)).rejects.toMatchObject({ code: 'unreachable' })
    expect(tunnels.running()).toEqual([])
  })

  it('stops the server of an integration, and the next ask starts a new one with another port and secret', async () => {
    const { tunnels } = manager(new Set([TUNNEL]))
    const before = await tunnels.endpoint(TUNNEL)
    const socket = await createIntegrationTunnelProvider({ endpoint: async () => before }, ALICE).connect('example.test', 443, new AbortController().signal)
    sockets.push(socket)
    const closed = new Promise<void>((resolve) => { socket.once('close', () => { resolve() }) })
    await tunnels.stop(TUNNEL)

    await closed
    expect(tunnels.running()).toEqual([])
    const after = await tunnels.endpoint(TUNNEL)
    expect(after.secret).not.toBe(before.secret)
    await tunnels.stopAll()
  })

  it('stops the servers a rule names and keeps the others', async () => {
    const { tunnels } = manager(new Set([TUNNEL, OTHER_TUNNEL]))
    await tunnels.endpoint(TUNNEL)
    await tunnels.endpoint(OTHER_TUNNEL)
    await tunnels.stopWhere((principal) => principal === OTHER_TUNNEL)

    expect(tunnels.running()).toEqual([TUNNEL])
    await tunnels.stopAll()
    expect(tunnels.running()).toEqual([])
  })
})

describe('the port a tunnel integration\'s server listens on', () => {
  const CALLER = 'https://app.example'
  const ownPort = ownLoopbackPortCheck({ verifier: verifierPorts, nodes: heldNodePorts, declared: () => [], routeFront: () => false })

  it('is one the browser holds as its own, so no app\'s loopback grant and no page is let near it', async () => {
    const tunnels = createIntegrationTunnels({
      profileSecret: PROFILE,
      canRun: () => true,
      openThrough: async (_principal, host, port, isolation, signal) => await echoTunnel([])(host, port, isolation, signal)
    })
    const one = await tunnels.endpoint(TUNNEL)
    const two = await tunnels.endpoint(OTHER_TUNNEL)

    expect(ownPort(one.port, CALLER)).toBe(true)
    expect(ownPort(two.port, CALLER)).toBe(true)
    expect(heldNodePorts().has(one.port)).toBe(true)
    expect(one.port).not.toBe(two.port)
    expect(ownPort(80, CALLER)).toBe(false)
    await tunnels.stopAll()
  })

  it('is another held port when the server starts again, and the old one is no longer held', async () => {
    const tunnels = createIntegrationTunnels({
      profileSecret: PROFILE,
      canRun: () => true,
      openThrough: async (_principal, host, port, isolation, signal) => await echoTunnel([])(host, port, isolation, signal)
    })
    const before = await tunnels.endpoint(TUNNEL)
    await tunnels.stop(TUNNEL)
    const after = await tunnels.endpoint(TUNNEL)

    expect(after.port).not.toBe(before.port)
    expect(ownPort(after.port, CALLER)).toBe(true)
    expect(ownPort(before.port, CALLER)).toBe(false)
    await tunnels.stopAll()
  })
})
