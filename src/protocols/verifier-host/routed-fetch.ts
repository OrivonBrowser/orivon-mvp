// A fetch for what a tunnel-profile website needs from the network: HTTP, over TLS, over a CONNECT to the tunnel
// profile's front. The front opens the stream through the tunnel's route with the name unresolved, so nothing is
// resolved or dialled on this computer, and it answers only a caller that signs in to it. `net.fetch` in a utility
// process cannot sign in (it gets the front's 407), so this speaks to the front with Node's own sockets.
// README.md's Design notes say why the front and not the tunnel's SOCKS5 address.

import { Agent as HttpAgent, request as httpRequest } from 'node:http'
import type { ClientRequestArgs } from 'node:http'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import type { RequestOptions } from 'node:https'
import { connect as netConnect, isIP } from 'node:net'
import type { Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { secureOver } from '../../broker/route/secured-stream.js'
import { carriedNothing, collectHeaders, sendNodeRequest } from './direct-fetch.js'
import { createSlots } from './slots.js'
import { TUNNEL_PROFILE, ceilingWait } from '../route-pace.js'
import type { WebFetch } from './egress.js'

/** A tunnel profile's front, as main hands it over (`HostConfig.profileFronts`). */
export interface ProfileFront {
  readonly port: number
  readonly username: string
  readonly password: string
}

/** The tunnel carried nothing: it is down, not set up, or refused the destination. A routed request never falls back to another way. */
export class TunnelUnavailable extends Error {
  override readonly name = 'TunnelUnavailable'
}

export interface RoutedFetchOptions {
  /** Read for every new connection; an absent front fails the request. Main hands the host the front once, when the host starts, so a front that closes is not followed until the host restarts. */
  readonly front: () => ProfileFront | undefined
  /** Test builds only: a plain-HTTP fixture gateway. */
  readonly allowHttp?: boolean
  /** Test builds only: trusts a private CA for a TLS fixture. */
  readonly ca?: string | Buffer
  readonly idleTimeoutMs?: number
  readonly connectTimeoutMs?: number
  readonly maxSockets?: number
}

/** How long a stream no request is using stays open. */
const KEPT_STREAM_MS = 30_000
/**
 * How long a request under way may carry no bytes. The caller's signal holds it to the patience of its route, which over a
 * tunnel is far longer than a direct connection's, so this only ends one nobody else would: the longest that patience gets.
 */
export const DEFAULT_IDLE_TIMEOUT_MS = ceilingWait(TUNNEL_PROFILE, 30_000)
/** The tunnel may be starting: a slow route takes seconds to bring a first stream up. */
const DEFAULT_CONNECT_TIMEOUT_MS = 40_000
const DEFAULT_MAX_SOCKETS = 8
const TOTAL_SOCKETS = 32
const MAX_HEAD_BYTES = 8 * 1024
const AUTHORITY_HOST = /^[A-Za-z0-9._:[\]-]+$/

function authorityOf (host: string, port: number): string {
  if (!AUTHORITY_HOST.test(host)) throw new TunnelUnavailable(`${host} is not a name the tunnel can be asked for`)
  return host.includes(':') && !host.startsWith('[') ? `[${host}]:${String(port)}` : `${host}:${String(port)}`
}

/** One stream to `host:port` through the front: its CONNECT answered 200, nothing read past the head. */
async function connectThroughFront (front: ProfileFront, host: string, port: number, timeoutMs: number): Promise<Socket> {
  const authority = authorityOf(host, port)
  return await new Promise<Socket>((resolve, reject) => {
    const socket = netConnect({ host: '127.0.0.1', port: front.port })
    let received = Buffer.alloc(0)
    const timer = setTimeout(() => { fail(new TunnelUnavailable(`the tunnel did not open a connection to ${host} within ${String(timeoutMs / 1000)} s`)) }, timeoutMs)
    const cleanup = (): void => {
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('error', onError)
      socket.off('close', onClose)
    }
    function fail (error: Error): void {
      cleanup()
      socket.destroy()
      reject(error)
    }
    function onError (error: Error): void { fail(new TunnelUnavailable(`the tunnel is not reachable: ${error.message}`)) }
    function onClose (): void { fail(new TunnelUnavailable(`the tunnel closed before it opened a connection to ${host}`)) }
    function onData (chunk: Buffer): void {
      received = Buffer.concat([received, chunk])
      const end = received.indexOf('\r\n\r\n')
      if (end === -1) {
        if (received.length > MAX_HEAD_BYTES) fail(new TunnelUnavailable('the tunnel answered with something that is not a proxy answer'))
        return
      }
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(received.subarray(0, end).toString('latin1'))?.[1]
      if (status !== '200') {
        fail(new TunnelUnavailable(status === '407' ? 'the tunnel did not accept this computer\'s sign-in' : `the tunnel did not carry the connection to ${host} (it answered ${status ?? 'with no status'})`))
        return
      }
      cleanup()
      socket.pause()
      const rest = received.subarray(end + 4)
      if (rest.length > 0) socket.unshift(rest)
      socket.on('error', () => {})
      resolve(socket)
    }
    socket.on('data', onData)
    socket.on('error', onError)
    socket.on('close', onClose)
    socket.once('connect', () => {
      const credentials = Buffer.from(`${front.username}:${front.password}`).toString('base64')
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\nProxy-Authorization: Basic ${credentials}\r\n\r\n`)
    })
  })
}

/** An agent whose every connection is made through the front, kept alive and pooled per destination as any agent's are. */
interface AgentSettings {
  readonly front: RoutedFetchOptions['front']
  readonly maxSockets: number
  readonly connectTimeoutMs: number
  readonly idleTimeoutMs: number
  readonly ca: string | Buffer | undefined
}

const LABEL = 'routed fetch'

/**
 * Whose signal ends a handshake: the request the stream is made for. Node's agent gives a queued request the options of the
 * request before it, whose signal says nothing of this one, so the first stream made for it takes the signal.
 */
interface Caller { signal: AbortSignal | undefined }
type CallersOptions = RequestOptions & { readonly caller?: Caller }

function agentFor (secure: boolean, options: AgentSettings): HttpAgent {
  const dial = (args: ClientRequestArgs, callback?: (error: Error | null, stream: Duplex) => void): undefined => {
    const host = String(args.hostname ?? args.host ?? '')
    const port = Number(args.port ?? (secure ? 443 : 80))
    const front = options.front()
    const { caller } = args as CallersOptions
    const signal = caller?.signal
    if (caller !== undefined) caller.signal = undefined
    const done = callback ?? (() => {})
    if (front === undefined) { done(new TunnelUnavailable('there is no tunnel to send this through'), undefined as unknown as Duplex); return undefined }
    const { idleTimeoutMs, ca } = options
    const idle = { ms: idleTimeoutMs, error: () => carriedNothing(LABEL, isIP(host) === 6 ? `[${host}]` : host, idleTimeoutMs) }
    connectThroughFront(front, host, port, options.connectTimeoutMs).then(async (carrier): Promise<Duplex> => {
      if (secure) return await secureOver(carrier, { host, ...(isIP(host) === 0 ? { servername: host } : {}), ca }, { signal, idle })
      // Node's agent sets no timer on a socket made here when the request asks for the agent's own, so the stream is given it.
      // The stream arrives paused: a plain request reads it from here on.
      carrier.setTimeout(idleTimeoutMs)
      return carrier.resume()
    }).then(
      (stream) => { done(null, stream) },
      (error: unknown) => { done(error instanceof Error ? error : new Error(String(error)), undefined as unknown as Duplex) }
    )
    return undefined
  }
  // A pooled stream is a stream through the tunnel: bounded in total, and one left unused is closed.
  const settings = { keepAlive: true, maxSockets: options.maxSockets, maxTotalSockets: TOTAL_SOCKETS, timeout: KEPT_STREAM_MS }
  if (secure) {
    class FrontHttpsAgent extends HttpsAgent {
      override createConnection (args: ClientRequestArgs, callback?: (error: Error | null, stream: Duplex) => void): Duplex | null | undefined { return dial(args, callback) }
    }
    return new FrontHttpsAgent(settings)
  }
  class FrontHttpAgent extends HttpAgent {
    override createConnection (args: ClientRequestArgs, callback?: (error: Error | null, stream: Duplex) => void): Duplex | null | undefined { return dial(args, callback) }
  }
  return new FrontHttpAgent(settings)
}

/**
 * A request to a server with no stream kept, while the agent holds as many as it may, would wait for an idle one to other
 * servers to time out: one of those is closed for it.
 */
function makeRoom (agent: HttpAgent, options: RequestOptions): void {
  const open = (pool: NodeJS.ReadOnlyDict<Socket[]>): Socket[] => Object.values(pool).flatMap((sockets) => sockets ?? []).filter((socket) => !socket.destroyed)
  const idle = open(agent.freeSockets)
  const kept = Object.keys(agent.freeSockets).some((name) => name.startsWith(`${String(options.hostname)}:${String(options.port)}:`))
  if (!kept && idle.length + open(agent.sockets).length >= TOTAL_SOCKETS) idle[0]?.destroy()
}

function bodyOf (body: BodyInit | null | undefined): string | Uint8Array | undefined {
  if (body === null || body === undefined) return undefined
  if (typeof body === 'string') return body
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  throw new TypeError('a request sent through the tunnel carries a string or bytes as its body')
}

/**
 * A `fetch` that sends each request through the tunnel profile's front and nowhere else: GET, HEAD or POST over `https`,
 * a redirect handed back as a response and never followed (`allowlisted` turns it into the refusal), no cookie and no
 * cache. A tunnel that cannot carry the connection rejects with `TunnelUnavailable`; nothing is retried another way.
 */
export function createRoutedFetch (options: RoutedFetchOptions): WebFetch {
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS
  const settings = { front: options.front, maxSockets: options.maxSockets ?? DEFAULT_MAX_SOCKETS, connectTimeoutMs: options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS, idleTimeoutMs, ca: options.ca }
  const secureAgent = agentFor(true, settings)
  const plainAgent = options.allowHttp === true ? agentFor(false, settings) : undefined
  // Node counts a connection only once it has the stream, which here is after the tunnel's answer, so a burst would open one
  // each: the requests under way are counted here instead, from before the first dial until the answer is done with.
  const slot = createSlots(settings.maxSockets, TOTAL_SOCKETS)
  return async (url, init) => {
    const parsed = new URL(url)
    const secure = parsed.protocol === 'https:'
    if (!secure && !(parsed.protocol === 'http:' && plainAgent !== undefined)) throw new Error(`a routed fetch only reaches https, not ${parsed.protocol}`)
    if (parsed.username !== '' || parsed.password !== '') throw new Error('a routed fetch does not take credentials in the address')
    const method = (init?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') throw new Error(`a routed fetch only supports GET, HEAD and POST, not ${method}`)
    const body = method === 'POST' ? bodyOf(init?.body) : undefined
    const headers = collectHeaders(init)
    if (body !== undefined) headers['content-length'] = String(typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength)
    const requestOptions: CallersOptions = {
      method,
      hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
      port: parsed.port !== '' ? parsed.port : secure ? 443 : 80,
      path: `${parsed.pathname}${parsed.search}`,
      headers,
      agent: secure ? secureAgent : plainAgent,
      signal: init?.signal ?? undefined,
      caller: { signal: init?.signal ?? undefined },
      timeout: idleTimeoutMs
    }
    const release = await slot(parsed.origin, init?.signal ?? undefined)
    const send = secure ? httpsRequest : httpRequest
    const counted = ((...args: Parameters<typeof httpsRequest>) => send(...args).once('close', release)) as typeof httpsRequest
    makeRoom((secure ? secureAgent : plainAgent)!, requestOptions)
    try {
      return await sendNodeRequest({ request: counted, options: requestOptions, method, body, hostname: parsed.hostname, idleTimeoutMs, allowRedirect: true, label: LABEL })
    } catch (error) {
      release()
      throw error
    }
  }
}
