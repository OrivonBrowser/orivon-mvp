// What a listener does with its credentials once it has them, and what it leaves behind when its server fails. Both
// need a look at objects the adapters keep to themselves (the `tls.Server` and the bound `net.Server`), so each is
// recorded as it is created by wrapping the real constructor: the real server and real handshakes are still what run.

import { connect as netConnect, createServer as createTcpServer } from 'node:net'
import type { AddressInfo, Server as NetServer, Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import type { Server as TlsServer } from 'node:tls'
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { generateClientCertFixture, generateTlsFixture } from './tls-adapter.test-helpers.js'
import type { ClientCertFixture, TlsFixture } from './tls-adapter.test-helpers.js'
import type { ListenedServer } from '../../broker-contracts.js'
import type { ListenedSecureServer, SecureListenTls } from '../../secure-listen-contracts.js'

const made = vi.hoisted(() => ({
  tls: [] as Array<{ options: Record<string, unknown>, server: unknown }>,
  net: [] as unknown[],
  connects: [] as Array<Record<string, unknown>>
}))

vi.mock('node:tls', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:tls')>()
  const createServer = (options: Record<string, unknown>, ...rest: unknown[]): unknown => {
    const server = (actual.createServer as (...a: unknown[]) => unknown)(options, ...rest)
    made.tls.push({ options, server })
    return server
  }
  const connect = (options: Record<string, unknown>, ...rest: unknown[]): unknown => {
    made.connects.push(options)
    return (actual.connect as (...a: unknown[]) => unknown)(options, ...rest)
  }
  return { ...actual, default: { ...actual, createServer, connect }, createServer, connect }
})

vi.mock('node:net', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:net')>()
  const createServer = (...args: unknown[]): unknown => {
    const server = (actual.createServer as (...a: unknown[]) => unknown)(...args)
    made.net.push(server)
    return server
  }
  return { ...actual, default: { ...actual, createServer }, createServer }
})

const { createListenSecure, createServerFor } = await import('../tls-listen-adapter.js')
const { listenTcp } = await import('../node-adapters.js')
const { createDialTls } = await import('../tls-adapter.js')

const RANGE = [{ lo: 40000, hi: 49999 }] as const
const never = new AbortController().signal
const CREDENTIAL_PROPERTIES = ['key', 'cert', 'pfx', 'passphrase', 'ca'] as const

let server: TlsFixture
let clients: ClientCertFixture
const opened: Array<ListenedSecureServer | ListenedServer> = []

beforeAll(() => {
  server = generateTlsFixture()
  clients = generateClientCertFixture()
})

afterEach(async () => {
  for (const listener of opened.splice(0)) await listener.destroy('closed')
  made.tls.length = 0
  made.net.length = 0
  made.connects.length = 0
})

const delay = async (ms: number): Promise<void> => await new Promise((resolve) => setTimeout(resolve, ms))

const refused = async (port: number): Promise<boolean> => await new Promise((resolve) => {
  const socket = netConnect({ host: '127.0.0.1', port })
  socket.once('connect', () => { socket.destroy(); resolve(false) })
  socket.once('error', (error: NodeJS.ErrnoException) => { resolve(error.code === 'ECONNREFUSED') })
})

describe('a listener holds its credentials only in the TLS context built from them', () => {
  const ownProperties = (target: unknown): Record<string, unknown> => Object.fromEntries(CREDENTIAL_PROPERTIES.map((name) => [name, (target as Record<string, unknown>)[name]]))

  it('leaves none of key, cert, pfx, passphrase or ca on the server it builds, and the server still completes handshakes', async () => {
    const built = createServerFor({ cert: clients.cert, key: clients.encryptedKey, passphrase: clients.passphrase, ca: clients.caCert }, 1_000)

    expect(Object.values(ownProperties(built)).every((value) => value === undefined), JSON.stringify(Object.keys(ownProperties(built)))).toBe(true)
    await new Promise<void>((resolve) => built.listen(0, '127.0.0.1', resolve))
    const secured = new Promise<void>((resolve) => built.once('secureConnection', (socket) => { socket.on('error', () => {}); resolve() }))
    // The fixture's certificate is a client one: this checks that the context still serves, not who it serves.
    const peer = tlsConnect({ host: '127.0.0.1', port: (built.address() as { port: number }).port, rejectUnauthorized: false })
    peer.on('error', () => {})
    await secured
    peer.destroy()
    built.close()
  })

  it('leaves none of them on a bundle listener either', async () => {
    const built = createServerFor({ pfx: clients.pfx, passphrase: clients.passphrase }, 1_000)

    expect(Object.values(ownProperties(built)).every((value) => value === undefined)).toBe(true)
    built.close()
  })

  it('serves handshakes through a whole listener built that way', async () => {
    const listener = await createListenSecure()(RANGE, never, 'local', { cert: server.leafCert, key: server.leafKey, passphrase: 'unused', ca: server.caCert } as SecureListenTls)
    opened.push(listener)
    const peer = tlsConnect({ host: '127.0.0.1', port: listener.localPort, servername: 'localhost', ca: server.caCert })
    peer.on('error', () => {})

    expect(await listener.accept()).not.toBeNull()
    peer.destroy()
    const built = made.tls.at(-1)?.server as TlsServer
    expect(Object.values(ownProperties(built)).every((value) => value === undefined)).toBe(true)
  })

  it('hands the runtime a copy of a bundle, so a view onto a large buffer pins nothing of it', async () => {
    const backing = new Uint8Array(new ArrayBuffer(64 * 1024 * 1024))
    backing.set(clients.pfx, 1_000)
    const view = backing.subarray(1_000, 1_000 + clients.pfx.byteLength)

    const listener = await createListenSecure()(RANGE, never, 'local', { pfx: view, passphrase: clients.passphrase })
    opened.push(listener)

    const handed = made.tls.at(-1)?.options.pfx as Buffer
    expect(Buffer.isBuffer(handed)).toBe(true)
    expect(handed.equals(clients.pfx)).toBe(true)
    expect(handed.buffer === backing.buffer, 'a Buffer over the caller\'s own bytes').toBe(false)
    expect(handed.buffer.byteLength, 'the runtime\'s copy is as large as the bundle, not as the buffer the caller sliced it from').toBeLessThan(1024 * 1024)
  })
})

