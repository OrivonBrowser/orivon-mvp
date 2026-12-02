// A REAL listener, REAL certificates (generated fresh by ./tls-adapter.test-helpers.ts,
// never committed) and REAL handshakes from `node:tls` clients -- a mocked TLS layer
// would prove nothing about which connections reach the app, which is what ADR-0120's
// handshake bound, deadline and verification rest on.

import { connect as netConnect } from 'node:net'
import type { Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import type { ConnectionOptions, TLSSocket } from 'node:tls'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { LIMITS } from '../../../contracts/index.js'
import type { ListenedSecureServer, SecureListenTls } from '../../secure-listen-contracts.js'
import { LISTEN_ACCEPT_QUEUE_LIMIT } from '../accept-queue.js'
import { createListenSecure, listenSecureTcp, MAX_HANDSHAKES_IN_PROGRESS } from '../tls-listen-adapter.js'
import { generateClientCertFixture, generateSelfSignedFixture, generateTlsFixture } from './tls-adapter.test-helpers.js'
import type { ClientCertFixture, TlsFixture } from './tls-adapter.test-helpers.js'

const RANGE = [{ lo: 40000, hi: 49999 }] as const

/** `SecureListenTls` with any key left undefined, as a test says "this one absent". */
type Tls = { -readonly [K in keyof SecureListenTls]?: SecureListenTls[K] | undefined }
const never = new AbortController().signal

let server: TlsFixture
let clientCert: ClientCertFixture
const opened: ListenedSecureServer[] = []
const sockets: Socket[] = []

beforeAll(() => {
  server = generateTlsFixture()
  clientCert = generateClientCertFixture()
})

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy()
  for (const listener of opened.splice(0)) await listener.destroy('closed')
})

async function listen (tls: Tls = {}, listenSecure = listenSecureTcp, scope: 'local' | 'network' = 'local'): Promise<ListenedSecureServer> {
  const listener = await listenSecure(RANGE, never, scope, { cert: server.leafCert, key: server.leafKey, ...tls } as SecureListenTls)
  opened.push(listener)
  return listener
}

/** A TLS client trusting the fixture CA. Its error is swallowed: tests that expect one watch for it. */
function client (port: number, options: Partial<ConnectionOptions> = {}): TLSSocket {
  const socket = tlsConnect({ host: '127.0.0.1', port, servername: 'localhost', ca: server.caCert, ...options })
  socket.on('error', () => {})
  sockets.push(socket)
  return socket
}

function rawClient (port: number): Socket {
  const socket = netConnect({ host: '127.0.0.1', port })
  socket.on('error', () => {})
  sockets.push(socket)
  return socket
}

const closed = async (socket: Socket): Promise<void> => await new Promise((resolve) => { socket.once('close', () => resolve()) })
const secured = async (socket: TLSSocket): Promise<void> => await new Promise((resolve) => { socket.once('secureConnect', () => resolve()) })
const delay = async (ms: number): Promise<void> => await new Promise((resolve) => setTimeout(resolve, ms))

async function readText (readable: ReadableStream<Uint8Array>, bytes: number): Promise<string> {
  const reader = readable.getReader()
  const chunks: Buffer[] = []
  let total = 0
  while (total < bytes) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(Buffer.from(value))
    total += value.byteLength
  }
  reader.releaseLock()
  return Buffer.concat(chunks).toString('utf8')
}

