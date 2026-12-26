// Dialling for the routed network path, through the origin's socket
// allowance. `installRoutedDial` is SERIALISED into the main world (see
// ./wire.ts's header) and publishes `dial` on the shared slot.
//
// A browser queues requests past its connection limit; it never fails them.
// So a dial refused with 'limit' waits in a FIFO queue and retries when a
// routed socket from this page closes, or after a short back-off (the
// allowance is per origin, and the rate limiter answers 'limit' too), up to a
// bounded wait. README.md's Design notes have the numbers.
//
// A connection a request has finished with may be kept for the next request
// to the same scheme, host and port (`reuse`). Only this page's own closure
// holds the pool, so it is never shared with another page, origin or
// principal, and a connection is dialled, and so checked against the grant
// and the route, once by the broker; what ends a grant or a route ends the
// connection there, and the idle read below sees it end. A kept connection
// holds one of the origin's sockets, so a dial refused 'limit' closes the
// oldest idle one before it queues.
import type { FetchRouteSocket, FetchRouteTarget, InternalNet, RoutedSlot, RoutedSocket } from './types.js'

/** Mirrors the literals `installRoutedDial` keeps inside its own body; see ./wire.ts's ROUTED_MAX_HEAD_BYTES for why they exist twice. */
export const ROUTED_QUEUE_MAX_WAIT_MS = 120_000
export const ROUTED_LIMIT_RETRY_MS = 500
export const ROUTED_POOL_IDLE_MS = 10_000
export const ROUTED_POOL_PER_HOST = 6
export const ROUTED_POOL_PER_LOOPBACK_HOST = 16
export const ROUTED_POOL_MAX = 32

