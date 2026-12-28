// A GET/HEAD over https to an address pinned in advance, with TLS still
// checked against the real hostname -- the egress of a CCIP-Read request, a
// record's file and an installed source's block when no proxy applies, at
// the address a fence already checked. `node:https`, not Electron's
// `net`: neither `net.fetch` nor `net.request` can pin a request to a
// chosen address while keeping the real hostname for TLS SNI and the Host
// header (confirmed against electron.d.ts, Electron 44 -- the same gap
// `loader/electron/fetch.ts`'s own header names for the install path).

import { Agent, request as httpsRequest } from 'node:https'
import type { RequestOptions } from 'node:https'
import { Agent as HttpAgent, request as httpRequest } from 'node:http'
import type { ClientRequest, IncomingMessage } from 'node:http'
import type { LookupAddress } from 'node:dns'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import type { SecureContext } from 'node:tls'
import { canonicalAddress, classifyAddress } from '../../broker/policy/address.js'

export type DirectFetch = (url: string, init: RequestInit | undefined, addresses: readonly string[]) => Promise<Response>

export interface DirectFetchOptions {
  /** Test seam only: a loopback TLS fixture. Trusts its private CA, and
   * lets the pinned address be loopback and the port any. */
  readonly fixture?: { readonly ca: string | Buffer }
  readonly maxSocketsPerOrigin?: number
  /** How long the connection may carry no bytes, before or after the headers. */
  readonly idleTimeoutMs?: number
  /** Off by default: a GET/HEAD-only fetch never sends a body a caller did
   * not ask to send. A caller with a real POST need (CCIP-Read's form with
   * no `{data}` in its URL) opts in, and must pass `init.body` as a string. */
  readonly allowPost?: boolean
  /** Off by default: a gateway fetch never expects a redirect and refuses
   * one outright. A caller that must follow a redirect itself (CCIP-Read,
   * whose resolver contract can hand back a 3xx) opts in and gets the 3xx
   * response back, `location` header included, instead of a refusal. */
  readonly allowRedirect?: boolean
  /** Off by default: a gateway is always https. A record that names a plain-http web server (the `http` row of the load order)
   * opts in so its request is pinned to the address already checked, exactly as an https one is: `http:` on port 80 only. */
  readonly allowHttp?: boolean
  /** For a process whose default trust is Node's list alone (main): what to verify a server against, asked at each request; undefined keeps the default. */
  readonly secureContext?: () => Promise<SecureContext | undefined>
}

/** The pinned address answered with a valid certificate for the name, and
 * its answer was refused (a redirect, a compressed body, a status outside
 * 200-599, a protocol switch): the route reached the gateway, so it is not
 * the route that failed. */
export class DirectAnswerRefused extends Error {
  override readonly name = 'DirectAnswerRefused'
}

const DEFAULT_MAX_SOCKETS_PER_ORIGIN = 8
const DEFAULT_IDLE_TIMEOUT_MS = 30_000
/** Set here, never by the caller: framing, and a Host that must stay the URL's. */
const RESERVED_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding'])
/** No content, or none for this method -- a body would violate the
 * `Response` constructor's own null-body-status rule (the WHATWG spec's
 * "null body status" set, minus 101/103, which a client never receives). */
export const NULL_BODY_STATUSES = new Set([204, 205, 304])

/** One keep-alive agent per origin, reused across the calls of one fetch -- never the
 * global agent, which every OTHER Electron/Node consumer in this process
 * also draws from, and never another fetch's: a page holding slow streams on one
 * server must not queue the record loads of other names behind its sockets. */
function agentFor (agents: Map<string, HttpAgent>, origin: string, maxSockets: number): HttpAgent {
  let agent = agents.get(origin)
  if (agent === undefined) {
    agent = origin.startsWith('https:') ? new Agent({ keepAlive: true, maxSockets }) : new HttpAgent({ keepAlive: true, maxSockets })
    agents.set(origin, agent)
  }
  return agent
}

export function collectHeaders (init: RequestInit | undefined): Record<string, string> {
  const headers: Record<string, string> = {}
  if (init?.headers !== undefined) {
    for (const [key, value] of new Headers(init.headers)) if (!RESERVED_HEADERS.has(key)) headers[key] = value
  }
  // A compressed body would fail its own hash check, and would wrongly
  // frame an honest gateway as a liar for something Content-Encoding did.
  headers['accept-encoding'] = 'identity'
  return headers
}