describe('a completed handshake reaches the app as plaintext, with what it established', () => {
  it('delivers plaintext both ways, over the TLS socket', async () => {
    const listener = await listen()
    const peer = client(listener.localPort)
    const accepted = await listener.accept()
    if (accepted === null) throw new Error('no connection')

    peer.write('ping')
    expect(await readText(accepted.readable, 4)).toBe('ping')
    const writer = accepted.writable.getWriter()
    await writer.write(new TextEncoder().encode('pong'))
    const reply = await new Promise<string>((resolve) => peer.once('data', (chunk: Buffer) => resolve(chunk.toString())))
    expect(reply).toBe('pong')
    expect(accepted.remoteAddress).toBe('127.0.0.1')
    expect(accepted.remotePort).toBe(peer.localPort)
    expect(accepted.localPort).toBe(listener.localPort)
  })

  it('reports no client certificate, the SNI name and no ALPN when none was asked or sent', async () => {
    const listener = await listen()
    client(listener.localPort)
    const accepted = await listener.accept()

    expect(accepted).toMatchObject({ authorized: false, alpnProtocol: false, peerCertificate: null, servername: 'localhost' })
    expect(accepted !== null && 'authorizationError' in accepted).toBe(false)
  })

  it('reports false for the SNI name when the client sent none', async () => {
    const listener = await listen()
    client(listener.localPort, { servername: '', checkServerIdentity: () => undefined })
    const accepted = await listener.accept()

    expect(accepted?.servername).toBe(false)
  })

  it('reports the protocol ALPN settled on, and false when the client offered none', async () => {
    const listener = await listen({ alpnProtocols: ['h2', 'http/1.1'] })
    client(listener.localPort, { ALPNProtocols: ['http/1.1'] })
    client(listener.localPort)
    const first = await listener.accept()
    const second = await listener.accept()

    expect([first, second].map((accepted) => accepted?.alpnProtocol).sort()).toEqual([false, 'http/1.1'])
  })

  it('refuses a client whose ALPN offer shares nothing with the listener\'s, as Node does', async () => {
    const listener = await listen({ alpnProtocols: ['h2'] })
    const peer = client(listener.localPort, { ALPNProtocols: ['spdy'] })
    await closed(peer)

    expect(listener.facts()).toMatchObject({ handshakesFailed: 1, lastErrorCode: 'ERR_SSL_NO_APPLICATION_PROTOCOL' })
  })

  it('serves a pfx bundle, with its passphrase', async () => {
    const listener = await listen({ cert: undefined, key: undefined, pfx: clientCert.pfx, passphrase: clientCert.passphrase })
    const peer = client(listener.localPort, { rejectUnauthorized: false })
    await secured(peer)
    expect(peer.getPeerCertificate().subject.CN).toBe(clientCert.commonName)
  })
})

describe('a client certificate', () => {
  it('is reported, authorized, when the listener asked for one and the client\'s chains to its ca', async () => {
    const listener = await listen({ requestCert: true, ca: clientCert.caCert })
    client(listener.localPort, { cert: clientCert.cert, key: clientCert.key })
    const accepted = await listener.accept()

    expect(accepted?.authorized).toBe(true)
    expect(accepted?.peerCertificate?.subject).toMatchObject({ CN: clientCert.commonName })
    expect(accepted?.peerCertificate?.raw).toBeInstanceOf(Uint8Array)
  })

  it('refuses a client whose certificate fails verification, by default: it never reaches the app and is counted', async () => {
    const listener = await listen({ requestCert: true, ca: clientCert.caCert })
    const peer = client(listener.localPort, { cert: server.leafCert, key: server.leafKey })
    await closed(peer)

    expect(listener.facts().handshakesFailed).toBe(1)
    expect(listener.facts().lastErrorCode).toMatch(/^[A-Z0-9_]+$/)
    let delivered = false
    void listener.accept().then(() => { delivered = true })
    await delay(50)
    expect(delivered).toBe(false)
  })

  it('lets it through with authorized false and the reason, when rejectUnauthorized is false', async () => {
    const listener = await listen({ requestCert: true, rejectUnauthorized: false, ca: clientCert.caCert })
    client(listener.localPort, { cert: server.leafCert, key: server.leafKey })
    const accepted = await listener.accept()

    expect(accepted?.authorized).toBe(false)
    expect(accepted?.authorizationError).toMatch(/^[A-Z0-9_]+$/)
    expect(accepted?.peerCertificate).not.toBeNull()
  })

  it('lets a client that sent none through when the listener does not insist, with peerCertificate null', async () => {
    const listener = await listen({ requestCert: true, rejectUnauthorized: false, ca: clientCert.caCert })
    client(listener.localPort)
    const accepted = await listener.accept()

    expect(accepted?.authorized).toBe(false)
    expect(accepted?.peerCertificate).toBeNull()
  })
})

