// `ListenSecure` over real TLS -- the server-side sibling of ./tls-adapter.ts's
// dial (ADR-0017, ADR-0120). TIED TO ELECTRON'S NODE RUNTIME (ARCHITECTURE.md
// "Where things live"): the handshake is `node:tls`'s own, and a different
// engine would replace this file and leave the broker's policy untouched.
//
// NO `electron` IMPORT, matching ./node-adapters.ts's own rule: everything
// below is testable against real TLS clients and freshly generated
// certificates, with no Electron and no mocking of the handshake.
//
// HOW A CONNECTION BECOMES THE APP'S. ./node-adapters.ts's `bindTcpServer`
// accepts raw sockets, paused so no byte is read ahead of the handshake. A
// bounded number at a time (MAX_HANDSHAKES_IN_PROGRESS) is handed to ONE
// `tls.Server` that never listens, with `emit('connection')`: Node then runs
// its own server-side logic, which a hand-built `TLSSocket` would skip
// (client certificate verification, ALPN, SNI). The result is a
// 'secureConnection' or a 'tlsClientError', each carrying the TLS socket;
// `attemptOf` finds the raw connection and its record from it. A failure, or
// the deadline, resets the raw connection and the app never hears of it.
// DESIGN.md says why it is shaped so.

import { constants as cryptoConstants, X509Certificate } from 'node:crypto'
import { BlockList, isIPv6, Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import type { Server as TlsServer, TLSSocket } from 'node:tls'
import { LIMITS } from '../../contracts/index.js'
import type { AcceptedHandshake } from '../../contracts/index.js'
import type { CloseReason } from '../handles/handle-contracts.js'
import type { AcceptedSecureDialed, ListenSecure, SecureListenTls, TlsServerFacts } from '../secure-listen-contracts.js'
import { createAcceptQueue, LISTEN_ACCEPT_QUEUE_LIMIT } from './accept-queue.js'
import { probeCredentials } from './credential-probe.js'
import { bindTcpServer, closeServer, destroySecureSocket, guardWaiting, resetConnection, resetIncoming } from './node-adapters.js'
import { withoutZone } from './family-bind.js'
import { authorizationErrorOf } from './tls-adapter.js'
import { toPeerCertificate } from './tls-peer-certificate.js'
import { socketReadable, socketWritable } from './socket-streams.js'
import { errnoOf, fail } from '../errors.js'

/**
 * How many handshakes one listener runs at once. The handshake's cryptography
 * runs on the broker's own thread, so an unbounded number would let one app
 * on a `network` listener freeze every tab (security-model.md T11d); the rest
 * wait raw, inside the queue bound. PROVISIONAL (ADR-0120): a guess at what
 * the main thread absorbs, which timing a flood of real handshakes on a
 * `network` listener would settle.
 */
export const MAX_HANDSHAKES_IN_PROGRESS = 16

/**
 * How many connections from one remote address (`pendingKey`: over IPv6 a whole /64, but for the listener's own) a listener holds that are waiting for a handshake slot or running one.
 * A silent client holds its place for the whole `LIMITS.secureHandshakeMs`, so without this one address filled the
 * `LISTEN_ACCEPT_QUEUE_LIMIT` places of every other (security-model.md T11d). It does not count a connection that has
 * finished its handshake. A loopback client is not counted: every program on this computer shares that address, so the
 * cap would bind them all together, and the listener's own bounds still hold for them. PROVISIONAL (ADR-0120): enough
 * for a browser's parallel connections; the many-addresses case it does not close is named in T11d.
 */
export const MAX_PENDING_PER_ADDRESS = 8

/** This computer's own addresses, which `MAX_PENDING_PER_ADDRESS` leaves out. `BlockList` matches an IPv4-mapped IPv6 address by its IPv4 rule. */
const LOOPBACK = new BlockList()
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4')
LOOPBACK.addAddress('::1', 'ipv6')

function isLoopbackPeer (address: string | undefined): boolean {
  if (address === undefined || address === '') return false
  return LOOPBACK.check(address, isIPv6(address) ? 'ipv6' : 'ipv4')
}

/**
 * What `MAX_PENDING_PER_ADDRESS` counts a peer by: an IPv4 address whole, an
 * IPv6 one by its first 64 bits, since one computer is given that many and can
 * connect from any of them. A peer in the same 64 bits as `local`, the address
 * it connected to, is counted whole: every computer of a home network shares
 * them, link-local addresses always, and one would use up the others' places.
 */
export function pendingKey (address: string | undefined, local?: string): string | undefined {
  const network = networkOf(address)
  return network === undefined || network === networkOf(local) ? address : network
}

/** The first 64 bits of an IPv6 address, written one way; `undefined` for anything else. */
function networkOf (address: string | undefined): string | undefined {
  if (address === undefined || !isIPv6(withoutZone(address))) return undefined
  const [head = '', tail] = withoutZone(address).split('::')
  const before = head === '' ? [] : head.split(':')
  const after = tail === undefined || tail === '' ? [] : tail.split(':')
  const groups = [...before, ...Array<string>(Math.max(0, 8 - before.length - after.length)).fill('0'), ...after]
  return groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(':')
}

/** Longest subject kept for the report: it is the app's own certificate, but a bound costs nothing. */
const SUBJECT_CHARS = 256
const ERROR_CODE = /^[A-Za-z0-9_]{1,64}$/

/** What a test changes: the deadline, and how many handshakes run at once. Production passes nothing. */
export interface ListenSecureTuning {
  readonly handshakeMs?: number
  readonly maxHandshakes?: number
  readonly maxPerAddress?: number
  /** Counts loopback clients against `maxPerAddress`, which production never does: a test has no other address to connect from. */
  readonly capsLoopback?: boolean
  /** The deadline for opening a bundle or an encrypted key on the worker. */
  readonly credentialMs?: number
}

/** A connection whose handshake completed, waiting for the app's read or delivered to it. */
interface Established {
  readonly raw: Socket
  readonly socket: TLSSocket
  readonly handshake: AcceptedHandshake
  readonly peer: { readonly remoteAddress: string, readonly remotePort: number, readonly localAddress: string, readonly localPort: number }
}

/** How a PEM key says it is encrypted, in PKCS#8 and in the older form. */
const ENCRYPTED_KEY_PEM = /BEGIN ENCRYPTED PRIVATE KEY|Proc-Type: 4,ENCRYPTED/

/**
 * The refusal for credentials the runtime cannot load. The message names the
 * option and never the runtime's own text, which can quote the input.
 */
function credentialsRefusal (tls: SecureListenTls, error: unknown): Error {
  const code = errnoOf(error)
  let problem: string
  if (code === 'ERR_OSSL_X509_KEY_VALUES_MISMATCH') problem = 'key does not match cert'
  else if (code === 'ERR_OSSL_BAD_DECRYPT' || failedToDecrypt(tls, code)) problem = 'passphrase is wrong or missing for the key or pfx'
  else if (tls.pfx !== undefined) problem = 'pfx could not be loaded as a PKCS#12 bundle'
  else problem = 'cert or key could not be loaded as PEM'
  return fail('invalid', problem, undefined, code)
}

/**
 * A wrong passphrase decrypts by chance to bytes with valid padding about once in 256 times, and OpenSSL then fails to
 * parse them under another code than the decryption's own. So an encrypted key beside a certificate that loads is told
 * as the passphrase's failure, but for the TLS library's own refusals (`ERR_SSL_*`), which come after the key opened.
 */
function failedToDecrypt (tls: SecureListenTls, code: string | undefined): boolean {
  if (tls.key === undefined || !ENCRYPTED_KEY_PEM.test(tls.key) || code?.startsWith('ERR_SSL_') === true) return false
  return pemFacts(tls) !== undefined
}

/**
 * `tls.Server` keeps the options it was given as properties of its own, beside the context it builds from them: the key,
 * the passphrase, the bundle and the CA text would live as long as the listener. Handshakes use only the context.
 */
function forgetCredentials (server: TlsServer): void {
  const properties = server as unknown as Record<string, unknown>
  for (const name of ['key', 'cert', 'pfx', 'passphrase', 'ca']) properties[name] = undefined
}

/**
 * The listener's one TLS server, its credentials loaded once, now: built before any port is bound, so credentials the
 * runtime cannot load reject the call, and every connection's handshake reuses what was parsed. It keeps none of the
 * source: the bundle is handed over as a copy of its own (a view would pin the buffer it was sliced from), and the
 * server's properties that name the credentials are cleared once it is built.
 */
export function createServerFor (tls: SecureListenTls, handshakeMs: number): TlsServer {
  let server: TlsServer
  try {
    server = createTlsServer({
      ...(tls.cert === undefined ? {} : { cert: tls.cert }),
      ...(tls.key === undefined ? {} : { key: tls.key }),
      ...(tls.pfx === undefined ? {} : { pfx: Buffer.from(tls.pfx) }),
      ...(tls.passphrase === undefined ? {} : { passphrase: tls.passphrase }),
      ...(tls.ca === undefined ? {} : { ca: typeof tls.ca === 'string' ? tls.ca : [...tls.ca] }),
      requestCert: tls.requestCert === true,
      rejectUnauthorized: tls.rejectUnauthorized !== false,
      // No tickets, and no `newSession` or `resumeSession` listener to give the runtime a session store: a listener that
      // asks for a client certificate must see one in every handshake (`handshakeOf`).
      secureOptions: cryptoConstants.SSL_OP_NO_TICKET,
      ...(tls.alpnProtocols === undefined ? {} : { ALPNProtocols: [...tls.alpnProtocols] }),
      handshakeTimeout: handshakeMs
    })
  } catch (error) {
    throw credentialsRefusal(tls, error)
  }
  forgetCredentials(server)
  return server
}

/** Subject on one line, however Node spelled it. */
function oneLine (subject: string): string {
  return subject.split('\n').filter((line) => line !== '').join(', ').slice(0, SUBJECT_CHARS)
}

/** The served certificate's subject and expiry from its PEM, read once at listen time. Absent for a `pfx`, and for PEM the runtime then reads differently. */
function pemFacts (tls: SecureListenTls): { subject: string, validTo: string } | undefined {
  if (tls.cert === undefined) return undefined
  try {
    const certificate = new X509Certificate(tls.cert)
    return { subject: oneLine(certificate.subject), validTo: certificate.validTo }
  } catch {
    return undefined
  }
}

/** A `pfx` listener's own certificate, as the first completed handshake reports it. */
function servedFacts (socket: TLSSocket): { subject: string, validTo: string } | undefined {
  const served = socket.getCertificate()
  if (served === null || !('subject' in served) || typeof served.valid_to !== 'string') return undefined
  const subject = Object.entries(served.subject).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([field, value]) => `${field}=${value}`).join(', ')
  return { subject: subject.slice(0, SUBJECT_CHARS), validTo: served.valid_to }
}

