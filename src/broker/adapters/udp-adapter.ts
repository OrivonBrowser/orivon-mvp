// `Bind` over real UDP -- the dgram sibling of ./node-adapters.ts's dialTcp,
// in its own file rather than appended to that one because the two share
// nothing but the word "socket" (a dgram.Socket is an EventEmitter, not a
// Duplex, so there is no Duplex.toWeb to lean on). Same purity stance: no
// `electron` import, so every test below runs against a real loopback socket.
//
// See ../README.md, Design notes, for why the inbound queue is charged a
// per-datagram FLOOR, and why `send` returns a value instead of throwing.

import { createSocket } from 'node:dgram'
import type { Socket as DgramSocket } from 'node:dgram'
import type { BindScope, Datagram, OrivonErrorCode } from '../../contracts/index.js'
import { LIMITS } from '../../contracts/index.js'
import type { BoundUdpSocket, SendOutcome } from '../broker-contracts.js'
import type { PortRange, TakenPort } from '../policy/bind.js'
import { bindAddressFor } from '../policy/bind-scope.js'
import { fail, noFreePort } from '../errors.js'
import { mapIoError } from '../io-errors.js'
import { isDatagramTtl } from '../policy/datagram-ttl.js'
import { countPorts, portAt, randomStart, takenPortError } from './port-pick.js'
import { askReceiveBuffer } from './udp-receive-buffer.js'
import { createTtlGate } from './udp-ttl.js'
import type { TtlGate } from './udp-ttl.js'

/** How many ports to try inside the granted ranges before giving up. */
const BIND_ATTEMPTS = 64

function errnoCode (error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String((error as NodeJS.ErrnoException).code) : undefined
}

/**
 * A refused send. The key is OMITTED rather than set to undefined --
 * `exactOptionalPropertyTypes` is on, and `{ platformCode: undefined }` is not
 * the same value as `{}` once this crosses structured clone.
 */
function refused (code: OrivonErrorCode, platformCode?: string): SendOutcome {
  return platformCode === undefined ? { sent: false, code } : { sent: false, code, platformCode }
}

/**
 * One bind attempt. Resolves once the socket is listening, rejects on any
 * error -- including EADDRINUSE, which the caller retries against a different
 * port rather than treating as fatal.
 *
 * Also settles on 'close': a socket closed mid-bind (the abort race in
 * `bindUdp` below) fires neither 'error' nor the bind callback, only 'close'
 * -- verified against real Node dgram sockets, not assumed. Without this,
 * that race left this promise, and `bindUdp`'s, pending forever.
 */
function bindOne (socket: DgramSocket, port: number, address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      socket.removeListener('error', onError)
      socket.removeListener('close', onClose)
    }
    const onError = (error: Error): void => { cleanup(); reject(error) }
    const onClose = (): void => { cleanup(); reject(fail('revoked', 'the socket was closed while binding')) }
    socket.once('error', onError)
    socket.once('close', onClose)
    socket.bind(port, address, () => {
      cleanup()
      resolve()
    })
  })
}

/**
 * Errno values that mean this socket's OWN file descriptor is gone, not that
 * one peer or one packet had a problem. Deliberately narrow, and confirmed so
 * rather than guessed: a throwaway probe against real Linux dgram sockets
 * found that the obvious peer-shaped trigger -- an ICMP port-unreachable
 * answer for a datagram sent to a closed port -- never even reaches an
 * UNCONNECTED socket's 'error' event at all (only a `.connect()`-ed socket
 * sees that, as ECONNREFUSED, and this file never connects one). EBADF is the
 * one condition left that genuinely means nothing further can ever be sent or
 * received on this fd.
 */
const FATAL_SOCKET_ERRNOS: ReadonlySet<string> = new Set(['EBADF'])

/**
 * Wires a bound socket's inbound datagrams to a WHATWG readable, dropping
 * rather than queueing once the window is full.
 *
 * The drop lives HERE, at the one point where a datagram is either taken or
 * not, rather than in the relay: `controller.desiredSize` is the only honest
 * reading of how full the queue actually is, and a second drop point in the
 * relay would mean two places deciding the same thing.
 *
 * Exported so a fake-emitter test can drive its error classification
 * directly -- a real OS is not a reliable way to provoke a specific errno on
 * demand (see FATAL_SOCKET_ERRNOS's own note).
 */