describe('credentials the runtime cannot load reject the call before a port opens', () => {
  const secrets = ['TOPSECRETPASSPHRASE', 'PRIVATE KEY']

  async function refusal (tls: Tls): Promise<{ code: string, message: string }> {
    try {
      await listenSecureTcp(RANGE, never, 'local', { cert: server.leafCert, key: server.leafKey, ...tls } as SecureListenTls)
    } catch (error) {
      const { code, message } = error as { code: string, message: string }
      return { code, message }
    }
    throw new Error('the call was accepted')
  }

  it('refuses a key that does not match its certificate, naming neither', async () => {
    const other = generateSelfSignedFixture()
    const { code, message } = await refusal({ key: other.key })

    expect(code).toBe('invalid')
    expect(message).toMatch(/key/)
    for (const secret of secrets) expect(message).not.toContain(secret)
    expect(message).not.toContain('BEGIN')
  })

  it('refuses a key that is not PEM, without echoing it', async () => {
    const { code, message } = await refusal({ key: 'TOPSECRETPASSPHRASE-not-a-key' })

    expect(code).toBe('invalid')
    expect(message).not.toContain('TOPSECRETPASSPHRASE')
  })

  it('refuses a certificate that is not PEM', async () => {
    const { code, message } = await refusal({ cert: 'TOPSECRETPASSPHRASE-not-a-cert' })

    expect(code).toBe('invalid')
    expect(message).toMatch(/cert/)
    expect(message).not.toContain('TOPSECRETPASSPHRASE')
  })

  it('refuses a pfx the passphrase does not open, naming pfx and not the passphrase', async () => {
    const { code, message } = await refusal({ cert: undefined, key: undefined, pfx: clientCert.pfx, passphrase: 'TOPSECRETPASSPHRASE' })

    expect(code).toBe('invalid')
    expect(message).toMatch(/pfx|passphrase/)
    expect(message).not.toContain('TOPSECRETPASSPHRASE')
  })

  it('refuses an encrypted key given no passphrase', async () => {
    const { code, message } = await refusal({ key: clientCert.encryptedKey, cert: clientCert.cert })

    expect(code).toBe('invalid')
    expect(message).toMatch(/passphrase/)
  })

  it('refuses a pfx that is not PKCS#12', async () => {
    const { code, message } = await refusal({ cert: undefined, key: undefined, pfx: new Uint8Array([1, 2, 3]) })

    expect(code).toBe('invalid')
    expect(message).toMatch(/pfx/)
  })
})

describe('a connection whose handshake does not finish never reaches the app', () => {
  it('resets a client that speaks plaintext, counts it, and keeps only the runtime\'s error code', async () => {
    const listener = await listen()
    const peer = rawClient(listener.localPort)
    peer.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n')
    await closed(peer)

    expect(listener.facts().handshakesFailed).toBe(1)
    expect(listener.facts().lastErrorCode).toBe('ERR_SSL_HTTP_REQUEST')
  })

  it('resets a client that connects and says nothing once the deadline passes', async () => {
    const listener = await listen({}, createListenSecure({ handshakeMs: 150 }))
    const peer = rawClient(listener.localPort)
    const reset = new Promise<NodeJS.ErrnoException>((resolve) => peer.once('error', resolve))
    const started = Date.now()
    await closed(peer)

    expect(Date.now() - started).toBeGreaterThanOrEqual(100)
    expect((await reset).code).toBe('ECONNRESET')
    expect(listener.facts()).toMatchObject({ handshakesFailed: 1, lastErrorCode: 'ERR_TLS_HANDSHAKE_TIMEOUT' })
  })

  it('holds a client that trickles bytes to the deadline as a whole, not to a quiet interval', async () => {
    const listener = await listen({}, createListenSecure({ handshakeMs: 300 }))
    const peer = rawClient(listener.localPort)
    // One byte every 60 ms never leaves 300 ms of silence, so an idle timer alone would wait for ever.
    const trickle = setInterval(() => { peer.write(Buffer.from([0x16])) }, 60)
    const started = Date.now()
    await closed(peer)
    clearInterval(trickle)

    expect(Date.now() - started).toBeLessThan(1500)
    expect(listener.facts().handshakesFailed).toBeGreaterThanOrEqual(1)
  })

  it('defaults to the contract\'s deadline and to sixteen handshakes at once', () => {
    expect(LIMITS.secureHandshakeMs).toBe(10_000)
    expect(MAX_HANDSHAKES_IN_PROGRESS).toBe(16)
  })

  it('runs one handshake at a time when told to: a stalled client delays the next until its deadline', async () => {
    const listener = await listen({}, createListenSecure({ handshakeMs: 600, maxHandshakes: 1 }))
    rawClient(listener.localPort)
    await delay(50)
    const second = client(listener.localPort)
    let secondSecured = false
    void secured(second).then(() => { secondSecured = true })
    await delay(250)
    expect(secondSecured).toBe(false)

    await secured(second)
    expect(listener.facts().handshakesFailed).toBe(1)
  })

  it('holds no more than the accept queue bound in all: the rest are reset on arrival', async () => {
    const listener = await listen({}, createListenSecure({ handshakeMs: 5_000 }))
    const peers = Array.from({ length: LISTEN_ACCEPT_QUEUE_LIMIT + 6 }, () => rawClient(listener.localPort))
    await delay(300)

    const reset = peers.filter((peer) => peer.destroyed)
    expect(reset).toHaveLength(6)
    expect(listener.facts().handshakesFailed).toBe(0)
  })
})