/** The runtime's own code for a failed handshake, or a fixed word: never its message, which can carry what the peer sent. */
function failureCode (error: unknown, socket: TLSSocket | undefined): string {
  const code = (socket === undefined ? undefined : authorizationErrorOf(socket)) ?? errnoOf(error)
  return code !== undefined && ERROR_CODE.test(code) ? code : 'ERR_TLS_HANDSHAKE_FAILED'
}

/**
 * What the handshake established. `authorized` is the runtime's verdict only while a certificate was presented in THIS
 * handshake: Node reports a resumed TLS 1.3 session as verified (`X509_V_OK`) though nothing was checked, so a client with
 * none, or one that failed, would otherwise read as authorized. The listener offers no resumption (`createServerFor`);
 * this is the second line.
 */
export function handshakeOf (socket: TLSSocket): AcceptedHandshake {
  const peerCertificate = toPeerCertificate(socket.getPeerCertificate())
  const unverified = !socket.authorized ? undefined : socket.isSessionReused() ? 'ERR_TLS_SESSION_REUSED' : peerCertificate === null ? 'ERR_TLS_NO_PEER_CERTIFICATE' : undefined
  const authorizationError = unverified ?? authorizationErrorOf(socket)
  const alpnProtocol: string | false = typeof socket.alpnProtocol === 'string' ? socket.alpnProtocol : false
  const servername: string | false = typeof socket.servername === 'string' && socket.servername !== '' ? socket.servername : false
  const facts = { authorized: socket.authorized && unverified === undefined, alpnProtocol, peerCertificate, servername }
  return authorizationError === undefined ? facts : { ...facts, authorizationError }
}