describe('closing a listener whose server failed still closes its port', () => {
  // A port another test holds makes the adapter bind again with a new server, so the one to fail is the one on the listener's port.
  const failServer = (port: number): void => {
    const bound = made.net.find((one) => {
      const at = (one as NetServer).address()
      return typeof at === 'object' && at !== null && at.port === port
    }) as NetServer | undefined
    if (bound === undefined) throw new Error(`no server holds port ${String(port)}`)
    bound.emit('error', Object.assign(new Error('accept failed'), { code: 'EMFILE' }))
  }

  it('a plain listener: the port stops listening on destroy, though its own failure had already ended its queue', async () => {
    const listener = await listenTcp(RANGE, never, 'local')
    opened.push(listener)
    const pending = listener.accept()
    failServer(listener.localPort)
    await expect(pending).rejects.toMatchObject({ code: 'internal' })
    expect(await refused(listener.localPort), 'a failed server is still listening until it is closed').toBe(false)

    await listener.destroy('closed')

    expect(await refused(listener.localPort)).toBe(true)
  })

  it('a TLS listener: the port stops listening on destroy, though its own failure had already torn it down', async () => {
    const listener = await createListenSecure()(RANGE, never, 'local', { cert: server.leafCert, key: server.leafKey })
    opened.push(listener)
    const pending = listener.accept()
    failServer(listener.localPort)
    await expect(pending).rejects.toMatchObject({ code: 'internal' })
    await delay(20)
    expect(await refused(listener.localPort)).toBe(false)

    await listener.destroy('closed')

    expect(await refused(listener.localPort)).toBe(true)
  })

  it('may be destroyed twice', async () => {
    const listener = await createListenSecure()(RANGE, never, 'local', { cert: server.leafCert, key: server.leafKey })
    opened.push(listener)

    await listener.destroy('closed')

    await expect(listener.destroy('closed')).resolves.toBeUndefined()
  })
})

describe('a dial opens its bundle once, however many addresses it tries', () => {
  /** A server that takes connections and says nothing, until it has `count` of them and drops them all: each attempt is still at its handshake when the next one starts. */
  async function silent (count: number): Promise<number> {
    const held: Socket[] = []
    const server = createTcpServer((socket) => {
      socket.on('error', () => {})
      held.push(socket)
      if (held.length === count) for (const one of held) one.destroy()
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    onTestFinished(() => { server.close() })
    return (server.address() as AddressInfo).port
  }

  it('hands every attempt the one context, and none of them the bundle or its passphrase to open again', async () => {
    const dial = createDialTls()
    await expect(dial({ host: 'bundle.example', port: await silent(3), addresses: ['127.0.0.1', '127.0.0.1', '127.0.0.1'] }, { pfx: clients.pfx, passphrase: clients.passphrase }, never)).rejects.toBeDefined()

    expect(made.connects.length, 'every address was tried').toBe(3)
    const contexts = new Set(made.connects.map((options) => options.secureContext))
    expect(contexts.size).toBe(1)
    expect(contexts.has(undefined)).toBe(false)
    for (const options of made.connects) {
      expect(options).not.toHaveProperty('pfx')
      expect(options).not.toHaveProperty('passphrase')
    }
  })

  it('passes plain PEM credentials as they are, since opening them costs no derivation', async () => {
    const dial = createDialTls()
    await dial({ host: 'pem.example', port: await silent(1), addresses: ['127.0.0.1'] }, { cert: clients.cert, key: clients.key }, never).catch(() => undefined)

    expect(made.connects).toHaveLength(1)
    expect(made.connects[0]).toMatchObject({ cert: clients.cert, key: clients.key })
    expect(made.connects[0]).not.toHaveProperty('secureContext')
  })
})