describe('an established connection waits for the app\'s read', () => {
  it('queues connections that completed their handshake, in order, with bytes they already sent', async () => {
    const listener = await listen()
    const first = client(listener.localPort)
    await secured(first)
    first.write('one')
    const second = client(listener.localPort)
    await secured(second)
    second.write('two')
    await delay(50)

    const a = await listener.accept()
    const b = await listener.accept()
    expect(a?.remotePort).toBe(first.localPort)
    expect(await readText(a!.readable, 3)).toBe('one')
    expect(b?.remotePort).toBe(second.localPort)
    expect(await readText(b!.readable, 3)).toBe('two')
  })

  it('drops a connection that closed while it waited, and never hands the app a dead one', async () => {
    const listener = await listen()
    const gone = client(listener.localPort)
    await secured(gone)
    const stays = client(listener.localPort)
    await secured(stays)
    gone.destroy()
    await delay(100)

    const accepted = await listener.accept()
    expect(accepted?.remotePort).toBe(stays.localPort)
  })

  it('absorbs an error on a waiting connection instead of crashing the process', async () => {
    const listener = await listen()
    // A TLS socket cannot reset itself: the reset goes through the raw socket under it.
    const under = netConnect({ host: '127.0.0.1', port: listener.localPort })
    under.on('error', () => {})
    const peer = tlsConnect({ socket: under, servername: 'localhost', ca: server.caCert })
    peer.on('error', () => {})
    await secured(peer)
    // The client finishes first in TLS 1.3: let the listener's side finish and queue it.
    await delay(100)
    let crashed: unknown = null
    const onUncaught = (error: unknown): void => { crashed ??= error }
    process.on('uncaughtException', onUncaught)

    under.resetAndDestroy()
    await delay(100)
    process.removeListener('uncaughtException', onUncaught)

    expect(crashed).toBeNull()
    expect(listener.facts().handshakesFailed).toBe(0)
  })
})