export function readableOf (socket: DgramSocket, dropped: { count: number }, windowBytes: number): ReadableStream<Datagram> {
  return new ReadableStream<Datagram>({
    start (controller) {
      socket.on('message', (data, rinfo) => {
        // `> 0`, not `>= size`: WHATWG lets a queue overshoot its high-water
        // mark by the last chunk enqueued, so the real bound is the window
        // plus at most one maximum datagram. Accepted rather than papered
        // over -- refusing a datagram that would overshoot would mean a
        // 65507-byte packet is undeliverable whenever the queue is nearly
        // full, which is a worse failure than 64 KiB of slack.
        if (controller.desiredSize === null || controller.desiredSize <= 0) {
          dropped.count += 1
          return
        }
        controller.enqueue({
          data: new Uint8Array(data),
          address: rinfo.address,
          port: rinfo.port,
          family: rinfo.family === 'IPv6' ? 'IPv6' : 'IPv4'
        })
      })
      // ONE peer's async error must not end every OTHER peer's traffic on
      // this shared socket -- the same shape A87 already fixed for a
      // policy-denied send, never extended to an OS-reported one. Only
      // FATAL_SOCKET_ERRNOS ends the stream; anything else is a condition
      // this socket cannot tie to one pending datagram, and is dropped the
      // same way a full inbound queue already is -- no error, no event, the
      // socket keeps running for every other peer (DATAGRAM LOSS IS EXPECTED,
      // ../handles/handle-contracts.ts).
      socket.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== undefined && FATAL_SOCKET_ERRNOS.has(error.code)) {
          controller.error(mapIoError(error, 'net'))
        }
      })
    }
  }, {
    highWaterMark: windowBytes,
    // THE FLOOR IS WHAT MAKES ONE STRATEGY ENFORCE BOTH BOUNDS
    // (contracts/ipc.ts's DatagramCreditMessage). The high-water mark is the
    // byte bound; charging every datagram at least `window / count` means a
    // flood of tiny datagrams exhausts the byte budget after exactly
    // `inboundDatagramWindow` of them, so the count bound falls out of the
    // same arithmetic rather than needing a second check that can drift from
    // it. Derived from `windowBytes` rather than fixed, so an injected window
    // keeps its count bound instead of degrading to a pure byte bound.
    size: (datagram) => Math.max(datagram.data.byteLength, windowBytes / LIMITS.inboundDatagramWindow)
  })
}

/**
 * `Bind` over real UDP. Binds inside `ranges` and nowhere else.
 *
 * THE PORT IS PICKED AT RANDOM within the ranges, not sequentially from the
 * lowest. Sequential picking makes an app's port the same on every run, which
 * is a cheap cross-session fingerprint for a browser whose whole pitch is
 * privacy -- and it costs nothing to avoid (A88's own note).
 *
 * `scope` picks the interface (`bindAddressFor`): `'local'` is `127.0.0.1`, only
 * `'network'` is `0.0.0.0`.
 *
 * A port `taken` names is tried as no other: it counts as an attempt and fails as a port
 * another program holds does, so a named one answers `EADDRINUSE` and a random pick moves on.
 *
 * IPv4 ONLY for an app (`udp4`, the default). Nothing specifies
 * the family, and a dual-stack `udp6` socket reports IPv4 peers as
 * IPv4-mapped addresses, which would have to be un-mapped before they could be
 * matched against a `udp.send` pattern -- a rebinding-shaped bug in the making
 * for no benefit. `type: 'udp6'` is for a caller that judges IPv4 addresses
 * itself and writes them inside a translator's prefix (a local node's socket
 * on a network with only IPv6); no app's socket takes it.
 */
