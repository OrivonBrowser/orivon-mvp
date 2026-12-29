// The real network I/O behind A143's third-party reach -- serve.ts's own
// `ReachDial`, wired in by electron/serve.ts. Split into its own file
// (Rule 2) because it is the ONE place in src/loader/ that touches a real
// network socket: serve.ts's own header commits to staying free of that so
// it can go on being tested with nothing but a stub LoaderStorage.
//
// NODE'S OWN `node:https`, deliberately not Electron's `net.fetch` or a
// hand-rolled HTTP/1.1 client, no session/cookie jar anywhere on this path,
// and a redirect is handed back, never followed here: the page's loader
// follows it back through serve.ts's handler, which authorises every hop.
// See README.md's Design notes ("Why reach/reach.ts uses Node's own https
// module") for the reasoning behind each of those, not repeated here.

import { request as httpsRequest } from 'node:https'
import type { ClientRequestArgs, IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import type { LookupFunction } from 'node:net'
import { lookup as systemLookup } from 'node:dns'
import { Readable } from 'node:stream'
import type { ConnectionOptions } from 'node:tls'
import type { RouteProvider } from '../../broker/route/provider.js'
import { abandoned, secureOver } from '../../broker/route/secured-stream.js'
import type { ReachDial } from '../serve/serve.js'
import { reachesThisComputer } from '../../broker/policy/own-loopback.js'
import { raceAbort } from '../fetch/budget.js'
import { REACH_REVOCATION_POLL_MS } from './guard.js'
import { systemRoots } from '../../protocols/system-roots.js'

/**
 * Mirrors `../../broker/adapters/tls-adapter.ts`'s own `DialTlsOptions.ca`
 * exactly -- same shape, same rule: production wiring supplies none,
 * trusting only the runtime's own root store; a test supplies one to trust
 * a throwaway CA generated for that run (there is no other way to hand a
 * local test server a certificate a real trusted root actually signed).
 */
export interface ReachDialOptions {
  readonly ca?: string | Buffer | Array<string | Buffer>
  /** Testing only, like `ca`: production uses `REACH_IDLE_TIMEOUT_MS`. */
  readonly idleTimeoutMs?: number
  /**
   * Read for every request: the route of the app this dial serves, or undefined when it has none. A routed
   * request is carried by the route, with the name unresolved here, and fails when the route cannot carry it.
   */
  readonly routeProvider?: () => RouteProvider | undefined
  /**
   * Read for every request, so for every hop of a redirect: whether `host` is on the integration path. Node's own lookup is asked for no such name: it is
   * dialled by the way `integrationRoute` gives, which judges every address, or the request fails before anything is read, resolved or carried.
   */
  readonly integrationHost?: (host: string) => boolean
  /** Read for every request to a host `integrationHost` names: a way to open a stream to it over this app's route, unresolved here. Undefined while main has given none, which fails the request. */
  readonly integrationRoute?: () => Pick<RouteProvider, 'connect'> | undefined
  /**
   * Read for every request, so for every hop of a redirect, before the route is read or anything is asked: whether `host` is a name that only another route may look up, because its domain is found for a
   * carrier this app's route is not, or switched off. Such a name is looked up by no one here and fails as a name no resolver holds does, which tells the app nothing of which domains are found.
   */
  readonly foundName?: (host: string) => boolean
  /** Whether Orivon itself listens on a loopback port (the verifier, a local node, a route front): no reach lands there. */
  readonly ownPort?: ((port: number) => boolean) | undefined
  /** Testing only: how a name is resolved for a direct dial to such a port. */
  readonly lookup?: LookupFunction
}

/**
 * How long the connection may carry no bytes in either direction before it
 * is cut: an IDLE timeout, reset by every byte, never a total, so a
 * long-poll or an event stream lives as long as it keeps talking, while a
 * peer that stalls cannot hold a reach slot forever. Provisional.
 */
export const REACH_IDLE_TIMEOUT_MS = 5 * 60_000

/**
 * Two kinds of header, stripped from the OUTBOUND request for two reasons.
 *
 * `host` and `content-length` Node computes itself from `host`/`port` and
 * the body it is handed -- forwarding the app's own copy risks it
 * disagreeing with what Node actually puts on the wire.
 *
 * The rest are RFC 7230 SS6.1's hop-by-hop set, and `transfer-encoding` is
 * why this is a correctness requirement rather than tidiness (A183).
 * `nodeReachDial` sets `content-length` itself; a forwarded
 * `transfer-encoding: chunked` therefore arrives ALONGSIDE it, and Node
 * sends both and chunk-frames the body -- measured, not assumed. A
 * front-end and a back-end that disagree about which header ends the
 * request is the whole of request smuggling, and an app here controls every
 * header and every body byte, so it could get a second, unauthorised
 * request processed behind the one host its grant actually names.
 */
const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  'host', 'content-length',
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'
])

