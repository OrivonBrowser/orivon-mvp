import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedSecureServer } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { fail } from '../errors.js'
import type { AcceptedSecureDialed, Broker, ListenSecure } from '../broker-contracts.js'

// `orivon.net.listenSecure` at the assembly layer, against a stub `ListenedSecureServer`. What it adds to `listen`
// (index-listen.test.ts) is tested here: the credentials reach the adapter and nowhere else, a connection arrives
// with the handshake it established, and the listener is on the report while it lives. The grant, the refusals and
// the derived-handle accounting are one implementation with `listen`'s (capabilities/net-listen.ts), so they are
// asserted once here for the secure path and not re-derived. The real handshake is adapters/tests/tls-listen-adapter.test.ts.

const DECLARED = { net: { tcp: { listen: { network: ['30000-30010'], local: ['30000-30010'] } } } }
const TLS = { cert: 'CERT-PEM', key: 'KEY-PEM' }

async function listeningBroker (deps = baseDeps(), kinds: readonly ('local' | 'network')[] = ['network']): Promise<Broker> {
  const broker = createBroker(deps)
  broker.registerApp(APP, manifestWith(DECLARED))
  for (const kind of kinds) await broker.grant(APP, `tcp.listen.${kind}`, ['30000-30010'])
  return broker
}

function okAcceptedSecure (overrides: Partial<AcceptedSecureDialed> = {}): AcceptedSecureDialed {
  return {
    readable: new ReadableStream(),
    writable: new WritableStream(),
    remoteAddress: '203.0.113.9',
    remotePort: 54321,
    localAddress: '0.0.0.0',
    localPort: 30005,
    setNoDelay: async () => {},
    setKeepAlive: async () => {},
    destroy: vi.fn(),
    authorized: true,
    alpnProtocol: 'h2',
    peerCertificate: null,
    servername: 'app.example',
    ...overrides
  }
}

describe('listenSecure -- the grant ledger decides, as for listen', () => {
  it('denies when tcp.listen was never granted, without ever opening a listener', async () => {
    const listenSecure = vi.fn<ListenSecure>(async () => okListenedSecureServer())
    const broker = createBroker(baseDeps({ listenSecure }))
    broker.registerApp(APP, manifestWith(DECLARED))

    const error = await rejection(broker.net.listenSecure(APP, { port: 30000, ...TLS }))

    expect(error.code).toBe('denied')
    expect(error.platformCode).toBeUndefined()
    expect(listenSecure).not.toHaveBeenCalled()
  })

  it('denies a port outside the granted range', async () => {
    const broker = await listeningBroker()

    expect((await rejection(broker.net.listenSecure(APP, { port: 9999, scope: 'network', ...TLS }))).code).toBe('denied')
  })

  it('denies a network listen when only the local scope was granted', async () => {
    const broker = await listeningBroker(baseDeps(), ['local'])

    expect((await rejection(broker.net.listenSecure(APP, { port: 30000, scope: 'network', ...TLS }))).code).toBe('denied')
  })

  it('refuses a network listener while a system proxy is configured, and opens a local one, as listen does', async () => {
    const broker = await listeningBroker(baseDeps({ proxyConfigured: async () => true }), ['local', 'network'])

    expect((await rejection(broker.net.listenSecure(APP, { port: 30000, scope: 'network', ...TLS }))).code).toBe('denied')
    await expect(broker.net.listenSecure(APP, { port: 30000, ...TLS })).resolves.toMatchObject({ localPort: expect.any(Number) })
  })
})

describe('listenSecure -- what reaches the adapter', () => {
  it('hands it the checked range, the scope and the credentials, and the credentials only as the TLS options', async () => {
    const listenSecure = vi.fn<ListenSecure>(async () => okListenedSecureServer({ localPort: 30007 }))
    const broker = await listeningBroker(baseDeps({ listenSecure }))
    const tls = { ...TLS, passphrase: 'pw', ca: ['CA'], requestCert: true, rejectUnauthorized: false, alpnProtocols: ['h2'] }

    const server = await broker.net.listenSecure(APP, { port: 30005, scope: 'network', ...tls })

    expect(listenSecure).toHaveBeenCalledExactlyOnceWith([{ lo: 30005, hi: 30005 }], expect.anything(), 'network', tls, undefined)
    expect(server.localPort).toBe(30007)
    expect(server.id).toEqual(expect.any(String))
  })

  it('defaults the scope to local, as listen does', async () => {
    const listenSecure = vi.fn<ListenSecure>(async () => okListenedSecureServer())
    const broker = await listeningBroker(baseDeps({ listenSecure }), ['local'])

    await broker.net.listenSecure(APP, { port: 30000, ...TLS })

    expect(listenSecure).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'local', TLS, undefined)
  })

  it('rejects with the adapter\'s own refusal for credentials it cannot load, and holds no handle after it', async () => {
    const listenSecure: ListenSecure = async () => { throw fail('invalid', 'key does not match cert') }
    const broker = await listeningBroker(baseDeps({ listenSecure }))

    const error = await rejection(broker.net.listenSecure(APP, { port: 30000, scope: 'network', ...TLS }))

    expect(error.code).toBe('invalid')
    expect(error.message).toBe('key does not match cert')
    expect(broker.app.socketUsageSync(APP).open).toBe(0)
    expect(broker.app.tlsListenersSync(APP)).toEqual([])
  })

  it('tears the listener down rather than leaking it when the grant is revoked mid-listen', async () => {
    const destroy = vi.fn()
    let revoke = (): void => {}
    const listenSecure: ListenSecure = async () => {
      revoke()
      return okListenedSecureServer({ destroy })
    }
    const broker = await listeningBroker(baseDeps({ listenSecure }))
    const [grant] = await broker.app.grants(APP)
    revoke = () => { void broker.revoke(APP, grant!.id) }

    await rejection(broker.net.listenSecure(APP, { port: 30000, scope: 'network', ...TLS }))

    expect(destroy).toHaveBeenCalledWith('revoked')
    expect(broker.app.tlsListenersSync(APP)).toEqual([])
  })
})