export async function bindUdp (
  ranges: readonly PortRange[],
  signal: AbortSignal,
  scope: BindScope,
  taken?: TakenPort,
  windowBytes: number = LIMITS.inboundDatagramWindowBytes,
  type: 'udp4' | 'udp6' = 'udp4'
): Promise<BoundUdpSocket> {
  if (signal.aborted) throw fail('revoked', 'the grant authorising this bind was withdrawn')
  const total = countPorts(ranges)
  if (total === 0) throw fail('internal', 'no granted port ranges to bind within')
  const bindAddress = type === 'udp4' ? bindAddressFor(scope) : scope === 'local' ? '::1' : '::'

  const socket = createSocket({ type })
  // Guarded via closeSocket, not a raw socket.close(): this callback runs
  // inside an AbortSignal listener, so a synchronous ERR_SOCKET_DGRAM_NOT_RUNNING
  // here (a redundant close racing the ones below) would be an uncaught
  // exception on whatever called `signal`'s controller.abort() -- on
  // Electron's main process, that can crash the whole browser rather than
  // just fail one bind.
  const onAbort = (): void => { void closeSocket(socket).catch((error: unknown) => { console.error('[broker] closing an aborted datagram socket failed:', error) }) }
  signal.addEventListener('abort', onAbort, { once: true })

  let lastError: unknown
  const start = randomStart(total)
  for (let attempt = 0; attempt < Math.min(BIND_ATTEMPTS, total); attempt += 1) {
    const port = portAt(ranges, (start + attempt) % total)
    let held = false
    try {
      held = taken?.(port) === true
    } catch (error) {
      // A check that throws ends the bind: nothing is bound, and the socket is closed.
      signal.removeEventListener('abort', onAbort)
      await closeSocket(socket)
      throw error
    }
    if (held) {
      lastError = takenPortError()
      if (signal.aborted) break
      continue
    }
    try {
      await bindOne(socket, port, bindAddress)
      lastError = undefined
      break
    } catch (error) {
      lastError = error
      if (signal.aborted) break
    }
  }

  signal.removeEventListener('abort', onAbort)
  if (signal.aborted) {
    // closeSocket, not socket.close(): onAbort above may already have closed
    // this socket, and closeSocket's own guard is what makes that redundant
    // close safe instead of a synchronous ERR_SOCKET_DGRAM_NOT_RUNNING.
    await closeSocket(socket)
    throw fail('revoked', 'the grant authorising this bind was withdrawn')
  }
  if (lastError !== undefined) {
    await closeSocket(socket)
    // 'limit', not 'unreachable': every port the grant covers is taken, which
    // is a resource exhaustion the app can act on, not an unreachable peer.
    throw noFreePort(errnoCode(lastError))
  }

  askReceiveBuffer(socket)
  const address = socket.address()
  const dropped = { count: 0 }
  const readable = readableOf(socket, dropped, windowBytes)
  const ttlGate = createTtlGate(socket)

  const bound: BoundUdpSocket = {
    readable,
    localAddress: address.address,
    localPort: address.port,
    get droppedInbound () { return dropped.count },
    send: async (datagram) => await sendOne(socket, ttlGate, datagram),
    // Every CloseReason closes the socket the same way. UDP is connectionless,
    // so there is no FIN to flush and no RST to send -- the whole close table
    // ../handles/handle-contracts.ts specifies for TCP collapses to one case
    // here, and pretending otherwise would be ceremony.
    destroy: async () => {
      ttlGate.close()
      await closeSocket(socket)
    }
  }
  return bound
}

async function sendOne (socket: DgramSocket, ttlGate: TtlGate, datagram: Datagram): Promise<SendOutcome> {
  if (datagram.data.byteLength > LIMITS.maxDatagramBytes) return refused('invalid')
  if (datagram.ttl !== undefined && !isDatagramTtl(datagram.ttl)) return refused('invalid')
  return await ttlGate.run(datagram.ttl, async () => await handOver(socket, datagram))
}

/** Resolves once the system has the datagram or has refused it. */
async function handOver (socket: DgramSocket, datagram: Datagram): Promise<SendOutcome> {
  return await new Promise<SendOutcome>((resolve) => {
    try {
      socket.send(datagram.data, datagram.port, datagram.address, (error) => {
        resolve(error === null || error === undefined
          ? { sent: true }
          : refused('unreachable', errnoCode(error)))
      })
    } catch (error) {
      // socket.send throws SYNCHRONOUSLY on a closed socket and on a malformed
      // address, where the callback is never reached. Absorbed for the same
      // reason a callback error is: a throw out of here reaches the app's
      // writable, and erroring that stream is exactly what SendOutcome exists
      // to avoid.
      resolve(refused('invalid', errnoCode(error)))
    }
  })
}

function closeSocket (socket: DgramSocket): Promise<void> {
  return new Promise((resolve) => {
    try {
      socket.close(() => { resolve() })
    } catch {
      // Already closed. `destroy` must settle exactly once and always
      // (../handles/handle-contracts.ts's DestroyResource), and a second close
      // throwing ERR_SOCKET_DGRAM_NOT_RUNNING is not a failure to report.
      resolve()
    }
  })
}