function wrapEstablished (connection: Established): AcceptedSecureDialed {
  const { socket, handshake, peer } = connection
  // From here on our side stays open once the peer has ended its own. One that leaves while it waits in the queue is let go of.
  socket.allowHalfOpen = true
  return {
    readable: socketReadable(socket),
    writable: socketWritable(socket, connection.raw),
    ...peer,
    ...handshake,
    setNoDelay: async (on) => { socket.setNoDelay(on) },
    setKeepAlive: async (on, initialDelayMs) => { socket.setKeepAlive(on, initialDelayMs) },
    destroy: async (reason) => { await destroySecureSocket(connection.raw, socket, reason) }
  }
}

/** A handshake the listener started. `attemptOf` finds it again from the TLS socket Node reports. */
interface Attempt {
  readonly raw: Socket
  /** The first of success, failure, deadline and cancel wins and the rest find it settled: false for them. */
  readonly settle: () => boolean
  /** Settles it as neither a failure nor a success, and resets the connection: the listener is going away. */
  readonly cancel: () => void
}

/**
 * The attempt a TLS socket belongs to, through Node's `_parent` field, the raw socket it wraps. Not documented, which
 * is why the real-handshake tests in ./tests/tls-listen-adapter.test.ts are the guard on a runtime change, and why
 * its absence only costs the failure count its accuracy: the slot is released by the attempt's own deadline.
 */