describe('closing the listener', () => {
  it('ends a pending accept as the plain listener does: null when closed, revoked when revoked', async () => {
    const closing = await listen()
    const pending = closing.accept()
    await closing.destroy('closed')
    expect(await pending).toBeNull()

    const revoking = await listen()
    const waiting = revoking.accept()
    await revoking.destroy('revoked')
    await expect(waiting).rejects.toMatchObject({ code: 'revoked' })
  })

  it('resets connections still handshaking, waiting raw and queued established, with a real RST', async () => {
    const listener = await listen({}, createListenSecure({ handshakeMs: 5_000, maxHandshakes: 1 }))
    const stalled = rawClient(listener.localPort)
    const waiting = rawClient(listener.localPort)
    const queued = client(listener.localPort)
    await delay(100)
    const errors = [stalled, waiting].map(async (peer) => await new Promise<string | undefined>((resolve) => peer.once('error', (error: NodeJS.ErrnoException) => resolve(error.code))))

    await listener.destroy('revoked')

    expect(await Promise.all(errors)).toEqual(['ECONNRESET', 'ECONNRESET'])
    await closed(queued)
  })

  it('refuses nothing it already counted: a closed listener takes no further handshake', async () => {
    const listener = await listen()
    const { localPort } = listener
    await listener.destroy('closed')

    const peer = rawClient(localPort)
    await closed(peer)
    expect(listener.facts().handshakesFailed).toBe(0)
  })
})

describe('an accepted socket behaves as a plain accepted socket does', () => {
  it('half-closes: the peer\'s end reaches the app as the end of its readable, and the app can still write', async () => {
    const listener = await listen()
    const peer = client(listener.localPort, { allowHalfOpen: true } as Partial<ConnectionOptions>)
    const accepted = await listener.accept()
    if (accepted === null) throw new Error('no connection')

    peer.end('done')
    expect(await readText(accepted.readable, 4)).toBe('done')
    const writer = accepted.writable.getWriter()
    await writer.write(new TextEncoder().encode('bye'))
    const reply = await new Promise<string>((resolve) => peer.once('data', (chunk: Buffer) => resolve(chunk.toString())))
    expect(reply).toBe('bye')
  })

  it('closes cleanly on closed: the peer sees an orderly end, not a reset', async () => {
    const listener = await listen()
    const peer = client(listener.localPort)
    const accepted = await listener.accept()
    const ended = new Promise<string>((resolve) => { peer.once('end', () => resolve('end')); peer.once('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? 'error')) })

    await accepted?.destroy('closed')

    expect(await ended).toBe('end')
  })

  it.each(['revoked', 'aborted'] as const)('puts a real RST on the wire on %s, through the raw connection', async (reason) => {
    const listener = await listen()
    const peer = client(listener.localPort)
    const accepted = await listener.accept()
    const failure = new Promise<string | undefined>((resolve) => peer.once('error', (error: NodeJS.ErrnoException) => resolve(error.code)))

    await accepted?.destroy(reason)

    expect(await failure).toBe('ECONNRESET')
  })

  it('releases without touching the wire on failed', async () => {
    const listener = await listen()
    const peer = client(listener.localPort)
    const accepted = await listener.accept()

    await expect(accepted?.destroy('failed')).resolves.toBeUndefined()
    await closed(peer)
  })

  it('takes setNoDelay and setKeepAlive', async () => {
    const listener = await listen()
    client(listener.localPort)
    const accepted = await listener.accept()

    await expect(accepted?.setNoDelay(true)).resolves.toBeUndefined()
    await expect(accepted?.setKeepAlive(true, 1000)).resolves.toBeUndefined()
  })
})

describe('what orivon://report may show', () => {
  it('has the subject and expiry of a PEM certificate from the moment the listener opens', async () => {
    const listener = await listen()

    expect(listener.facts()).toMatchObject({ subject: 'CN=localhost', handshakesFailed: 0 })
    expect(listener.facts().validTo).toMatch(/GMT$/)
  })

  it('reads a pfx certificate from the first completed handshake, and says nothing before it', async () => {
    const listener = await listen({ cert: undefined, key: undefined, pfx: clientCert.pfx, passphrase: clientCert.passphrase })
    expect(listener.facts().subject).toBeUndefined()

    client(listener.localPort, { rejectUnauthorized: false })
    await listener.accept()

    expect(listener.facts().subject).toBe(`CN=${clientCert.commonName}`)
  })

  it('never carries the key, the passphrase or any PEM', async () => {
    const listener = await listen({ key: clientCert.encryptedKey, cert: clientCert.cert, passphrase: clientCert.passphrase })
    const text = JSON.stringify(listener.facts())

    expect(text).not.toContain(clientCert.passphrase)
    expect(text).not.toContain('BEGIN')
  })
})
