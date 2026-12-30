// Real, minimal Node adapters for createBroker's injected dependencies. No
// `electron` import anywhere here (dialTcp/dialOne/resolveHost need only
// node:net/node:dns) -- src/broker/README.md's rule for this layer -- so
// every one of these is testable against a real local TCP server, with no
// Electron and no mocking. The filesystem half (`nodeFs`, needing only
// node:fs) is ./node-fs-adapter.ts, split out under code-guidelines.md
// Rule 2 -- see that file's own header.

import { lookup } from 'node:dns/promises'
import { connect as netConnect, createServer } from 'node:net'
import type { AddressInfo, Server, ServerOpts, Socket } from 'node:net'
import type { CloseReason } from '../handles/handle-contracts.js'
import type { Dial, DialedSocket, Listen } from '../broker-contracts.js'
import type { PortRange, TakenPort } from '../policy/bind.js'
import { bindFamilies, withoutZone } from './family-bind.js'
import { loopbackAnswers } from './loopback-answers.js'
import type { OwnsIpv4 } from './family-bind.js'
import { createAcceptQueue, LISTEN_ACCEPT_QUEUE_LIMIT } from './accept-queue.js'
import type { Resolver } from '../policy/connect.js'
import { fail, isOrivonErrorLike } from '../errors.js'
import type { BindScope, IpFamily, LookupAddress } from '../../contracts/index.js'
import { socketReadable, socketWritable } from './socket-streams.js'
import { raceAddresses } from './staggered-dial.js'

export { nodeFs } from './node-fs-adapter.js'

function errnoCode (error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String((error as NodeJS.ErrnoException).code) : undefined
}

/** `Resolver` over real DNS. A lookup failure is 'unreachable' (handle-contracts.md), not a broker fault. */
export const resolveHost: Resolver = async (host) => {
  try {
    const answers = await lookup(host, { all: true })
    return answers.map((answer) => answer.address)
  } catch (error) {
    throw fail('unreachable', `could not resolve ${host}`, undefined, errnoCode(error))
  }
}

/**
 * `orivon.net.lookup`'s real DNS call (d-0030) -- the same `dns.lookup`
 * call as `resolveHost` above, `{ all: true }` so every answer comes back
 * in resolver order (`broker-contracts.ts`'s own doc on this field: never
 * re-sorted, never reduced to one). Node's `family` is numeric (`4 | 6`);
 * `LookupAddress.family` is `handles.ts`'s own string convention (ADR-0008)
 * -- this is the one place that translation happens on the broker side,
 * mirrored back to numeric by `orivon-node-shim` one layer up.
 */
export async function resolveLookup (hostname: string): Promise<readonly LookupAddress[]> {
  try {
    const answers = await lookup(hostname, { all: true })
    return answers.map((answer) => ({ address: answer.address, family: answer.family === 6 ? 'IPv6' as const : 'IPv4' as const }))
  } catch (error) {
    throw fail('unreachable', `could not resolve ${hostname}`, undefined, errnoCode(error))
  }
}

/**
 * How long a clean close waits for queued bytes to reach the peer before the
 * socket is destroyed regardless.
 *
 * Without a deadline this path does not end: `socket.end(cb)` fires `cb` only
 * once every queued byte has drained into the peer's receive window, and a
 * peer that simply stops reading never lets that happen -- so the returned
 * promise, and the handle's own `closed`, never settle (open-questions.md
 * A84, reproduced in ./tests/socket-drain.test.ts).
 *
 * AI recommendation, not an owner decision: nothing in contracts/ or
 * handle-contracts.md specifies it. Matched to DIAL_TIMEOUT_MS above, on the
 * same reasoning -- long enough that a genuinely slow but working peer is
 * never cut off, short enough to bound an fd held for nothing.
 */
export const CLOSE_DRAIN_TIMEOUT_MS = 30_000