function attemptOf (socket: TLSSocket, attempts: WeakMap<Socket, Attempt>): Attempt | undefined {
  const parent = (socket as unknown as { _parent?: unknown })._parent
  return parent instanceof Socket ? attempts.get(parent) : undefined
}

/** Builds a `ListenSecure`. `tuning` exists only for tests -- see `ListenSecureTuning`. */
export function createListenSecure (tuning: ListenSecureTuning = {}): ListenSecure {
  const handshakeMs = tuning.handshakeMs ?? LIMITS.secureHandshakeMs
  const maxHandshakes = tuning.maxHandshakes ?? MAX_HANDSHAKES_IN_PROGRESS
  const maxPerAddress = tuning.maxPerAddress ?? MAX_PENDING_PER_ADDRESS
  const capsLoopback = tuning.capsLoopback === true

  return async (ranges, signal, scope, tls, taken, family, ownsIpv4, chosen) => {
    // Before the main thread loads them: what takes longer than the deadline to decrypt never reaches it.
    const probe = await probeCredentials(tls, tuning.credentialMs === undefined ? {} : { deadlineMs: tuning.credentialMs })
    if (!probe.loads) throw credentialsRefusal(tls, { code: probe.code })
    const tlsServer = createServerFor(tls, handshakeMs)
    const served = pemFacts(tls)
    // A boolean, so no handler below keeps `tls`, and with it the key and the passphrase, alive for the listener's life.
    const readCertificateFromHandshake = tls.cert === undefined
    // Paused: a byte read here, before the TLS layer owns the handle, would be one the handshake never sees.
    const { servers, address } = await bindTcpServer(ranges, signal, scope, { pauseOnConnect: true }, taken, family, ownsIpv4, chosen)

    const accepts = createAcceptQueue<Established, AcceptedSecureDialed>(wrapEstablished)
    const waiting: Socket[] = []
    const handshaking = new Set<Attempt>()
    const attempts = new WeakMap<Socket, Attempt>()
    const peers = new WeakMap<Socket, Established['peer']>()
    const pendingKeys = new WeakMap<Socket, string | undefined>()
    let hasRoom = (): boolean => true
    let failed = 0
    let lastErrorCode: string | undefined
    let servedByHandshake: { subject: string, validTo: string } | undefined

    /** Connections held in any stage, which the accept queue bound covers in all. */
    const held = (): number => waiting.length + handshaking.size + accepts.size

    /** Read once a connection, at its arrival: a flood compares each arrival with every pending one, and parsing two addresses each time would take the main thread's time. */
    const keyOf = (raw: Socket): string | undefined => {
      if (!pendingKeys.has(raw)) pendingKeys.set(raw, pendingKey(raw.remoteAddress, raw.localAddress))
      return pendingKeys.get(raw)
    }

    /** Connections from `from`'s peer that wait for a slot or run a handshake: at most the accept queue bound to look through (one destroyed before its address was read has none to match). */
    function pendingFrom (from: Socket): number {
      const key = keyOf(from)
      let count = 0
      for (const raw of waiting) if (keyOf(raw) === key) count += 1
      for (const attempt of handshaking) if (keyOf(attempt.raw) === key) count += 1
      return count
    }

    function startWaiting (): void {
      while (!accepts.ended && handshaking.size < maxHandshakes) {
        const raw = waiting.shift()
        if (raw === undefined) return
        if (!raw.destroyed) handshake(raw)
      }
    }

    /** A failure of one handshake: counted, with the runtime's code, and the raw connection reset. */
    function failHandshake (attempt: Attempt | undefined, code: string, socket?: TLSSocket): void {
      if (attempt !== undefined && !attempt.settle()) { socket?.destroy(); return }
      failed += 1
      lastErrorCode = code
      if (attempt !== undefined) resetConnection(attempt.raw, socket)
      else socket?.destroy()
      startWaiting()
    }

    function handshake (raw: Socket): void {
      peers.set(raw, { remoteAddress: withoutZone(raw.remoteAddress ?? ''), remotePort: raw.remotePort ?? 0, localAddress: withoutZone(raw.localAddress ?? ''), localPort: raw.localPort ?? 0 })
      let settled = false
      const attempt: Attempt = {
        raw,
        settle: () => {
          if (settled) return false
          settled = true
          clearTimeout(timer)
          handshaking.delete(attempt)
          return true
        },
        cancel: () => { if (attempt.settle()) resetConnection(raw) }
      }
      // The deadline as a whole: Node's own `handshakeTimeout` is one of quiet, which a client trickling a byte at a
      // time never reaches.
      const timer = setTimeout(() => { failHandshake(attempt, 'ERR_TLS_HANDSHAKE_TIMEOUT') }, handshakeMs)
      timer.unref()
      attempts.set(raw, attempt)
      handshaking.add(attempt)
      try {
        tlsServer.emit('connection', raw)
      } catch {
        failHandshake(attempt, 'ERR_TLS_HANDSHAKE_FAILED')
      }
    }

    // The server never listens, so nothing it could report is the app's to act on; an unhandled 'error' would end the main process.
    tlsServer.on('error', () => {})
    tlsServer.on('tlsClientError', (error, socket) => {
      socket.on('error', () => {})
      failHandshake(attemptOf(socket, attempts), failureCode(error, socket), socket)
    })
    tlsServer.on('secureConnection', (socket) => {
      // Absorbs what the peer does to a connection that waits for the app's read.
      socket.on('error', () => {})
      const attempt = attemptOf(socket, attempts)
      const peer = attempt === undefined ? undefined : peers.get(attempt.raw)
      if (attempt === undefined || peer === undefined || !attempt.settle() || accepts.ended) {
        socket.destroy()
        return
      }
      servedByHandshake ??= readCertificateFromHandshake ? servedFacts(socket) : undefined
      const established: Established = { raw: attempt.raw, socket, handshake: handshakeOf(socket), peer }
      socket.once('close', () => { accepts.drop(established) })
      accepts.push(established)
      startWaiting()
    })

    const take = (raw: Socket): void => {
      if (accepts.ended) { resetIncoming(raw); return }
      if ((capsLoopback || !isLoopbackPeer(raw.remoteAddress)) && pendingFrom(raw) >= maxPerAddress) {
        failed += 1
        lastErrorCode = 'ERR_TLS_TOO_MANY_PENDING'
        resetIncoming(raw)
        return
      }
      if (held() >= LISTEN_ACCEPT_QUEUE_LIMIT || !hasRoom()) { resetIncoming(raw); return }
      guardWaiting(raw, () => {
        const index = waiting.indexOf(raw)
        if (index !== -1) waiting.splice(index, 1)
      })
      waiting.push(raw)
      startWaiting()
    }

    /** Every connection still in the listener's hands: the plain listener's reset of what is queued, plus the handshakes. */
    function teardown (reason: CloseReason): void {
      for (const connection of accepts.end(reason)) resetConnection(connection.raw, connection.socket)
      for (const raw of waiting.splice(0)) resetIncoming(raw)
      for (const attempt of [...handshaking]) attempt.cancel()
      tlsServer.close()
    }
    for (const bound of servers) {
      bound.on('connection', take)
      bound.on('error', () => { teardown('failed') })
    }

    return {
      localAddress: address.address,
      localPort: address.port,
      accept: accepts.accept,
      waiting: { count: held, boundBy: (room: () => boolean) => { hasRoom = room } },
      destroy: async (reason) => {
        // Not skipped once ended: a failure of the bound server ends the queue (`teardown`) and leaves the port listening.
        if (!accepts.ended) teardown(reason)
        await Promise.all(servers.map(closeServer))
      },
      facts: (): TlsServerFacts => {
        const subject = served ?? servedByHandshake
        return {
          ...(subject === undefined ? {} : { subject: subject.subject, validTo: subject.validTo }),
          handshakesFailed: failed,
          ...(lastErrorCode === undefined ? {} : { lastErrorCode })
        }
      }
    }
  }
}

/** The production `ListenSecure`: ADR-0120's sixteen handshakes at once, each within `LIMITS.secureHandshakeMs`. Wired in by ../transport/ipc.ts. */
export const listenSecureTcp: ListenSecure = createListenSecure()
