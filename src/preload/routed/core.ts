// One whole routed HTTP exchange (ADR-0017): default headers, the request
// body, redirects, the idle timeout, and a streamed Response. Shared by the
// routed fetch, XMLHttpRequest and EventSource. `installRoutedCore` is
// SERIALISED into the main world (see ./wire.ts's header) and
// publishes `core` on the shared slot; `releaseRoutedSlot` removes that slot
// once every installer has taken what it needs.
//
// A connection that ends an exchange cleanly -- the whole response read, its
// framing known, no byte past it, the peer willing -- goes back to
// ./dial.ts's pool; every other ending closes it. A request that fails on a
// pooled connection before the first byte of its answer, because the peer had
// ended it, is sent once more on a new connection, which the broker checks
// against the grant afresh.
import type { ExtractedBody, FetchRouteTarget, ResponseHead, RoutedRequest, RoutedSlot, RoutedSocket } from './types.js'

/** Mirrors the literals `installRoutedCore` keeps inside its own body; see ./wire.ts's ROUTED_MAX_HEAD_BYTES for why they exist twice. */
export const ROUTED_IDLE_TIMEOUT_MS = 300_000
export const ROUTED_MAX_REDIRECTS = 20

export function installRoutedCore (
  isAppTab: boolean,
  target: FetchRouteTarget = typeof window === 'undefined' ? {} : window as unknown as FetchRouteTarget
): void {
  'strict in the page'
  if (!isAppTab) return
  const slot = (target as Record<symbol, RoutedSlot | undefined>)[Symbol.for('orivon.routed-network')]
  if (slot?.wire === undefined || slot.dial === undefined) return
  // Fresh bindings, so the narrowing above holds inside every nested function.
  const wire = slot.wire
  const dial = slot.dial

  // A hang detector, not a latency bound: long-polls and quiet event streams
  // routinely sit silent for a minute or two.
  const IDLE_TIMEOUT_MS = 300_000
  const MAX_REDIRECTS = 20
  // How far a body is read ahead of the app, as a browser buffers ahead of
  // its reader: a small response completes, and frees its socket, even when
  // the app never reads it.
  const READ_AHEAD_BYTES = 512 * 1024
  const UPLOAD_PIECE_BYTES = 64 * 1024
  const NULL_BODY_STATUSES = [101, 103, 204, 205, 304]
  const REDIRECT_STATUSES = [301, 302, 303, 307, 308]
  const ORIGIN_BOUND_HEADERS = ['authorization', 'cookie', 'proxy-authorization', 'host']
  const BODY_HEADERS = ['content-encoding', 'content-language', 'content-location', 'content-type', 'content-length', 'transfer-encoding']
  // Closes the socket under a streamed body the app dropped unread. It
  // watches a plain object the body's own pull and cancel hold (see
  // bodyStream), never a stream: the engine may drop a stream's JS wrapper
  // while the Response still owns the stream, and a registry on the wrapper
  // then closes the socket under a body that is being read.
  const unread = typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry<RoutedSocket>((socket) => { void socket.close() })
    : undefined

  function routes (url: URL): boolean {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    return target.location === undefined || url.origin !== target.location.origin
  }

  /** One console line per failed request, as Chromium prints one for a native request that fails; the method and the origin only, since a path may hold a key (`/v3/<key>`) and the line reaches the log and the report. An abort is the caller's own doing and says nothing. */
  function reportFailure (request: RoutedRequest, error: unknown): void {
    if (request.signal?.aborted === true || (error as { name?: unknown } | null)?.name === 'AbortError') return
    const cause = (error as { cause?: unknown } | null)?.cause
    const detail = cause instanceof Error ? cause.message : error instanceof Error ? error.message : String(error)
    console.error(`${request.method} ${request.url.origin} failed: ${detail}`)
  }

  /** Races one socket operation against the caller's abort and, when armed, the idle timeout. Either one closes the socket. */
  function guarded<T> (socket: RoutedSocket, request: RoutedRequest, operation: Promise<T>, what: string): Promise<T> {
    const { signal, idle } = request
    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const settle = (): void => { if (timer !== undefined) clearTimeout(timer); signal?.removeEventListener('abort', onAbort) }
      const onAbort = (): void => { settle(); void socket.close(); reject(wire.abortReason(signal)) }
      if (signal?.aborted === true) { onAbort(); return }
      signal?.addEventListener('abort', onAbort, { once: true })
      if (idle) {
        timer = setTimeout(() => {
          settle()
          void socket.close()
          reject(wire.networkError(`${what}: nothing received for ${IDLE_TIMEOUT_MS} ms`))
        }, IDLE_TIMEOUT_MS)
      }
      operation.then((value) => { settle(); resolve(value) }, (error: unknown) => { settle(); reject(error) })
    })
  }

  function has (headers: ReadonlyArray<readonly [string, string]>, name: string): boolean {
    return wire.headerValue(headers, name) !== undefined
  }

  /** A browser always sends these; some APIs refuse a request without a User-Agent. */
  function withDefaults (headers: ReadonlyArray<readonly [string, string]>): Array<[string, string]> {
    const out = headers.map(([k, v]): [string, string] => [k, v])
    const agent = target.navigator?.userAgent
    if (!has(out, 'user-agent') && typeof agent === 'string') out.push(['User-Agent', agent])
    if (!has(out, 'accept')) out.push(['Accept', '*/*'])
    if (!has(out, 'accept-encoding')) out.push(['Accept-Encoding', wire.acceptEncoding])
    if (!has(out, 'connection')) out.push(['Connection', 'keep-alive'])
    return out
  }

  /** Ends the exchange: the connection goes back to the pool when `clean` and the peer allows another request, else it is closed. */
  function conclude (socket: RoutedSocket, head: ResponseHead, clean: boolean): void {
    if (clean && head.keepAlive) socket.release()
    else void socket.close()
  }

  /** Whether a response's body, bodiless or not, ended exactly where its head's framing says, with nothing after it. */
  function bodyEnded (head: ResponseHead): boolean {
    try {
      const framer = wire.framer(head)
      framer.feed(head.rest)
      return framer.done && framer.excess === 0 && !framer.endsAtClose
    } catch { return false }
  }

  /** Everything `fetch()` accepts as a body, serialised the way the platform does it -- multipart boundary included -- by letting a Response do it. */
  async function extract (body: unknown): Promise<ExtractedBody> {
    if (typeof body === 'function') return await (body as () => Promise<ExtractedBody>)()
    const carrier = new Response(body as BodyInit)
    return { bytes: new Uint8Array(await carrier.arrayBuffer()), type: carrier.headers.get('content-type') ?? undefined }
  }

  /** Writes one request. A refused write is answered, not thrown, with whether the peer took anything before it: an answer may be there to read. */
  async function send (socket: RoutedSocket, request: RoutedRequest, head: Uint8Array, body: ExtractedBody | undefined, host: string): Promise<{ readonly error: unknown, readonly began: boolean } | undefined> {
    const bytes = body?.bytes ?? new Uint8Array(0)
    let began = false
    const put = async (piece: Uint8Array): Promise<void> => { await guarded(socket, request, socket.write(piece), host); began = true }
    try {
      if (head.byteLength + bytes.byteLength <= UPLOAD_PIECE_BYTES) {
        const whole = new Uint8Array(head.byteLength + bytes.byteLength)
        whole.set(head)
        whole.set(bytes, head.byteLength)
        await put(whole)
        if (bytes.byteLength > 0) request.onUploadProgress?.(bytes.byteLength, bytes.byteLength)
      } else {
        await put(head)
        for (let at = 0; at < bytes.byteLength; at += UPLOAD_PIECE_BYTES) {
          const piece = bytes.slice(at, at + UPLOAD_PIECE_BYTES)
          await put(piece)
          request.onUploadProgress?.(at + piece.byteLength, bytes.byteLength)
        }
      }
    } catch (error) { return { error, began } }
    return undefined
  }

  async function read (socket: RoutedSocket, request: RoutedRequest, host: string): Promise<Uint8Array | undefined> {
    const { done, value } = await guarded(socket, request, socket.reader.read(), host)
    return done ? undefined : value
  }

  /** The response body as a stream the app pulls: framed off the socket as it arrives, never collected first. */
  function bodyStream (socket: RoutedSocket, request: RoutedRequest, head: ResponseHead, host: string): ReadableStream<Uint8Array> {
    const framer = wire.framer(head)
    // Reachable exactly as long as the stream is: the pull and cancel closures call finish, which sets it.
    const lifetime = { finished: false }
    // A cancel closes the socket under a read already in flight; that read ends
    // the stream quietly instead of reporting a body cut short.
    let cancelled = false
    unread?.register(lifetime, socket)
    let leftover: Uint8Array | undefined = head.rest.byteLength > 0 ? head.rest : undefined
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined
    const { signal } = request
    const finish = (complete = false): void => {
      lifetime.finished = true
      signal?.removeEventListener('abort', onAbort)
      conclude(socket, head, complete && !framer.endsAtClose && framer.excess === 0)
    }
    const onAbort = (): void => { try { controllerRef?.error(wire.abortReason(signal)) } catch { /* already settled */ } finish() }
    // The abort is watched for the life of the body, not per read.
    const reading: RoutedRequest = { ...request, signal: undefined }
    return new ReadableStream<Uint8Array>({
      start (controller) {
        controllerRef = controller
        signal?.addEventListener('abort', onAbort, { once: true })
      },
      async pull (controller) {
        try {
          for (;;) {
            if (framer.done) { controller.close(); finish(true); return }
            const chunk = leftover ?? await read(socket, reading, host)
            leftover = undefined
            if (chunk === undefined) {
              if (framer.endsAtClose) { controller.close(); finish(true); return }
              throw wire.networkError(`${host}: the connection closed before the response body completed`)
            }
            // A piece is handed on as its own buffer: a view over the socket's
            // chunk would expose unrelated bytes to code reading `.buffer`.
            const pieces = framer.feed(chunk).filter((p) => p.byteLength > 0)
            for (const piece of pieces) controller.enqueue(piece.byteLength === piece.buffer.byteLength ? piece : piece.slice())
            if (framer.done) { controller.close(); finish(true); return }
            if (pieces.length > 0) return
          }
        } catch (error) {
          if (!cancelled) reportFailure(request, error)
          finish()
          throw error
        }
      },
      cancel () { cancelled = true; finish() }
    }, new ByteLengthQueuingStrategy({ highWaterMark: READ_AHEAD_BYTES }))
  }

  function respond (socket: RoutedSocket, request: RoutedRequest, head: ResponseHead, method: string, url: URL, redirected: boolean): Response {
    if (head.status < 200 || head.status > 599) throw wire.networkError(`${url.host} answered with status ${head.status}`)
    const headers = new Headers()
    for (const [name, value] of head.headers) {
      try { headers.append(name, value) } catch { /* a malformed header from the peer is skipped, not fatal */ }
    }
    let body: ReadableStream<Uint8Array> | null = null
    if (method === 'HEAD' || NULL_BODY_STATUSES.includes(head.status)) {
      conclude(socket, head, head.status !== 101 && head.rest.byteLength === 0)
    } else {
      body = bodyStream(socket, request, head, url.host)
      const encoding = wire.headerValue(head.headers, 'content-encoding')
      if (encoding !== undefined && wire.headerValue(head.headers, 'content-length') !== '0') body = wire.decode(body, encoding)
    }
    const response = new Response(body, { status: head.status, statusText: head.statusText, headers })
    const finalUrl = new URL(url.href)
    finalUrl.hash = ''
    return keeping(response, finalUrl.href, redirected)
  }

  /** Puts what a routed response adds on it and on every clone of it: the platform's clone copies none of these. */
  function keeping (response: Response, url: string, redirected: boolean, type?: ResponseType): Response {
    Object.defineProperty(response, 'url', { value: url, configurable: true })
    Object.defineProperty(response, 'redirected', { value: redirected, configurable: true })
    if (type !== undefined) Object.defineProperty(response, 'type', { value: type, configurable: true })
    const platformClone = response.clone
    Object.defineProperty(response, 'clone', { value: () => keeping(platformClone.call(response), url, redirected, type), writable: true, configurable: true })
    return response
  }

  /** A `redirect: 'manual'` answer, shaped like the platform's opaque-redirect response: status 0, no headers, no body. */
  function opaqueRedirect (url: URL): Response {
    return keeping(Response.error(), url.href.replace(/#.*$/, ''), false, 'opaqueredirect')
  }

  /**
   * Subresource Integrity, as the platform's fetch applies it: of the hashes listed, those of the strongest algorithm
   * count, and the whole body must match one of them before the app gets the response. Text naming no known hash checks
   * nothing.
   */
  async function verified (request: RoutedRequest, response: Response): Promise<Response> {
    let bits = 0
    let digests: string[] = []
    for (const item of (request.integrity ?? '').split(/\s+/)) {
      const match = /^sha-?(256|384|512)-([A-Za-z0-9+/_-]+)={0,2}(?:\?.*)?$/i.exec(item)
      if (match === null || Number(match[1]) < bits) continue
      if (Number(match[1]) > bits) { bits = Number(match[1]); digests = [] }
      digests.push(match[2]!.replace(/-/g, '+').replace(/_/g, '/'))
    }
    if (bits === 0) return response
    if (response.type === 'opaqueredirect') throw wire.networkError(`${request.url.host}: a redirect cannot be checked against integrity`)
    const { url, redirected } = response
    const bodiless = response.body === null
    const content = await response.arrayBuffer()
    const digest = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest(`SHA-${bits}`, content)))).replace(/=+$/, '')
    if (!digests.includes(digest)) throw wire.networkError(`${request.url.host}: the content does not match the integrity given`)
    return keeping(new Response(bodiless ? null : content, response), url, redirected)
  }

  async function exchange (req: RoutedRequest): Promise<Response | undefined> {
    let url = req.url
    let method = req.method
    let headers = withDefaults(req.headers)
    let bodySource = req.body
    let body: ExtractedBody | undefined
    for (let hop = 0; ; hop++) {
      // Only a request the peer was told to keep the connection for may use one, or leave one, in the pool.
      const keeps = wire.headerValue(headers, 'connection')?.toLowerCase() === 'keep-alive'
      // A connection the peer had already ended is replaced once, never twice.
      for (let again = false; ; again = true) {
        // The grant is checked again on every hop: a redirect to a host the
        // app was never granted fails here rather than going native mid-chain.
        // A pooled connection was checked when it was dialled, and the broker
        // closes it when the grant or the route that allowed it ends.
        const socket = await dial.open(url, req.signal, hop === 0, keeps && !again, req.unresolved)
        if (socket === undefined) return undefined
        try {
          if (bodySource !== undefined && bodySource !== null && body === undefined) body = await extract(bodySource)
          const refused = await send(socket, req, wire.requestHead(method, url, headers, body), body, url.host)
          // A server may answer and close while the body is still being sent: its answer is read before the write's error counts.
          // A request with no body, or one a kept connection took nothing of, has no such answer.
          if (refused !== undefined && ((body?.bytes.byteLength ?? 0) === 0 || (socket.stale && !refused.began))) throw refused.error
          const received = await wire.readHead(async () => await read(socket, req, url.host), new Uint8Array(0))
            .catch((error: unknown) => { throw refused === undefined ? error : refused.error })
          // A connection whose request was cut short carries no other.
          const head = { ...received, keepAlive: received.keepAlive && keeps && refused === undefined }
          if (!REDIRECT_STATUSES.includes(head.status)) return respond(socket, req, head, method, url, hop > 0)
          if (req.redirect === 'error') throw wire.networkError(`${url.host} redirected, and the request said redirect: 'error'`)
          if (req.redirect === 'manual') { conclude(socket, head, bodyEnded(head)); return opaqueRedirect(url) }
          const location = wire.headerValue(head.headers, 'location')
          if (location === undefined) return respond(socket, req, head, method, url, hop > 0)
          conclude(socket, head, bodyEnded(head))
          if (hop + 1 > MAX_REDIRECTS) throw wire.networkError(`more than ${MAX_REDIRECTS} redirects`)
          let next: URL
          try { next = new URL(location, url) } catch { throw wire.networkError(`${url.host} redirected to an invalid URL`) }
          if (next.protocol !== 'http:' && next.protocol !== 'https:') throw wire.networkError(`${url.host} redirected to ${next.protocol}`)
          if (next.hash === '' && url.hash !== '') next.hash = url.hash
          if ((head.status === 303 && method !== 'GET' && method !== 'HEAD') || ((head.status === 301 || head.status === 302) && method === 'POST')) {
            method = 'GET'
            bodySource = undefined
            body = undefined
            headers = headers.filter(([k]) => !BODY_HEADERS.includes(k.toLowerCase()))
          }
          if (next.origin !== url.origin) headers = headers.filter(([k]) => !ORIGIN_BOUND_HEADERS.includes(k.toLowerCase()))
          url = next
          break
        } catch (error) {
          const stale = socket.stale
          void socket.close()
          if (req.signal?.aborted === true) throw wire.abortReason(req.signal)
          if (stale && !again) continue
          if (error instanceof TypeError && error.message === 'Failed to fetch') throw error
          throw wire.networkError(`${url.host}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
  }

  /** Every entry point (fetch, XHR, EventSource) comes through here, the dial included. */
  async function request (req: RoutedRequest): Promise<Response | undefined> {
    try {
      const response = await exchange(req)
      return response === undefined ? undefined : await verified(req, response)
    } catch (error) {
      reportFailure(req, error)
      throw error
    }
  }

  slot.core = { routes, request }
}

/**
 * Removes the shared slot from the page's window once every installer has
 * read it -- and, always, ../surface/main-world-socket.ts's own private
 * internal-net slot (../surface/README.md's Design notes), whether or not
 * this tab turned out to need the routed path at all: ../expose-fetch-
 * route.ts's own exposeFetchRoute() calls this unconditionally for exactly
 * that reason.
 */
export function releaseRoutedSlot (
  target: object = typeof window === 'undefined' ? {} : window
): void {
  const holder = target as Record<symbol, unknown>
  delete holder[Symbol.for('orivon.routed-network')]
  delete holder[Symbol.for('orivon.internal-net')]
}
