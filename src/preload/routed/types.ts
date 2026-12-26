// Type-only shapes for the routed network path (./wire.ts,
// ./dial.ts, ./core.ts, ./events.ts, ./fetch.ts,
// ./xhr-route*.ts, ./eventsource.ts). Those installers are serialised
// into the main world and may reference nothing outside their own bodies;
// an `interface` produces no JS, so nothing here ever reaches the main
// world. They hand work to each other through `RoutedSlot`, the one object
// they share at runtime (README.md's Design notes).

/** The one shape the routed path needs from `window.orivon.net`'s TcpSocket. */
export interface FetchRouteSocket {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  close: () => Promise<void>
}

/**
 * `../dial.ts`'s own unwrapped net.connect/connectSecure, at
 * `target[Symbol.for('orivon.internal-net')]` -- never `window.orivon.net`
 * itself (`../surface/README.md`'s Design notes: that path now refuses a
 * caller with no page frame, exactly dial.ts's own shape).
 */
export interface InternalNet {
  connect: (opts: { host: string, port: number }) => Promise<FetchRouteSocket>
  connectSecure: (opts: { host: string, port: number }) => Promise<FetchRouteSocket>
  /** `installOrivon`'s own caller-attribution check (ADR-0045's `guarded`), shared through this
   * slot rather than copied a third time: true when `exclude`'s caller is the page's own script. */
  callerIsPage: (exclude: (...args: never[]) => unknown) => boolean
}

export interface FetchRouteTarget {
  fetch?: (input: unknown, init?: unknown) => Promise<Response>
  location?: { origin: string, href: string }
  navigator?: { userAgent?: string }
  document?: { baseURI?: string }
  XMLHttpRequest?: unknown
  EventSource?: unknown
}

/** The `init` members a routed fetch reads. */
export interface RoutedFetchInit {
  method?: string
  headers?: unknown
  body?: unknown
  signal?: AbortSignal | null
  redirect?: RequestRedirect
  integrity?: string
}

/** A `Request`, or anything else `fetch()` accepts, read only for the members a `Request` carries. */
export interface RoutedFetchRequestLike {
  url?: string
  method?: string
  headers?: unknown
  signal?: AbortSignal | null
  body?: unknown
  redirect?: RequestRedirect
  integrity?: string
  clone?: () => { arrayBuffer: () => Promise<ArrayBuffer> }
}

/** A request body already turned into bytes, with the Content-Type its extraction implies. */
export interface ExtractedBody {
  readonly bytes: Uint8Array
  readonly type: string | undefined
}

/** One routed request. `body` is anything `new Response(body)` accepts, or a reader of bytes already extracted. */
export interface RoutedRequest {
  readonly url: URL
  readonly method: string
  readonly headers: ReadonlyArray<readonly [string, string]>
  readonly body: unknown
  readonly signal: AbortSignal | undefined
  readonly redirect: RequestRedirect
  /** Arms the idle timeout; a caller holding its own signal or timer manages silence itself. */
  readonly idle: boolean
  /** Told the failure of a first dial that found no address the app may reach, when the request is left to the native path. */
  readonly unresolved?: (error: TypeError) => void
  /** `fetch`'s Subresource Integrity metadata: the body is read whole and checked before the response is handed over. */
  readonly integrity?: string
  readonly onUploadProgress?: (loaded: number, total: number) => void
}

/** Incremental response-body framing: `feed` returns the body bytes a chunk carried. */
export interface Framer {
  readonly done: boolean
  readonly endsAtClose: boolean
  /** Bytes fed past the end of the body: the peer sent more than it framed, so the connection cannot carry another exchange. */
  readonly excess: number
  feed: (bytes: Uint8Array) => Uint8Array[]
}

export interface ResponseHead {
  readonly status: number
  readonly statusText: string
  readonly headers: Array<[string, string]>
  readonly rest: Uint8Array
  /** The peer allows another request on this connection: HTTP/1.1 and no `Connection: close`. */
  readonly keepAlive: boolean
}

/** ./wire.ts: the HTTP/1.1 codec. */
export interface RoutedWire {
  readonly acceptEncoding: string
  networkError: (detail: string) => TypeError
  abortReason: (signal: AbortSignal | undefined) => unknown
  headerValue: (pairs: ReadonlyArray<readonly [string, string]>, name: string) => string | undefined
  requestHead: (method: string, url: URL, headers: ReadonlyArray<readonly [string, string]>, body: ExtractedBody | undefined) => Uint8Array
  readHead: (read: () => Promise<Uint8Array | undefined>, leftover: Uint8Array) => Promise<ResponseHead>
  framer: (head: ResponseHead) => Framer
  decode: (stream: ReadableStream<Uint8Array>, contentEncoding: string) => ReadableStream<Uint8Array>
}

/**
 * One use of a connection, as the routed path holds it: a reader, a writer, and a way to end the use. `close` ends the connection and
 * frees a queue slot; `release` hands it back to ./dial.ts's pool for the next request to the same host. Whichever comes first ends the
 * use, and the other does nothing, so a late `close` can never reach a connection another request now holds.
 */
export interface RoutedSocket {
  readonly reader: { read: () => Promise<ReadableStreamReadResult<Uint8Array>> }
  write: (bytes: Uint8Array) => Promise<void>
  close: () => Promise<void>
  release: () => void
  /** True when the connection came from the pool, had returned no byte of this exchange and was ended or failed by the peer: a stale connection, never a slow one, so the request has not been acted on and may be sent again on a new one. */
  readonly stale: boolean
}

/** ./dial.ts: dialling through the per-origin socket allowance. */
export interface RoutedDial {
  /** Resolves `undefined` when the first hop's host is not granted or does not resolve for the app, so the caller can go native; `unresolved` is given the latter's failure first. `reuse` allows a pooled connection; a socket that is to be kept for life (a WebSocket) never asks for one. */
  open: (url: URL, signal: AbortSignal | undefined, firstHop: boolean, reuse?: boolean, unresolved?: (error: TypeError) => void) => Promise<RoutedSocket | undefined>
}

/** ./core.ts: one whole routed exchange, redirects included. */
export interface RoutedCore {
  /** Cross-origin http(s): the only requests the routed path ever takes. */
  routes: (url: URL) => boolean
  /** Resolves `undefined` when the host is not granted: the caller then behaves like an ordinary page. */
  request: (request: RoutedRequest) => Promise<Response | undefined>
}

/** ./events.ts: event-handler attributes and native-event forwarding, shared by XHR and EventSource. */
export interface RoutedEvents {
  getHandler: (owner: EventTarget, type: string) => unknown
  setHandler: (owner: EventTarget, type: string, value: unknown) => void
  /** Re-dispatches each `types` event from `from` on `to`; `accept` may drop one. Returns a detach function. */
  forward: (from: EventTarget, to: EventTarget, types: readonly string[], accept?: (event: Event) => boolean) => () => void
}

/** ./xhr-response.ts: a routed XHR's received bytes and every `responseType` view of them. */
export interface XhrBody {
  readonly received: number
  push: (chunk: Uint8Array) => void
  text: () => string
  value: (type: string) => unknown
  document: (forResponseXml: boolean) => unknown
}

export interface XhrBodies {
  create: (mime: string) => XhrBody
}

/** The object the installers share, under `Symbol.for('orivon.routed-network')` on the page's window until the last one has run. */
export interface RoutedSlot {
  wire?: RoutedWire
  dial?: RoutedDial
  core?: RoutedCore
  events?: RoutedEvents
  xhrBodies?: XhrBodies
}