/**
 * Releases a real Node socket per handle-contracts.ts's CloseReason table:
 *
 *   'closed'/'sessionEnded'  FIN, buffered writes flushed -- socket.end()
 *                            waits for the flush before resolving. The
 *                            relay then lets go of the socket, so the system
 *                            answers whatever else the peer sends with a
 *                            reset, as after close() in any program.
 *                            A flush the deadline cuts short is a reset: a FIN
 *                            would pass a cut stream off as a whole one.
 *   'revoked'/'aborted'      RST, buffered data discarded on both sides --
 *                            resetAndDestroy() is Node's explicit "send an
 *                            RST" API; destroy() alone does not guarantee
 *                            one. Same wire effect for both reasons; only
 *                            who initiated it differs (handle-contracts.ts).
 *   'failed'                 the resource is ALREADY GONE (handle-
 *                            contracts.ts's own CloseReason doc: "release
 *                            the fd and touch the wire not at all; a FIN
 *                            here is a write to a dead descriptor") -- so
 *                            neither end() nor resetAndDestroy(), just
 *                            destroy().
 */
export function destroySocket (
  socket: Socket,
  reason: CloseReason,
  drainTimeoutMs: number = CLOSE_DRAIN_TIMEOUT_MS,
  cut: () => void = () => { resetIncoming(socket) }
): Promise<void> {
  switch (reason) {
    case 'closed':
    case 'sessionEnded':
      return new Promise((resolve) => {
        let settled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        function finish (unsent: boolean): void {
          if (settled) return
          settled = true
          if (timer !== undefined) clearTimeout(timer)
          // Only on the deadline. A socket that ended cleanly has already
          // sent its FIN, and a reset after it would read as a failure.
          if (unsent) cut()
          resolve()
        }
        timer = setTimeout(() => { finish(true) }, drainTimeoutMs)
        timer.unref()
        socket.end(() => { finish(false) })
      })
    case 'revoked':
    case 'aborted':
      resetIncoming(socket)
      return Promise.resolve()
    case 'failed':
      socket.destroy()
      return Promise.resolve()
  }
}

/**
 * How long one whole dial may run, across every address it tries. Node's own
 * `net.connect` has no timeout, and the only other bound in the path is
 * ipc.ts's `withTimeout`, which answers the CALLER but by its own doc does
 * not cancel the work -- so without this a connect to a blackholed address
 * held an fd and a per-origin in-flight slot for the OS SYN timeout (~130s on
 * Linux). One bound for the whole dial, not one per address: the renderer's
 * own `net` budget (preload/surface/control-call.ts) must outlast this, and
 * a per-address bound multiplies past it.
 *
 * AI recommendation, not an owner decision: the value is not specified
 * anywhere in contracts/ or handle-contracts.md, and putting it in LIMITS
 * would be a src/contracts/ change that has to merge on its own.
 *
 * EXPORTED so ./tls-adapter.ts's dial-and-handshake race reuses this exact
 * bound rather than a second copy of 30_000 that could drift from it.
 */
export const DIAL_TIMEOUT_MS = 30_000

/**
 * How long one address's attempt runs alone before the next address starts
 * beside it. Node's own `autoSelectFamily` default (250 ms).
 */
export const DIAL_STAGGER_MS = 250

/**
 * A TCP connection to `address`, leaving from `localPort` when the app chose one. `allowHalfOpen` leaves our side open once the peer
 * has ended its own, as handle-contracts.md's close table has it: a server reads a request to its end and then answers it.
 */
export function openTcp (address: string, port: number, localPort: number | undefined, allowHalfOpen = false): Socket {
  return netConnect({ host: address, port, allowHalfOpen, ...(localPort === undefined ? {} : { localPort }) })
}

/**
 * The refusal for a chosen `localPort` the system will not give: held at bind
 * time, or (`EADDRNOTAVAIL` from the connect) already joined to that very
 * destination. Undefined for every other failure.
 */
export function portInUse (error: unknown, localPort: number | undefined): Error | undefined {
  if (localPort === undefined) return undefined
  const { code, syscall } = error as NodeJS.ErrnoException
  if (code !== 'EADDRINUSE' && !(code === 'EADDRNOTAVAIL' && syscall === 'connect')) return undefined
  return fail('limit', 'the chosen port is in use', undefined, 'EADDRINUSE')
}

/** What a race over several addresses reports when one of them found the chosen port taken (./staggered-dial.ts). */
export function isPortRefusal (error: unknown): boolean {
  return isOrivonErrorLike(error) && error.code === 'limit'
}

/**
 * One dial attempt. `readable`/`writable` are real WHATWG streams
 * (./socket-streams.ts's own hand-written adapter, not `node:stream`'s
 * `Duplex.toWeb` -- see that file's header and README.md's Design notes for
 * why) so `DialedSocket`'s type is honestly satisfied -- `broker.net.connect`
 * cannot type-check otherwise -- even though nothing on the control channel
 * forwards them to a renderer directly (../transport/relay/port-pump.ts
 * relays `readable`'s bytes over a MessageChannelMain port instead; see
 * ../transport/ipc.ts).
 */