/**
 * The RFC 7230 SS6.1 hop-by-hop set, stripped from the response the same way
 * the request side already strips its own three (above) -- each header here
 * describes the hop between the peer and Node's own client, which has
 * already ended by the time anything downstream sees this `Response`.
 * `transfer-encoding` is the concrete case A174 was filed against: this
 * function's own doc says the body is handed to `Response` as a live
 * stream, never rebuffered -- but Node's `http` parser has ALREADY stripped
 * the wire's chunk framing before `res` ever emits a byte, so a forwarded
 * `transfer-encoding: chunked` describes framing that no longer exists on
 * this stream and would be simply false to the app reading it.
 */
const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'
])

/**
 * A page-supplied request body (a worker's or XHR's POST to a granted host
 * through this handler) is buffered whole in the main process before the
 * dial, so it must be bounded. Exported so a test builds the boundary case
 * against this exact value.
 */
export const REACH_MAX_REQUEST_BODY_BYTES = 16 * 1024 * 1024

function forwardedRequestHeaders (request: Request, bodyLength: number): Record<string, string> {
  const headers: Record<string, string> = {}
  request.headers.forEach((value, name) => {
    if (!HOP_BY_HOP_REQUEST_HEADERS.has(name.toLowerCase())) headers[name] = value
  })
  if (bodyLength > 0) headers['content-length'] = String(bodyLength)
  return headers
}

/** A malformed header from the peer must not fail the whole response -- it is dropped, the same choice `src/preload/routed/fetch.ts`'s own `readResponse` makes for the identical case. */
function forwardedResponseHeaders (res: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [name, value] of Object.entries(res.headers)) {
    if (value === undefined || HOP_BY_HOP_RESPONSE_HEADERS.has(name.toLowerCase())) continue
    for (const one of Array.isArray(value) ? value : [value]) {
      try { headers.append(name, one) } catch { /* skip -- see doc above */ }
    }
  }
  return headers
}

/**
 * Reads `request`'s body into one `Buffer`, rejecting the instant the
 * running total would exceed `REACH_MAX_REQUEST_BODY_BYTES` -- never
 * buffered past the cap first (A173). This runs in the privileged MAIN
 * process: an app posting a large or unbounded body to a granted host must
 * not be able to drive unbounded allocation here, the same reasoning this
 * file's own header already applies to the RESPONSE side (streamed, never
 * buffered) -- the request side needs the opposite fix, a cap, because it
 * IS buffered, into one `Buffer`, to hand to `httpsRequest` as `content-
 * length`-framed content rather than a second stream.
 */