/** Public unicast, and already in canonical spelling, so the address Node
 * dials is exactly the one that was checked (T12). */
function dialable (address: string, fixture: boolean): boolean {
  if (canonicalAddress(address) !== address) return false
  const kind = classifyAddress(address)
  return kind === 'public' || (fixture && kind === 'loopback')
}

/** Why an answer from the gateway is refused, or undefined to accept it. */
export function refusalOf (status: number, encoding: string | undefined, allowRedirect: boolean, label = 'direct fetch'): string | undefined {
  // `new Response` throws a RangeError for any other status.
  if (status < 200 || status > 599) return `${label} got status ${String(status)}, outside 200-599`
  if (!allowRedirect && status >= 300 && status < 400) return `${label} got a ${String(status)} redirect, which it never follows`
  if (encoding !== undefined && encoding.toLowerCase() !== 'identity') return `asked for accept-encoding: identity but got content-encoding: ${encoding}`
  return undefined
}

export function toWebHeaders (raw: Record<string, string | string[] | undefined>): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue
    if (Array.isArray(value)) { for (const one of value) headers.append(key, one) } else headers.set(key, value)
  }
  return headers
}

/** What a request that went quiet for too long is ended with, whether or not it was sent yet. */
export function carriedNothing (label: string, hostname: string, idleTimeoutMs: number): Error {
  return new Error(`${label} to ${hostname} carried no bytes for ${String(idleTimeoutMs)} ms`)
}

export interface NodeRequest {
  /** `https.request`, or `http.request` for a test fixture's plain-HTTP gateway. */
  readonly request: (options: RequestOptions, callback: (res: IncomingMessage) => void) => ClientRequest
  readonly options: RequestOptions
  readonly method: string
  readonly body: string | Uint8Array | undefined
  readonly hostname: string
  readonly idleTimeoutMs: number
  readonly allowRedirect: boolean
  /** Names the caller in the errors: `direct fetch`, `routed fetch`. */
  readonly label: string
}

/**
 * Sends one request with Node's own client and answers with a `Response` whose body is the live stream: a refused answer
 * (a compressed body, a status outside 200-599, a protocol switch, a redirect unless `allowRedirect`) is a
 * `DirectAnswerRefused`, and a request that ends without an answer is an error, never a hang.
 */
export async function sendNodeRequest (send: NodeRequest): Promise<Response> {
  const { method, hostname, idleTimeoutMs, allowRedirect, label } = send
  return await new Promise<Response>((resolve, reject) => {
    let settled = false
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      reject(error)
    }
    const req = send.request(send.options, (res) => {
      // Anything thrown in here would be uncaught, and end the verifier host.
      try {
        const refusal = refusalOf(res.statusCode ?? 0, res.headers['content-encoding'], allowRedirect, label)
        if (refusal !== undefined) {
          res.resume() // drain so the socket returns to the agent's pool
          fail(new DirectAnswerRefused(refusal))
          return
        }
        const status = res.statusCode ?? 0
        const body = method === 'HEAD' || NULL_BODY_STATUSES.has(status) ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>)
        if (body === null) res.resume()
        const response = new Response(body, { status, headers: toWebHeaders(res.headers) })
        settled = true
        resolve(response)
      } catch (error) {
        res.destroy()
        fail(error instanceof Error ? error : new Error(String(error)))
      }
    })
    // Without a listener Node destroys the socket after a 101 and never
    // calls the response callback, leaving this promise pending for good.
    req.once('upgrade', (_res, socket) => {
      socket.destroy()
      fail(new DirectAnswerRefused(`${label} got 101 Switching Protocols`))
    })
    req.once('timeout', () => { req.destroy(carriedNothing(label, hostname, idleTimeoutMs)) })
    req.on('error', fail)
    // The last word: whatever ended the request without an answer or an error.
    req.once('close', () => { fail(new Error(`${label} to ${hostname} closed without an answer`)) })
    req.end(send.body)
  })
}

/**
 * `node:https`'s own `lookup` option, pinned to `addresses` regardless of
 * what the real resolver -- system or Node's built-in -- would say for
 * `hostname`. Node 24's default `autoSelectFamily` asks with `{ all: true
 * }` and expects an array back; a caller not using it asks for one address
 * and a separate `family`. Both forms are answered from the same pinned
 * list, and a request for any hostname but the one this fetch is FOR is
 * refused outright -- this function exists to reach one pinned name, never
 * to become a general resolver a redirect or a subrequest could retarget.
 */