function dialOne (address: string, port: number, signal: AbortSignal, localPort?: number): Promise<DialedSocket> {
  return new Promise((resolve, reject) => {
    const socket = openTcp(address, port, localPort, true)
    const onAbort = (): void => {
      socket.destroy()
      reject(fail('revoked', 'the dial was abandoned'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    const settle = (): void => { signal.removeEventListener('abort', onAbort) }

    socket.once('error', (error: NodeJS.ErrnoException) => {
      settle()
      // A fresh message, not error.message -- Node's own carries the
      // address and port back verbatim, and index.ts's mapIoError only
      // rewrites messages for errors it maps itself, not ones already
      // shaped like an OrivonError (isOrivonErrorLike passes those through
      // unchanged). Matching resolveHost's pattern just above: the errno
      // survives as platformCode, the raw string does not.
      reject(portInUse(error, localPort) ?? fail('unreachable', `could not connect to ${address}:${port}`, undefined, error.code))
    })
    socket.once('connect', () => {
      settle()
      resolve({
        readable: socketReadable(socket),
        writable: socketWritable(socket),
        remoteAddress: socket.remoteAddress ?? address,
        remotePort: socket.remotePort ?? port,
        localAddress: socket.localAddress ?? '',
        localPort: socket.localPort ?? 0,
        setNoDelay: async (on) => { socket.setNoDelay(on) },
        setKeepAlive: async (on, initialDelayMs) => { socket.setKeepAlive(on, initialDelayMs) },
        destroy: async (reason) => { await destroySocket(socket, reason) }
      })
    })
  })
}

/**
 * `Dial` over real TCP. Races `addresses` (families interleaved, a new one
 * every DIAL_STAGGER_MS or as soon as one fails), first success wins, all
 * bounded by one DIAL_TIMEOUT_MS. See README.md's Design notes for why.
 * `localPort`, when given, binds every attempt to that port on the wildcard
 * address first; the adapter takes it as it is, the caller owns the rule.
 * Windows refuses a second socket bound to a port another holds: an address
 * refused that way is tried again once the attempts beside it are over.
 */
export const dialTcp: Dial = async (addresses, port, signal, localPort) => await raceAddresses(
  addresses,
  (address, attemptSignal) => dialOne(address, port, attemptSignal, localPort),
  {
    signal,
    preferred: isPortRefusal,
    // Windows holds a port for one socket at a time, so an address started beside another is refused it.
    retryAfterOthers: isPortRefusal,
    deadlineMs: DIAL_TIMEOUT_MS,
    staggerMs: DIAL_STAGGER_MS,
    timeoutError: () => fail('timeout', `connecting to port ${String(port)} exceeded ${String(DIAL_TIMEOUT_MS)}ms`),
    discard: async (dialed) => { await dialed.destroy('aborted') }
  }
)

/**
 * Wraps a just-accepted raw socket the same way `dialOne` wraps a dialled
 * one -- same ./socket-streams.ts construction, same `destroySocket` close
 * table, because an accepted connection and a dialled one are the same kind
 * of live TCP socket once established (handle-contracts.md's "TcpSocket"
 * section draws no distinction). Sharing `DialedSocket` as the shape for
 * both, rather than a second near-identical interface, is Rule 3 applied to
 * the type as well as the function.
 */
export function wrapAccepted (socket: Socket): DialedSocket {
  return {
    readable: socketReadable(socket),
    writable: socketWritable(socket),
    remoteAddress: withoutZone(socket.remoteAddress ?? ''),
    remotePort: socket.remotePort ?? 0,
    localAddress: withoutZone(socket.localAddress ?? ''),
    localPort: socket.localPort ?? 0,
    setNoDelay: async (on) => { socket.setNoDelay(on) },
    setKeepAlive: async (on, initialDelayMs) => { socket.setKeepAlive(on, initialDelayMs) },
    destroy: async (reason) => { await destroySocket(socket, reason) }
  }
}

/**
 * One listen attempt, on a fresh `net.Server` -- a new instance per attempt
 * rather than retrying `.listen()` on one, so a failed attempt never leaves
 * an ambiguous "is this instance still usable" question behind. Resolves
 * once listening, rejects on any error (including EADDRINUSE, which the
 * caller retries against a different port) -- same shape as
 * ./udp-adapter.ts's `bindOne`, and no `server.close()` call on the failure
 * path to match it: Node's own `_setupListenHandle` already releases the
 * fd before emitting `'error'` when a listen attempt fails, so this server
 * never held one to release.
 */
function listenOne (server: Server, port: number, address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = (): void => { server.removeListener('error', onError) }
    const onError = (error: Error): void => { cleanup(); reject(error) }
    server.once('error', onError)
    const listening = (): void => { cleanup(); resolve() }
    if (address.includes(':')) server.listen({ port, host: address, ipv6Only: true }, listening)
    else server.listen(port, address, listening)
  })
}

/**
 * Binds listening sockets inside `ranges` and nowhere else, on one port for
 * every address `scope` and `family` name (./family-bind.ts), with the same
 * meanings `bindUdp` gives them. `servers` holds one, or two under `'both'`;
 * the caller takes connections from each. Shared by `listenTcp` and
 * ./tls-listen-adapter.ts's secure listener, which differ only in what they
 * do with each connection.
 *
 * A port `taken` names is tried as no other: it counts as an attempt and fails as a port
 * another program holds does, so a named one answers `EADDRINUSE` and a random pick moves on.
 */
export async function bindTcpServer (
  ranges: readonly PortRange[],
  signal: AbortSignal,
  scope: BindScope,
  serverOptions: ServerOpts = {},
  taken?: TakenPort,
  family: IpFamily = 'ipv4',
  ownsIpv4?: OwnsIpv4,
  chosen?: string
): Promise<{ readonly servers: readonly Server[], readonly address: Pick<AddressInfo, 'address' | 'port'> }> {
  const { sockets, address, port } = await bindFamilies<Server>({
    ranges,
    family,
    scope,
    signal,
    taken,
    ownsIpv4,
    address: chosen,
    // Elsewhere the runtime listens with an address reuse that lets 127.0.0.1 be taken beside 0.0.0.0.
    anyKeepsLoopback: process.platform === 'linux',
    answers: loopbackAnswers,
    open: async (at, port) => {
      const server = createServer(serverOptions)
      await listenOne(server, port, at)
      return server
    },
    close: closeServer
  })
  return { servers: sockets, address: { address, port } }
}

/**
 * Stops `server` listening; a server already closed counts as stopped. The port is let go of in the call. The connections it took
 * are not waited for, as `server.close()`'s own callback would: each is a handle of its own, which the app may keep for as long as
 * it likes, and which stays open when its peer has ended.
 */
export async function closeServer (server: Server): Promise<void> {
  server.close()
}

/**
 * Every not-yet-claimed raw connection is torn down with the same
 * guaranteed-RST call `destroySocket`'s own 'revoked'/'aborted' branch uses:
 * plain `.destroy()` does not guarantee a wire RST, only `resetAndDestroy()`
 * does -- and a socket the app was never told about is never worth a
 * graceful FIN.
 *
 * A TLS socket's handle is the TLS layer, not the TCP one, so `resetAndDestroy()`
 * throws on it (`ERR_INVALID_HANDLE_TYPE`): it is destroyed instead, which still
 * ends the connection. An RST through the TCP socket under it is
 * ./tls-listen-adapter.ts's, which holds that socket.
 */
export function resetIncoming (socket: Socket): void {
  if (finUnderWay(socket)) { socket.destroy(); return }
  try {
    if (typeof socket.resetAndDestroy === 'function') socket.resetAndDestroy()
    else socket.destroy()
  } catch {
    socket.destroy()
  }
}

/**
 * This side has ended and the system has not yet taken its FIN, for about one
 * turn. A reset is impossible then: libuv refuses it (`EINVAL`), and Node lets
 * go of the handle with the socket still open, for good. `destroy()` closes it,
 * and the peer sees the end it was being told of anyway. With writes still
 * queued the FIN has not been asked for, and a reset works.
 */
function finUnderWay (socket: Socket): boolean {
  return socket.writableEnded && !socket.writableFinished && socket.writableLength === 0
}

/**
 * A reset the peer sees as an RST, for a TCP connection that may carry TLS.
 * `resetAndDestroy()` on the TLS socket throws `ERR_INVALID_HANDLE_TYPE`, since
 * its handle is the TLS layer and not the TCP one, so the RST goes through the
 * raw socket that owns the TCP handle.
 *
 * The TLS socket is destroyed only once the raw one has closed: destroying it in
 * the same turn as the reset crashed the process natively (measured, Node 24),
 * the TLS layer using a handle the reset had just closed.
 */
export function resetConnection (raw: Socket, socket?: Socket): void {
  // The TLS socket is the one that ends; destroying it closes the raw one under it.
  if (socket !== undefined && finUnderWay(socket)) { socket.destroy(); return }
  const wasDestroyed = raw.destroyed
  resetIncoming(raw)
  if (socket === undefined) return
  // `raw.closed` cannot tell: it is already true here, with the handle's close still to come.
  if (wasDestroyed) setImmediate(() => { socket.destroy() })
  else raw.once('close', () => { socket.destroy() })
}

/** `destroySocket` for a TLS connection, whose abrupt reasons need the raw socket under it. */
export async function destroySecureSocket (raw: Socket, socket: Socket, reason: CloseReason): Promise<void> {
  if (reason === 'revoked' || reason === 'aborted') { resetConnection(raw, socket); return }
  await destroySocket(socket, reason, CLOSE_DRAIN_TIMEOUT_MS, () => { resetConnection(raw, socket) })
}

/**
 * A raw connection that waits carries no listener at all until a read
 * hands it to `wrapAccepted`, whose own `socketReadable`/`socketWritable`
 * attach theirs synchronously. Node's rule for `'error'` is to rethrow when
 * an emitter has zero listeners for it, so a peer that resets a waiting
 * connection before the read would otherwise reach `index.ts`'s
 * `uncaughtException` policy and take the whole process down. This no-op
 * listener absorbs that, and `onClose` lets the caller drop a torn-down
 * connection so a later read never hands the app a dead socket.
 */
export function guardWaiting (socket: Socket, onClose: () => void): void {
  socket.on('error', () => {})
  socket.once('close', onClose)
}

/**
 * `Listen` over real TCP: `bindTcpServer`'s listener, each connection
 * queued raw for the app's next read.
 */
export const listenTcp: Listen = async (ranges: readonly PortRange[], signal, scope, taken, family, ownsIpv4, chosen) => {
  const { servers, address } = await bindTcpServer(ranges, signal, scope, { allowHalfOpen: true }, taken, family, ownsIpv4, chosen)
  const waiting = new Set<Socket>()
  const accepts = createAcceptQueue<Socket, DialedSocket>((socket) => { waiting.delete(socket); return wrapAccepted(socket) })
  let hasRoom = (): boolean => true

  for (const bound of servers) {
    bound.on('connection', (socket) => {
      // A read already waiting takes it at once, with no queue to bound.
      if (accepts.ended || (!accepts.reading && (accepts.size >= LISTEN_ACCEPT_QUEUE_LIMIT || !hasRoom()))) { resetIncoming(socket); return }
      if (!accepts.reading) {
        waiting.add(socket)
        guardWaiting(socket, () => { waiting.delete(socket); accepts.drop(socket) })
        // A peer that left without a word: our side, open still, would keep its place in the queue. One that sent anything first does not
        // end until that is read.
        socket.once('end', () => { if (waiting.has(socket)) socket.destroy() })
      }
      accepts.push(socket)
    })
    // A listening socket dying underneath us (EMFILE on a later accept, for
    // instance) must not vanish silently -- every waiter, and every future
    // accept(), is failed the same way an explicit destroy() would fail them,
    // per outcomeFor('failed').
    bound.on('error', () => {
      for (const queued of accepts.end('failed')) resetIncoming(queued)
    })
  }

  async function destroy (reason: CloseReason): Promise<void> {
    // Never delivered to the app as a handle, so there is nothing here a
    // flushing reason could truncate -- unlike an established socket's own
    // write queue (../README.md's "unlink hook" design note), an unclaimed
    // raw connection is reset regardless of `reason`.
    for (const socket of accepts.end(reason)) resetIncoming(socket)
    // Closed even when the queue had already ended: the server's own failure ends it and leaves the port listening.
    await Promise.all(servers.map(closeServer))
  }

  return { localAddress: address.address, localPort: address.port, accept: accepts.accept, destroy, waiting: { count: () => accepts.size, boundBy: (room) => { hasRoom = room } } }
}