describe('listenSecure -- an accepted connection carries its handshake', () => {
  it('delivers the socket with the facts the handshake established, as a derived handle', async () => {
    const accepted = okAcceptedSecure({ authorized: false, authorizationError: 'DEPTH_ZERO_SELF_SIGNED_CERT', alpnProtocol: false, servername: false })
    const broker = await listeningBroker(baseDeps({ listenSecure: async () => okListenedSecureServer({ accept: async () => accepted }) }))
    const server = await broker.net.listenSecure(APP, { port: 30000, scope: 'network', ...TLS })

    const { value: socket } = await server.connections.getReader().read()

    expect(socket).toMatchObject({
      remoteAddress: '203.0.113.9',
      authorized: false,
      authorizationError: 'DEPTH_ZERO_SELF_SIGNED_CERT',
      alpnProtocol: false,
      peerCertificate: null,
      servername: false
    })
    expect(socket?.id).toEqual(expect.any(String))
    expect(socket?.id).not.toBe(server.id)
  })

  it('revoking the grant tears down an already-delivered connection too', async () => {
    const acceptedDestroy = vi.fn()
    const accepted = okAcceptedSecure({ destroy: acceptedDestroy })
    const broker = await listeningBroker(baseDeps({ listenSecure: async () => okListenedSecureServer({ accept: async () => accepted }) }))
    const server = await broker.net.listenSecure(APP, { port: 30000, scope: 'network', ...TLS })
    await server.connections.getReader().read()

    const [grant] = await broker.app.grants(APP)
    await broker.revoke(APP, grant!.id)

    expect(acceptedDestroy).toHaveBeenCalledWith('revoked')
  })

  it('counts a delivered connection against the origin\'s socket allowance, like a plain one', async () => {
    const peers = [okAcceptedSecure({ destroy: vi.fn() }), okAcceptedSecure({ destroy: vi.fn() })]
    const queue = [...peers]
    const accept = vi.fn(async () => queue.shift() ?? await new Promise<never>(() => {}))
    const broker = createBroker(baseDeps({ listenSecure: async () => okListenedSecureServer({ accept }) }))
    broker.registerApp(APP, manifestWith({ net: { concurrentSockets: 2, tcp: { listen: { network: ['30000-30010'] } } } }))
    await broker.grant(APP, 'tcp.listen.network', ['30000-30010'])
    const server = await broker.net.listenSecure(APP, { port: 30000, scope: 'network', ...TLS })
    const reader = server.connections.getReader()

    await reader.read()
    const pending = reader.read()

    // Allowance 2: the listener and one connection fill it; the second peer is dropped, and the read stays pending.
    await vi.waitFor(() => { expect(peers[1]!.destroy).toHaveBeenCalledWith('failed') })
    expect(broker.app.socketUsageSync(APP).open).toBe(2)
    void pending
  })
})

describe('listenSecure -- the report', () => {
  const facts = { subject: 'CN=app.example', validTo: 'Dec  1 00:00:00 2027 GMT', handshakesFailed: 3, lastErrorCode: 'ERR_SSL_HTTP_REQUEST' }

  it('lists the listener with its port, scope and facts read live, and forgets it on close', async () => {
    let current: Record<string, unknown> = { handshakesFailed: 0 }
    const listenSecure: ListenSecure = async () => okListenedSecureServer({ localPort: 30007, facts: () => current as never })
    const broker = await listeningBroker(baseDeps({ listenSecure }))
    const server = await broker.net.listenSecure(APP, { port: 30005, scope: 'network', ...TLS })
    expect(broker.app.tlsListenersSync(APP)).toEqual([{ port: 30007, scope: 'network', handshakesFailed: 0 }])

    current = facts

    expect(broker.app.tlsListenersSync(APP)).toEqual([{ port: 30007, scope: 'network', ...facts }])
    expect(broker.app.tlsListenersSync('https://other.example')).toEqual([])

    await server.close()

    expect(broker.app.tlsListenersSync(APP)).toEqual([])
  })

  it('forgets the listener when its grant is revoked', async () => {
    const broker = await listeningBroker(baseDeps({ listenSecure: async () => okListenedSecureServer() }))
    await broker.net.listenSecure(APP, { port: 30000, scope: 'network', ...TLS })
    const [grant] = await broker.app.grants(APP)

    await broker.revoke(APP, grant!.id)

    expect(broker.app.tlsListenersSync(APP)).toEqual([])
  })

  it('holds the port in the listener registry too, as listen does: an embed of the local origin sees it', async () => {
    const broker = await listeningBroker(baseDeps({ listenSecure: async () => okListenedSecureServer({ localPort: 30007 }) }))

    await broker.net.listenSecure(APP, { port: 30005, scope: 'network', ...TLS })

    expect(broker.embed.holdsListenerSync(APP, 30007)).toBe(true)
  })
})