export function pinnedLookup (hostname: string, addresses: readonly string[]): (askedHost: string, options: unknown, callback: (err: Error | null, address: string | LookupAddress[], family?: number) => void) => void {
  const entries: LookupAddress[] = addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
  return (askedHost, options, callback) => {
    if (askedHost !== hostname) { callback(new Error(`pinned to ${hostname}, refusing a lookup for ${askedHost}`), ''); return }
    if ((options as { all?: boolean } | null)?.all === true) { callback(null, entries); return }
    const first = entries[0]
    if (first === undefined) { callback(new Error('no pinned address'), ''); return }
    callback(null, first.address, first.family)
  }
}

/** What a connection for a URL's `hostname` is made to: an address literal without its brackets and with no TLS server name (RFC 6066 allows none), a name as both. */
export function targetOf (hostname: string): { readonly hostname: string, readonly servername?: string } {
  const bare = hostname.replace(/^\[|\]$/g, '')
  return isIP(bare) === 0 ? { hostname: bare, servername: bare } : { hostname: bare }
}

/**
 * A direct connection to one of `addresses`, for `url`'s hostname and path
 * -- GET or HEAD only, unless `allowPost` opts a caller into a string-bodied
 * POST as well (CCIP-Read's form with no `{data}` in its URL); no redirect
 * ever followed (matches `egress.ts`'s `allowlisted`, which wraps the
 * ordinary path this exists alongside). TLS still verifies the certificate
 * against `url`'s real hostname (`servername`, and no `rejectUnauthorized`
 * override), so a pinned address that cannot present a valid certificate for
 * that name fails exactly as it would over a normal connection.
 */
export function createDirectFetch (options: DirectFetchOptions = {}): DirectFetch {
  const maxSockets = options.maxSocketsPerOrigin ?? DEFAULT_MAX_SOCKETS_PER_ORIGIN
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS
  const fixture = options.fixture !== undefined
  const allowPost = options.allowPost ?? false
  const allowRedirect = options.allowRedirect ?? false
  const allowHttp = options.allowHttp ?? false
  const agents = new Map<string, HttpAgent>()
  return async (url, init, addresses) => {
    const parsed = new URL(url)
    const secure = parsed.protocol === 'https:'
    if (!secure && !(allowHttp && parsed.protocol === 'http:')) throw new Error(`direct fetch only reaches https, not ${parsed.protocol}`)
    const defaultPort = secure ? 443 : 80
    if (parsed.port !== '' && !fixture) throw new Error(`direct fetch only reaches port ${String(defaultPort)}, not ${parsed.port}`)
    const method = (init?.method ?? 'GET').toUpperCase()
    const allowed = allowPost ? 'GET/HEAD/POST' : 'GET/HEAD'
    if (method !== 'GET' && method !== 'HEAD' && !(allowPost && method === 'POST')) throw new Error(`direct fetch only supports ${allowed}, not ${method}`)
    if (addresses.length === 0) throw new Error('direct fetch given no pinned address')
    const target = targetOf(parsed.hostname)
    // A literal is dialled as it is, never looked up, so it is checked like any address.
    const refused = [...addresses, ...(target.servername === undefined ? [target.hostname] : [])].find((address) => !dialable(address, fixture))
    if (refused !== undefined) throw new Error(`direct fetch refuses to dial ${refused}: not a canonical public unicast address`)
    const requestBody = method === 'POST' && typeof init?.body === 'string' ? init.body : undefined
    if (method === 'POST' && requestBody === undefined) throw new Error('direct fetch only sends a POST body given as a string')

    const secureContext = secure && !fixture ? await options.secureContext?.() : undefined
    const requestOptions: RequestOptions = {
      method,
      hostname: target.hostname,
      ...(secure && target.servername !== undefined && { servername: target.servername }),
      port: parsed.port !== '' ? parsed.port : defaultPort,
      path: `${parsed.pathname}${parsed.search}`,
      headers: collectHeaders(init),
      lookup: pinnedLookup(parsed.hostname, addresses),
      agent: agentFor(agents, parsed.origin, maxSockets),
      ...(secure && { ca: options.fixture?.ca }),
      ...(secureContext !== undefined && { secureContext }),
      signal: init?.signal ?? undefined,
      timeout: idleTimeoutMs
    }

    return await sendNodeRequest({ request: secure ? httpsRequest : httpRequest, options: requestOptions, method, body: requestBody, hostname: parsed.hostname, idleTimeoutMs, allowRedirect, label: 'direct fetch' })
  }
}
