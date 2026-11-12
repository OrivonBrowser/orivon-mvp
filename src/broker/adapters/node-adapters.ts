// Real, minimal Node adapters for createBroker's injected dependencies. No
// `electron` import anywhere here (dialTcp/dialOne/resolveHost need only
// node:net/node:dns) -- src/broker/README.md's rule for this layer -- so
// every one of these is testable against a real local TCP server, with no
// Electron and no mocking. The filesystem half (`nodeFs`, needing only
// node:fs) is ./node-fs-adapter.ts, split out under code-guidelines.md
// Rule 2 -- see that file's own header.

import { lookup } from 'node:dns/promises'
import { connect as netConnect, createServer } from 'node:net'
import type { Server, Socket } from 'node:net'
import type { CloseReason } from '../handles/handle-contracts.js'
import type { Dial, DialedSocket, Listen, ListenedServer } from '../broker-contracts.js'
import type { PortRange } from '../policy/bind.js'
import { bindAddressFor } from '../policy/bind-scope.js'
import { countPorts, portAt, randomStart } from './port-pick.js'
import type { Resolver } from '../policy/connect.js'
import { fail, isOrivonErrorLike } from '../errors.js'
import type { LookupAddress } from '../../contracts/index.js'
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
 *                            waits for the flush before resolving.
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
  drainTimeoutMs: number = CLOSE_DRAIN_TIMEOUT_MS
): Promise<void> {
  switch (reason) {
    case 'closed':
    case 'sessionEnded':
      return new Promise((resolve) => {
        let settled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        function finish (destroy: boolean): void {
          if (settled) return
          settled = true
          if (timer !== undefined) clearTimeout(timer)
          // Only on the deadline. A socket that ended cleanly has already
          // sent its FIN, and destroying it afterwards is how a clean close
          // turns into an RST the peer reads as a failure.
          if (destroy) socket.destroy()
          resolve()
        }
        timer = setTimeout(() => { finish(true) }, drainTimeoutMs)
        timer.unref()
        socket.end(() => { finish(false) })
      })
    case 'revoked':
    case 'aborted':
      if (typeof socket.resetAndDestroy === 'function') socket.resetAndDestroy()
      else socket.destroy()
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
    const socket = netConnect({ host: address, port, ...(localPort !== undefined && { localPort }) })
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
      reject(fail('unreachable', `could not connect to ${address}:${port}`, undefined, error.code))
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
 * Attempts from one port run one at a time, the next address after the
 * previous failed: Windows refuses a second socket bound to a port another
 * holds, so a second address tried beside the first would fail at the bind
 * instead of connecting.
 */
export const dialTcp: Dial = async (addresses, port, signal, localPort) => await raceAddresses(
  addresses,
  (address, attemptSignal) => dialOne(address, port, attemptSignal, localPort),
  {
    signal,
    deadlineMs: DIAL_TIMEOUT_MS,
    staggerMs: DIAL_STAGGER_MS,
    oneAtATime: localPort !== undefined,
    timeoutError: () => fail('timeout', `connecting to port ${String(port)} exceeded ${String(DIAL_TIMEOUT_MS)}ms`),
    discard: async (dialed) => { await dialed.destroy('aborted') }
  }
)

/** How many ports to try inside the granted ranges before giving up. Matches bindUdp's own bound. */
const LISTEN_BIND_ATTEMPTS = 64

/**
 * How many accepted-but-not-yet-claimed connections one listening socket
 * holds before it refuses new ones outright, rather than queueing them
 * without limit.
 *
 * NOT THE SPECIFICATION'S OS-LEVEL BACKPRESSURE, and this is a real
 * deviation, flagged rather than smoothed over. handle-contracts.md's
 * conformance item 7 wants the OS listen backlog itself to apply pressure
 * once the app stops reading `connections` -- but vanilla Node `net` accepts
 * a connection and fires `'connection'` unconditionally the moment the OS
 * hands one over; there is no public API to defer the `accept()` syscall
 * itself independent of app readiness (checked against Node's own `lib/
 * net.js`, not assumed -- `pauseOnConnect` pauses an accepted SOCKET's data
 * flow, not the listener's accept loop). This bound is the fallback that
 * keeps an unread `connections` stream from pinning unbounded memory in the
 * main process regardless: past it, a new arrival is reset rather than
 * queued -- see ../README.md, Design notes, for the full reasoning and the
 * open question this is filed under.
 */
const LISTEN_ACCEPT_QUEUE_LIMIT = 64

interface AcceptWaiter {
  readonly resolve: (value: DialedSocket | null) => void
  readonly reject: (error: unknown) => void
}

/**
 * What a pending or future `accept()` resolves to for a given CloseReason --
 * shared by the waiter-settling code in `destroy()` and by `accept()` itself
 * for a call arriving after the server is already gone (Rule 3: one
 * implementation of "what does this reason mean to a caller", not two).
 *
 * 'closed'/'sessionEnded' are graceful: the app (or the session) chose to
 * stop, so `accept()` resolves null, the ReadableStream's own EOF signal.
 * Everything else is abrupt, and the CloseReason table
 * (../handles/handle-contracts.ts) requires "every promise the app is
 * currently awaiting on that handle" to REJECT with the terminal reason --
 * a pending `accept()` is exactly such a promise, and the generic handle-
 * table cascade has no reference to this ReadableStream's own pull promise
 * to reject it any other way.
 */
function outcomeFor (reason: CloseReason): { ok: true, value: null } | { ok: false, error: ReturnType<typeof fail> } {
  if (reason === 'closed' || reason === 'sessionEnded') return { ok: true, value: null }
  if (reason === 'failed') return { ok: false, error: fail('internal', 'the listening socket failed') }
  return { ok: false, error: fail('revoked', 'the grant authorising this listen was withdrawn') }
}

/**
 * Wraps a just-accepted raw socket the same way `dialOne` wraps a dialled
 * one -- same ./socket-streams.ts construction, same `destroySocket` close
 * table, because an accepted connection and a dialled one are the same kind
 * of live TCP socket once established (handle-contracts.md's "TcpSocket"
 * section draws no distinction). Sharing `DialedSocket` as the shape for
 * both, rather than a second near-identical interface, is Rule 3 applied to
 * the type as well as the function.
 */
function wrapAccepted (socket: Socket): DialedSocket {
  return {
    readable: socketReadable(socket),
    writable: socketWritable(socket),
    remoteAddress: socket.remoteAddress ?? '',
    remotePort: socket.remotePort ?? 0,
    localAddress: socket.localAddress ?? '',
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
    server.listen(port, address, () => { cleanup(); resolve() })
  })
}

/**
 * `Listen` over real TCP. Binds inside `ranges` and nowhere else, and picks
 * the port at random within them for the same reason `bindUdp` does (A88).
 * `scope` picks the interface (`bindAddressFor`): `'local'` is `127.0.0.1`
 * and only `'network'` is `0.0.0.0`.
 *
 * IPv4 ONLY IN v0, matching `bindUdp`'s own scope note: nothing in the
 * corpus specifies dual-stack for a listening socket either, and IPv4
 * keeps this half of `net.*` consistent with the other.
 */
export const listenTcp: Listen = async (ranges: readonly PortRange[], signal, scope) => {
  if (signal.aborted) throw fail('revoked', 'the grant authorising this listen was withdrawn')
  const total = countPorts(ranges)
  if (total === 0) throw fail('internal', 'no granted port ranges to listen within')
  const bindAddress = bindAddressFor(scope)

  let server: Server | undefined
  let lastError: unknown
  const start = randomStart(total)
  const attempts = Math.min(LISTEN_BIND_ATTEMPTS, total)
  for (let attempt = 0; attempt < attempts && !signal.aborted; attempt += 1) {
    const candidate = createServer()
    try {
      await listenOne(candidate, portAt(ranges, (start + attempt) % total), bindAddress)
      server = candidate
      lastError = undefined
      break
    } catch (error) {
      lastError = error
    }
  }

  if (signal.aborted) {
    if (server !== undefined) await new Promise<void>((resolve) => { server!.close(() => resolve()) })
    throw fail('revoked', 'the grant authorising this listen was withdrawn')
  }
  if (server === undefined) {
    // 'limit', not 'unreachable': every port the grant covers is taken,
    // which is a resource exhaustion the app can act on -- matching
    // bindUdp's own reasoning for the UDP sibling of this failure.
    throw fail('limit', 'no free port in the granted range', undefined, errnoCode(lastError))
  }
  // A separate `const` from here on: `server` is a `let` narrowed above, and
  // TypeScript does not carry that narrowing into the closures below, which
  // may run long after this function returns.
  const bound = server

  const address = bound.address()
  if (address === null || typeof address === 'string') {
    bound.close()
    throw fail('internal', 'a listening TCP server reported no address')
  }

  const queue: Socket[] = []
  const waiters: AcceptWaiter[] = []
  let destroyed = false
  let terminalReason: CloseReason | undefined

  // Every not-yet-claimed raw connection below is torn down with the same
  // guaranteed-RST call `destroySocket`'s own 'revoked'/'aborted' branch
  // uses, for the same reason: plain `.destroy()` does not guarantee a wire
  // RST, only `resetAndDestroy()` does -- and a socket the app was never
  // told about is never worth a graceful FIN.
  function resetIncoming (socket: Socket): void {
    if (typeof socket.resetAndDestroy === 'function') socket.resetAndDestroy()
    else socket.destroy()
  }

  /**
   * A queued connection carries no listener at all until `accept()` later
   * hands it to `wrapAccepted`, whose own `socketReadable`/`socketWritable`
   * attach theirs synchronously. Node's rule for `'error'` is to rethrow when
   * an emitter has zero listeners for it, so a peer that resets a queued
   * connection before `accept()` would otherwise reach `index.ts`'s
   * `uncaughtException` policy and take the whole process down. This no-op
   * listener absorbs that; `wrapAccepted`'s own listener joins it once the
   * socket is actually accepted; and the matching `'close'` listener drops a
   * torn-down connection out of `queue` so a later `accept()` never hands the
   * app a dead socket.
   */
  function guardQueued (socket: Socket): void {
    socket.on('error', () => {})
    socket.once('close', () => {
      const index = queue.indexOf(socket)
      if (index !== -1) queue.splice(index, 1)
    })
  }

  bound.on('connection', (socket) => {
    if (destroyed) { resetIncoming(socket); return }
    const waiter = waiters.shift()
    if (waiter !== undefined) { waiter.resolve(wrapAccepted(socket)); return }
    if (queue.length >= LISTEN_ACCEPT_QUEUE_LIMIT) { resetIncoming(socket); return }
    guardQueued(socket)
    queue.push(socket)
  })
  // The listening socket itself dying underneath us (EMFILE on a later
  // accept, for instance) must not vanish silently -- every waiter, and
  // every future accept(), is failed the same way an explicit destroy()
  // would fail them, per outcomeFor('failed').
  bound.on('error', () => {
    if (destroyed) return
    destroyed = true
    terminalReason = 'failed'
    for (const waiter of waiters.splice(0)) waiter.reject(fail('internal', 'the listening socket failed'))
    for (const queued of queue.splice(0)) resetIncoming(queued)
  })

  async function destroy (reason: CloseReason): Promise<void> {
    if (destroyed) return
    destroyed = true
    terminalReason = reason
    const outcome = outcomeFor(reason)
    for (const waiter of waiters.splice(0)) {
      if (outcome.ok) waiter.resolve(outcome.value)
      else waiter.reject(outcome.error)
    }
    // Never delivered to the app as a handle, so there is nothing here a
    // flushing reason could truncate -- unlike an established socket's own
    // write queue (../README.md's "unlink hook" design note), an unclaimed
    // raw connection is reset regardless of `reason`.
    for (const queued of queue.splice(0)) resetIncoming(queued)
    await new Promise<void>((resolve) => { bound.close(() => resolve()) })
  }

  function accept (): Promise<DialedSocket | null> {
    const queued = queue.shift()
    if (queued !== undefined) return Promise.resolve(wrapAccepted(queued))
    if (destroyed) {
      const outcome = outcomeFor(terminalReason ?? 'failed')
      return outcome.ok ? Promise.resolve(outcome.value) : Promise.reject(outcome.error)
    }
    return new Promise((resolve, reject) => { waiters.push({ resolve, reject }) })
  }

  const listened: ListenedServer = {
    localAddress: address.address,
    localPort: address.port,
    accept,
    destroy
  }
  return listened
}