export function installRoutedDial (
  isAppTab: boolean,
  target: FetchRouteTarget = typeof window === 'undefined' ? {} : window as unknown as FetchRouteTarget
): void {
  'strict in the page'
  if (!isAppTab) return
  const slot = (target as Record<symbol, RoutedSlot | undefined>)[Symbol.for('orivon.routed-network')]
  // The UNWRAPPED net.connect/connectSecure, never window.orivon.net:
  // dialling runs from a callback with no page frame of its own, exactly
  // what ../surface/main-world-attribution.ts's extension-code check refuses
  // by design (../surface/README.md's Design notes) -- this reads the
  // private slot that check's own file leaves for this purpose instead.
  const internalNet = (target as Record<symbol, InternalNet | undefined>)[Symbol.for('orivon.internal-net')]
  if (slot?.wire === undefined || internalNet === undefined) return
  // Fresh bindings, so the narrowing above holds inside every nested function.
  const wire = slot.wire
  const net = internalNet

  const QUEUE_MAX_WAIT_MS = 120_000
  const LIMIT_RETRY_MS = 500
  const POOL_IDLE_MS = 10_000
  const POOL_PER_HOST = 6
  // A server on this computer is no third party a browser's six-per-host courtesy protects, and a page that reads one asks for many at once.
  const POOL_PER_LOOPBACK_HOST = 16
  const POOL_MAX = 32

  /** Waiting dials, oldest first. Only the head is ever woken, so a freed slot costs one retry, not one per waiter. */
  const waiters: Array<{ wake: () => void }> = []
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  function wakeHead (): void {
    if (retryTimer !== undefined) { clearTimeout(retryTimer); retryTimer = undefined }
    waiters[0]?.wake()
  }

  function armRetry (): void {
    if (retryTimer !== undefined || waiters.length === 0) return
    retryTimer = setTimeout(() => { retryTimer = undefined; waiters[0]?.wake() }, LIMIT_RETRY_MS)
  }

  function waitTurn (front: boolean, signal: AbortSignal | undefined, deadline: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const leave = (): void => {
        const at = waiters.indexOf(entry)
        if (at !== -1) waiters.splice(at, 1)
        clearTimeout(expiry)
        signal?.removeEventListener('abort', onAbort)
        if (at === 0) { if (retryTimer !== undefined) clearTimeout(retryTimer); retryTimer = undefined; armRetry() }
      }
      const entry = { wake: () => { leave(); resolve() } }
      const onAbort = (): void => { leave(); reject(wire.abortReason(signal)) }
      const expiry = setTimeout(() => {
        leave()
        reject(wire.networkError(`no connection slot came free within ${QUEUE_MAX_WAIT_MS} ms`))
      }, Math.max(0, deadline - Date.now()))
      if (front) waiters.unshift(entry)
      else waiters.push(entry)
      signal?.addEventListener('abort', onAbort, { once: true })
      armRetry()
    })
  }

  /** Re-reads the live flag; a plain `signal?.aborted` check is narrowed to a stale value across awaits. */
  function aborted (signal: AbortSignal | undefined): boolean { return signal !== undefined && signal.aborted }

  function codeOf (error: unknown): string | undefined {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
    return typeof code === 'string' ? code : undefined
  }

  /** A dialled connection, whoever holds it: a request through its lease, or the pool while it idles. */
  interface Connection {
    readonly key: string
    /** The most idle connections kept under `key`. */
    readonly keep: number
    readonly raw: FetchRouteSocket
    readonly reader: ReadableStreamDefaultReader<Uint8Array>
    readonly writer: WritableStreamDefaultWriter<Uint8Array>
    closing: Promise<void> | undefined
    /** True while the pool holds it. */
    parked: boolean
    /** The read begun when it was parked: it settles only if the peer ends the connection or speaks unasked, and the next request takes it as its first read. */
    held: Promise<ReadableStreamReadResult<Uint8Array>> | undefined
    timer: ReturnType<typeof setTimeout> | undefined
  }

  /** Idle connections, oldest first. */
  const idle: Connection[] = []

  /** Ends a connection and tells the queue its slot is free, once the broker has released the socket, so the retry it triggers finds the slot actually free. */
  function destroy (connection: Connection): Promise<void> {
    const at = idle.indexOf(connection)
    if (at !== -1) idle.splice(at, 1)
    connection.parked = false
    if (connection.timer !== undefined) { clearTimeout(connection.timer); connection.timer = undefined }
    connection.closing ??= connection.raw.close().catch(() => {}).then(wakeHead)
    return connection.closing
  }

  function park (connection: Connection): void {
    if (connection.closing !== undefined) return
    const same = idle.filter((c) => c.key === connection.key)
    if (same.length >= connection.keep) void destroy(same[0]!)
    if (idle.length >= POOL_MAX) void destroy(idle[0]!)
    connection.parked = true
    const strand = (): void => { if (connection.parked) void destroy(connection) }
    connection.held = connection.reader.read()
    void connection.held.then(strand, strand)
    connection.timer = setTimeout(() => { void destroy(connection) }, POOL_IDLE_MS)
    idle.push(connection)
    wakeHead()
  }

  /** The newest idle connection to `key`: the one least likely to have been closed by the peer meanwhile. */
  function takeIdle (key: string): RoutedSocket | undefined {
    for (let at = idle.length - 1; at >= 0; at--) {
      const connection = idle[at]!
      if (connection.key !== key) continue
      idle.splice(at, 1)
      connection.parked = false
      if (connection.timer !== undefined) { clearTimeout(connection.timer); connection.timer = undefined }
      return lease(connection, true)
    }
    return undefined
  }

  function lease (connection: Connection, reused: boolean): RoutedSocket {
    let live = true
    let received = 0
    let ended = false
    const guard = async <T>(operation: () => Promise<T>): Promise<T> => {
      try { return await operation() } catch (error) { if (live) ended = true; throw error }
    }
    return {
      reader: {
        read: async () => await guard(async () => {
          const pending = connection.held ?? connection.reader.read()
          connection.held = undefined
          const result = await pending
          if (result.done) { if (live) ended = true } else received += result.value.byteLength
          return result
        })
      },
      write: async (bytes) => { await guard(async () => { await connection.writer.write(bytes) }) },
      close: async () => { if (live) { live = false; await destroy(connection) } },
      release: () => { if (live) { live = false; park(connection) } },
      get stale () { return reused && received === 0 && ended }
    }
  }

  function wrap (raw: FetchRouteSocket, key: string, keep: number): RoutedSocket {
    const reader = raw.readable.getReader()
    const writer = raw.writable.getWriter()
    // Nothing else observes these; unobserved, an abrupt close would surface
    // as the page's own unhandledrejection.
    reader.closed.catch(() => {})
    writer.closed.catch(() => {})
    return lease({ key, keep, raw, reader, writer, closing: undefined, parked: false, held: undefined, timer: undefined }, false)
  }

  async function open (url: URL, signal: AbortSignal | undefined, firstHop: boolean, reuse = false, unresolved?: (error: TypeError) => void): Promise<RoutedSocket | undefined> {
    const secure = url.protocol === 'https:'
    const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname
    const port = url.port !== '' ? Number(url.port) : secure ? 443 : 80
    const key = `${secure ? 'tls' : 'tcp'}://${host}:${port}`
    const keep = host === 'localhost' || host === '127.0.0.1' || host === '::1' ? POOL_PER_LOOPBACK_HOST : POOL_PER_HOST
    const deadline = Date.now() + QUEUE_MAX_WAIT_MS
    // An idle connection takes no slot, so it never waits behind the queue.
    if (reuse && !aborted(signal)) {
      const kept = takeIdle(key)
      if (kept !== undefined) return kept
    }
    let queued = waiters.length > 0
    // A waiter refused again after its turn keeps the head of the queue; a
    // first refusal joins the back, so arrival order is kept.
    let woken = false
    for (;;) {
      if (queued) { await waitTurn(woken, signal, deadline); woken = true }
      if (aborted(signal)) throw wire.abortReason(signal)
      if (reuse) {
        const kept = takeIdle(key)
        if (kept !== undefined) return kept
      }
      const dialling = (secure ? net.connectSecure : net.connect)({ host, port })
      try {
        const raw = await new Promise<FetchRouteSocket>((resolve, reject) => {
          const onAbort = (): void => { reject(wire.abortReason(signal)) }
          signal?.addEventListener('abort', onAbort, { once: true })
          dialling.then(resolve, reject).finally(() => { signal?.removeEventListener('abort', onAbort) })
        })
        return wrap(raw, key, keep)
      } catch (error) {
        if (aborted(signal)) {
          dialling.then((late) => { void late.close().catch(() => {}).then(wakeHead) }, () => {})
          throw wire.abortReason(signal)
        }
        const code = codeOf(error)
        // A kept connection holds a slot only for the next request: the dial that needs one takes it.
        if (code === 'limit' && idle.length > 0) { await destroy(idle[0]!); continue }
        if (code === 'limit') { queued = true; continue }
        if (code === 'denied' && firstHop) return undefined
        // The errno names a dead host truthfully; "refused" alone reads as a
        // permission problem.
        const message = error instanceof Error ? error.message : String(error)
        const platformCode = typeof error === 'object' && error !== null ? (error as { platformCode?: unknown }).platformCode : undefined
        const reason = typeof platformCode === 'string' ? `${platformCode}: ${message}` : `${code ?? 'error'}: ${message}`
        const failure = wire.networkError(`connection to ${url.host} failed (${reason})`)
        // The broker's answer for a name with no address the app may reach (../../broker/capabilities/name-not-found.ts): such a
        // name takes the page's own path, which reaches a server at home as in any browser, and a missing name fails there too.
        if (platformCode === 'net::ERR_NAME_NOT_RESOLVED' && firstHop) { unresolved?.(failure); return undefined }
        throw failure
      }
    }
  }

  slot.dial = { open }
}