async function readCappedBody (request: Request, idleMs: number): Promise<Buffer | null> {
  if (request.body === null) return null
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const stalled = AbortSignal.any([request.signal, AbortSignal.timeout(idleMs)])
    const { done, value } = await raceAbort(reader.read(), stalled, () => new TypeError('orivon: the request body stopped coming'))
      .catch(async (error: unknown) => { reader.cancel().catch(() => {}); throw error })
    if (done) break
    total += value.length
    if (total > REACH_MAX_REQUEST_BODY_BYTES) {
      await reader.cancel().catch(() => {})
      throw new TypeError(`orivon: request body exceeds the reach body cap of ${String(REACH_MAX_REQUEST_BODY_BYTES)} bytes (REACH_MAX_REQUEST_BODY_BYTES)`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/** What Node says of a name no resolver holds, which is what an app is told of a name that is refused here. */
function unresolved (host: string): Error {
  return Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND', syscall: 'getaddrinfo', hostname: host })
}

const OWN_PORT_REFUSAL = 'orivon: this port on this computer is Orivon\'s own'

/** `lookup`, refusing a name that resolves to this computer: asked only for a port Orivon holds. The checked answers are the ones dialled. */
function offThisComputer (lookup: LookupFunction, port: number): LookupFunction {
  return (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, found) => {
      const addresses = Array.isArray(found) ? found : []
      const refused = error ?? (addresses.length === 0 || reachesThisComputer(addresses.map((one) => one.address)) ? new Error(OWN_PORT_REFUSAL) : null)
      if (refused !== null) callback(refused, [])
      else if (options.all === true) callback(null, addresses)
      else callback(null, addresses[0]?.address ?? '', addresses[0]?.family)
    })
  }
}

type Trust = Pick<ConnectionOptions, 'ca' | 'secureContext'>

function carriedNothing (host: string, port: number, idleTimeoutMs: number): Error {
  return new Error(`reach to ${host}:${String(port)} carried no bytes for ${String(idleTimeoutMs)}ms`)
}

function routedConnection (provider: Pick<RouteProvider, 'connect'>, host: string, port: number, trust: Trust, signal: AbortSignal, idleTimeoutMs: number): NonNullable<ClientRequestArgs['createConnection']> {
  return (_options, callback) => {
    // The certificate is verified against the name the app was granted, as on a direct dial. Node sets no timeout on a
    // stream made here, so the stream is given the request's.
    const idle = { ms: idleTimeoutMs, error: () => carriedNothing(host, port, idleTimeoutMs) }
    provider.connect(host, port, signal)
      .then(async (carrier) => await secureOver(carrier, { host, ...(isIP(host) === 0 ? { servername: host } : {}), ...trust }, { signal, idle }))
      .then((secure) => { callback?.(null, secure) }, (error: unknown) => {
        callback?.(signal.aborted ? abandoned(signal) : error instanceof Error ? error : new Error('the route could not carry the request'), undefined as never)
      })
    return undefined
  }
}

/**
 * Builds a `ReachDial` (serve.ts's own type) that performs a real HTTPS
 * request to `host`:`port` over Node's own network stack, forwarding
 * `request`'s method, headers and body, and returning whatever the peer
 * actually answered as a `Response`.
 *
 * THE RESPONSE BODY STREAMS; IT IS NEVER BUFFERED HERE. `Readable.toWeb`
 * hands the incoming message straight to the `Response` constructor, so a
 * large media file is read incrementally by whatever consumes the
 * `Response`, not held whole in this process's memory -- no size cap is
 * needed on this side for the same reason an ordinary browser network
 * response needs none.
 *
 * THE REQUEST BODY IS THE OPPOSITE SHAPE, AND DOES NEED ONE (A173): it is
 * buffered whole, by design, because `httpsRequest` below sends it as one
 * `content-length`-framed write rather than a second relayed stream -- so
 * `readCappedBody` bounds it at `REACH_MAX_REQUEST_BODY_BYTES` instead,
 * refusing rather than letting an app drive unbounded allocation in this
 * privileged process.
 */
export function nodeReachDial (options: ReachDialOptions = {}): ReachDial {
  const idleTimeoutMs = options.idleTimeoutMs ?? REACH_IDLE_TIMEOUT_MS
  /**
   * The way `host` is opened now: over the app's `route`, or by `through`, the one integration path given for it. Throws for a
   * name no one here may look up. A domain switched off is on the integration path too: it is refused here, in the same words
   * as any found name, before the path is asked.
   */
  const wayTo = (host: string): { readonly route: RouteProvider | undefined, readonly through: Pick<RouteProvider, 'connect'> | undefined } => {
    if (options.foundName?.(host) === true) throw unresolved(host)
    const onIntegrationPath = options.integrationHost?.(host) === true
    const integrationRoute = onIntegrationPath ? options.integrationRoute?.() : undefined
    if (onIntegrationPath && integrationRoute === undefined) throw new Error('a name on the integration path is looked up by no one here, and no front carries it')
    const route = options.routeProvider?.()
    return { route, through: integrationRoute ?? route }
  }
  return async (request, host, port, stillAllowed) => {
    // Judged before anything is read or asked, and again below, where the answer is the one dialled by.
    wayTo(host)
    const url = new URL(request.url)
    const body = await readCappedBody(request, idleTimeoutMs)
    const bodyLength = body?.length ?? 0

    // What a page's own fetch trusts: the browser's roots are the system's too, Node's are not.
    const context = options.ca === undefined ? await systemRoots.context() : undefined
    const trust: Trust = options.ca !== undefined ? { ca: options.ca } : context === undefined ? {} : { secureContext: context }
    // The body took as long as the app liked: what the request was judged on is asked again, then the way is judged
    // and dialled with nothing awaited between, so the carrier judged is the one the request goes by.
    await stillAllowed?.()
    const ownPort = options.ownPort?.(port) === true
    if (ownPort && reachesThisComputer([host])) throw new Error(OWN_PORT_REFUSAL)
    const { route, through: provider } = wayTo(host)
    const opening = new AbortController()
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = httpsRequest({
        host,
        port,
        ...(provider === undefined ? {} : { createConnection: routedConnection(provider, host, port, trust, AbortSignal.any([opening.signal, request.signal]), idleTimeoutMs) }),
        method: request.method,
        path: `${url.pathname}${url.search}`,
        headers: forwardedRequestHeaders(request, bodyLength),
        ...trust,
        // No pooled connection to such a port: every one is resolved and checked.
        ...(ownPort ? { agent: false as const, lookup: offThisComputer(options.lookup ?? systemLookup, port) } : {}),
        signal: request.signal,
        // Node's socket timeout: it fires after this long with no socket
        // activity, before and after the response headers alike.
        timeout: idleTimeoutMs
      }, resolve)
      // Of a way that could not be opened Node says an error and no close.
      req.on('error', (error) => { over(); reject(error) })
      // Nothing opened before a switch of route stays on the old one (ADR-0080): the request, and the answer still
      // coming, end. A tunnelled one whose tunnel is switched off goes on, as a broker socket does.
      const leaveIfMoved = (): void => {
        const now = options.routeProvider?.()
        if (now === undefined || now === route) return
        const moved = new Error('orivon: the way this app reaches the network changed')
        req.destroy(moved)
        // While the way is still being opened Node holds the request's end back until it is: the opening ends too.
        reject(moved)
        opening.abort()
      }
      const watch = setInterval(leaveIfMoved, REACH_REVOCATION_POLL_MS)
      watch.unref()
      const over = (): void => { clearInterval(watch); opening.abort() }
      // Asked once more as the request is about to be sent: a stream over a route is secure when it is handed over.
      req.once('socket', (socket) => { if (provider === undefined) socket.prependOnceListener('secureConnect', leaveIfMoved); else leaveIfMoved() })
      req.once('close', () => {
        over()
        // A protocol switch ends the request with neither an answer nor an error; after either, this changes nothing.
        reject(new Error(`reach to ${host}:${String(port)} was closed without an answer`))
      })
      req.once('timeout', () => {
        req.destroy(carriedNothing(host, port, idleTimeoutMs))
      })
      if (bodyLength > 0 && body !== null) req.end(body)
      else req.end()
    })

    // The five HTTP statuses the Fetch spec calls a "null body status" --
    // mirrors src/preload/routed/fetch.ts's own isNullBodyStatus (Rule 3:
    // same idea, not extracted into a shared module -- that file is forced
    // to stay self-contained for contextBridge serialisation, so a second,
    // tiny copy here is the honest cost, not a missed extraction).
    const status = res.statusCode ?? 502
    const nullBody = request.method === 'HEAD' || status === 101 || status === 103 || status === 204 || status === 205 || status === 304
    try {
      const response = new Response(nullBody ? null : Readable.toWeb(res) as ReadableStream<Uint8Array>, {
        status,
        statusText: res.statusMessage ?? '',
        headers: forwardedResponseHeaders(res)
      })
      // Node frees a connection only once its answer is read to the end. Where the parser knows there is no body,
      // draining ends it and the connection is kept; any other body nobody takes is cut off with its connection.
      if (nullBody) {
        if (request.method === 'HEAD' || status === 204 || status === 304) res.resume()
        else res.destroy()
      }
      return response
    } catch (error) {
      // A status or status text no `Response` can carry.
      res.destroy()
      throw error
    }
  }
}
