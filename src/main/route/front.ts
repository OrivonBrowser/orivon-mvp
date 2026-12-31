// The loopback HTTP proxy Chromium is pointed at for a routed app. Chromium cannot authenticate to a SOCKS proxy, and
// Node already has an HTTP server, so this one turns Chromium's CONNECT and absolute-form requests into
// `provider.connect(host, port)` on the app's route (or, given `open`, into whatever that dials) and does nothing else: no
// local name resolution, no direct dial of its own, no root-dot spelling of a name a protocol serves, and no answer for a
// caller that lacks the secret. Electron-free; README.md says why it exists.

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, request as httpRequest } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { RouteProvider } from '../../broker/route/provider.js'
import { isLoopbackHost } from '../../broker/policy/origin.js'
import { proxyReplyOf } from '../../broker/route/socks5.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { NamePath } from '../../protocols/name-router.js'
import { hostLocation, writtenAskedOf } from './front-written.js'
import { SITE_REFUSAL_TITLE, siteRefusalSentence, siteWordOfReply } from './site-refusals.js'

export interface RouteFront {
  readonly port: number
  /** The user name Chromium sends with the secret; fixed, since the secret is what identifies the caller. */
  readonly username: string
  /** Random per front and never stored: it exists in this process only. */
  readonly secret: string
  /** Ends every tunnel and forwarded request in flight; the front keeps answering new ones. */
  closeTunnels: () => void
  /** Stops accepting connections and lets the ones in flight finish; resolves when the last has. */
  drain: () => Promise<void>
  close: () => Promise<void>
}

/** What a request asked the front to reach. */
export interface FrontTarget {
  readonly host: string
  readonly port: number
  /** What a proxy script would be asked about: `https://host:port/` for a CONNECT (`http://host/` for port 80), the request's own address for plain http. */
  readonly url: string
  /** Other URLs the system is asked about too, which may answer differently: a tunnel to a port other than 443 may carry `ws:` or `wss:`, so both schemes are asked, and the answer is the stricter of them. Left out for a request that has one URL. */
  readonly alsoAsk?: readonly string[]
  /** Set for a request that came in absolute form (plain http), as opposed to a `CONNECT`: a road that ends at an HTTP proxy may hand it the request as it is, as Chromium does (`forwardedStream`). */
  readonly plain?: true
  /** Aborted when the client gives up before the stream is handed over. */
  readonly signal: AbortSignal
}

/** The statuses a refusal may use: 407 is left out, since Chromium would answer it by asking for a sign-in. */
const REFUSAL_STATUS = { 403: 'Forbidden', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' } as const

/** What `open` rejects with to say why a target is not carried: the status the client gets and, to a plain http request, the reason on the page it is shown. */
export class FrontRefusal extends Error {
  readonly status: keyof typeof REFUSAL_STATUS
  readonly reason: string
  /** Set where the name opens over https only and a plain http request for it is to be sent there: a `GET` or `HEAD` is redirected, anything else is refused. */
  readonly secure: boolean
  constructor (status: keyof typeof REFUSAL_STATUS, reason: string, secure = false) {
    super(reason)
    this.status = status
    this.reason = reason
    this.secure = secure
  }
}

export interface RouteFrontOptions {
  /** Why there is no provider now, in words for the page the front answers a plain http request with; undefined for a plain refusal. */
  readonly unavailable?: () => string | undefined
  /** The title over `unavailable`. */
  readonly unavailableTitle?: string
  /** Read on every request, so a changed proxy applies to the next one. Undefined, or left out when `open` is given, means the app has no proxy to go through, and the front refuses. */
  readonly provider?: () => RouteProvider | undefined
  /**
   * Reaches a target in place of `provider().connect`, with the same contract: the stream comes back paused. A rejection refuses the request, with the reason when it is a `FrontRefusal`.
   * The front refuses only a wrong secret, a malformed target and a name on the integration path written with the root dot (with `ROUTED_NAME_NOT_CARRIED` as the reason) before calling it, so `open` refuses every other such name itself.
   */
  readonly open?: (target: FrontTarget) => Promise<Socket>
  /**
   * Where a host on the integration path goes in place of the refusal a front with `provider` gives it: the opener of `integration-opener.ts`
   * over this front's route, which dials by address or by name through it. It has `open`'s contract, and takes only the hosts the name table puts on that path.
   * Left out, every such host is refused.
   */
  readonly integration?: (target: FrontTarget) => Promise<Socket>
  /** Which path a host takes; the browser's name table when left out. Testing only. */
  readonly pathOf?: (host: string) => NamePath
  /**
   * Called once for each connection (and each plain request) whose target is not this computer, when the first byte of the target's answer came back through the route: the
   * tunnel carried a response. A connection that was only opened, one that failed, and one to this computer, never tell it.
   */
  readonly onAnswered?: () => void
  /** Called once when the front stops listening, whoever closed it. */
  readonly onClosed?: () => void
  /** Testing only. */
  readonly secret?: string
}

/** How much a client may send before its tunnel is open, which the front keeps for the tunnel: the connection is ended beyond it. Chromium sends the first bytes of a handshake only once the tunnel answers, so what is held here is the secret holder's own. */
export const EARLY_LIMIT_BYTES = 64 * 1024

/** A request's or an answer's headers, far past Node's 16 KB: a site with many cookies passes that, and Chromium allows more. */
const MAX_MESSAGE_HEADERS = 256 * 1024
/** The front's own server: the caller holds the secret and is on this machine, so a slow route's upload is not cut by a clock. Node ties the headers' clock to the request's, so it is named. */
export const SERVER_LIMITS = { requestTimeout: 0, headersTimeout: 60_000, maxHeaderSize: MAX_MESSAGE_HEADERS }
const USERNAME = 'orivon'
/** The realm a front names in its challenge, which is Orivon's to answer and never the person's. */
export const FRONT_REALM = 'orivon-route'
const PROXY_AUTHENTICATE = `Basic realm="${FRONT_REALM}"`
/**
 * Set on every answer the front makes itself to a plain http request: a refusal, a caller without the secret, a route that failed. A listener on the session sees
 * the front's answer as it sees a site's, so this is how the two are told apart (`found-discovery.ts`). An answer forwarded from the route never carries it: the
 * front drops it from what it forwards, in either direction.
 */
export const FRONT_ANSWER_HEADER = 'x-orivon-front'
const OWN_ANSWER = { [FRONT_ANSWER_HEADER]: 'answer' }
/** Hop-by-hop headers and the credentials of this hop, and the front's own mark: none reaches the target or the page. */
const NOT_FORWARDED = new Set(['proxy-authorization', 'proxy-connection', 'proxy-authenticate', 'connection', 'keep-alive', 'te', 'trailer', 'upgrade', FRONT_ANSWER_HEADER])

function same (a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** `host:port` as a CONNECT line writes it, or undefined for anything else. */
function parseAuthority (text: string): { host: string, port: number } | undefined {
  const split = text.lastIndexOf(':')
  if (split <= 0) return undefined
  const portText = text.slice(split + 1)
  if (!/^\d{1,5}$/.test(portText)) return undefined
  const port = Number(portText)
  let host = text.slice(0, split)
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (port < 1 || host === '' || !/^[A-Za-z0-9.:_-]+$/.test(host)) return undefined
  return port > 65535 ? undefined : { host, port }
}

/** `http://host[:port]/path` as a proxy request line carries it, or undefined for any other form: a proxy forwards absolute http requests and nothing else. */
function absoluteHttpTarget (text: string): { host: string, port: number, authority: string, path: string, url: string } | undefined {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' || url.hostname === '' || url.username !== '' || url.password !== '') return undefined
  const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname
  return { host, port: url.port === '' ? 80 : Number(url.port), authority: url.host, path: `${url.pathname}${url.search}`, url: url.href }
}

/**
 * What a script is asked about for a CONNECT to `host:port`, the URL it is mainly for first: a tunnel to port 443 carries `https:` or
 * `wss:`; one to port 80 carries `ws:` (or `wss:`), and one to any other port a web socket of either scheme. A per-scheme proxy
 * setting answers each scheme for itself, so every port but 443 is asked about under both. Undefined for a host that is no URL's,
 * which only a front with `open` refuses.
 */
export function connectUrls (host: string, port: number): readonly string[] | undefined {
  const authority = host.includes(':') ? `[${host}]` : host
  const about = (scheme: 'http' | 'https'): string => new URL(`${scheme}://${authority}:${String(port)}/`).href
  try {
    if (port === 443) return [about('https')]
    return port === 80 ? [about('http'), about('https')] : [about('https'), about('http')]
  } catch {
    return undefined
  }
}

/** What a road to an HTTP proxy that is sent a plain request as it is makes of the status of the proxy's answer and the values of its `Proxy-Authenticate` headers: a refusal replaces the answer, undefined lets it through. */
export type ForwardJudge = (status: number, challenges: readonly string[]) => FrontRefusal | undefined | Promise<FrontRefusal | undefined>

const forwarding = new WeakMap<Socket, ForwardJudge>()

/**
 * Marks `socket`, a connection to an HTTP or HTTPS proxy with nothing said on it yet, as one a plain http request is written to as it is: in absolute form,
 * `GET http://host/path`, where Chromium sends a proxy a request for a plain page and never a `CONNECT host:80`, which a proxy that filters or caches
 * plain http refuses. `judge` sees the status of the proxy's answer first.
 */
export function forwardedStream (socket: Socket, judge: ForwardJudge): Socket {
  forwarding.set(socket, judge)
  return socket
}

const local = new WeakSet<Socket>()

/**
 * Marks `socket`, which an `open` splices to a listener on this computer (the verifier's own), as a stream no route carried: the first byte back on it is that listener's answer, which says
 * nothing of the tunnel the front belongs to, so `onAnswered` is never told of it. The mark is the opener's, made where it dials: an address says nothing, since a proxy on this computer
 * has a loopback address too and what it carries is the route's.
 */
export function localStream (socket: Socket): Socket {
  local.add(socket)
  return socket
}

const PAGE_STYLE = 'font:16px system-ui,sans-serif;max-width:32em;margin:4em auto;padding:0 1em'

/** What a page asked for as plain http sees when the route could not carry the request: Chromium draws an empty answer as a blank page. */
export const NOT_CARRIED_PAGE = `<!doctype html><meta charset="utf-8"><title>The tunnel did not carry this page</title><body style="${PAGE_STYLE}"><h1>The tunnel did not carry this page</h1><p>Nothing was sent outside it. Open Settings, then Tunnels, to see why it is not working, and try again.</p></body>`

const asText = (value: string): string => value.replace(/[&<>"']/g, (character) => `&#${String(character.charCodeAt(0))};`)

/** The page for a plain http request that was not carried: the reason, as text, under `title`. */
export function refusalPage (reason: string, title = 'Orivon did not load this page'): string {
  return `<!doctype html><meta charset="utf-8"><title>${asText(title)}</title><body style="${PAGE_STYLE}"><h1>${asText(title)}</h1><p>${asText(reason)}</p></body>`
}

/** The words for an `open` that failed without saying why. */
const NOT_REACHED = 'Orivon could not reach this site.'

/** The reason phrase to write back: none when it holds what Node refuses to put on a status line. */
function reasonFor (reason: string | undefined): string {
  return reason === undefined || /[^\t\x20-\x7e\x80-\xff]/.test(reason) ? '' : reason
}

/** Why a front with `open` refuses a name a protocol serves, which the page of a tunnel front would not say. */
export const ROUTED_NAME_NOT_CARRIED = 'Orivon opens this name itself, so it is never sent through your proxy.'

/** The page a plain http request is answered with when it was not carried: the reason as text under `title` where one was given, or the tunnel's own page where none was. */
function showRefusal (res: ServerResponse, status: number, reason: string | undefined, title?: string): void {
  const page = reason === undefined ? NOT_CARRIED_PAGE : refusalPage(reason, title)
  res.writeHead(status, { ...OWN_ANSWER, Connection: 'close', 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(page) }).end(page)
}

function refuse (socket: Duplex, status: string, extraHeaders = ''): void {
  socket.end(`HTTP/1.1 ${status}\r\n${extraHeaders}Connection: close\r\nContent-Length: 0\r\n\r\n`)
}

let spellingNote: ((host: string, port: number) => void) | undefined

/** Called once at start: `note` is told the host and port of each root-dot spelling a front refuses itself, so the sheet over the tab can say why. */
export function setSpellingNote (note: ((host: string, port: number) => void) | undefined): void {
  spellingNote = note
}

let replyNote: ((host: string, port: number, reply: number | undefined) => void) | undefined

/**
 * Called once at start: `note` is told, for each connection the route was asked for, the reply code of a proxy that refused it (RFC 1928 section 6), or undefined when the route carried it or
 * failed another way, so the sheet over the tab can say what the proxy answered: a `CONNECT` the front answers with a failure drops its body.
 */
export function setReplyNote (note: ((host: string, port: number, reply: number | undefined) => void) | undefined): void {
  replyNote = note
}

export async function startRouteFront (options: RouteFrontOptions): Promise<RouteFront> {
  const secret = options.secret ?? randomBytes(24).toString('hex')
  const pathOf = options.pathOf ?? ((host: string): NamePath => NAME_ROUTER.pathOf(host))
  const expected = `Basic ${Buffer.from(`${USERNAME}:${secret}`).toString('base64')}`
  const live = new Set<Duplex>()
  const noteAnswered = (host: string, stream: Socket): (() => void) | undefined => options.onAnswered === undefined || isLoopbackHost(host) || local.has(stream) ? undefined : () => { try { options.onAnswered?.() } catch { /* what listens is not the connection's */ } }
  const authorised = (req: IncomingMessage): boolean => {
    const given = req.headers['proxy-authorization']
    return typeof given === 'string' && same(given, expected)
  }
  const track = (...sockets: Duplex[]): void => {
    for (const socket of sockets) {
      live.add(socket)
      socket.once('close', () => { live.delete(socket) })
    }
  }

  /**
   * The stream to the target through the app's route (or `open`), or the status line that says why there is none, and the reason when `open` gave one, or when the route's proxy
   * answered that the site is why not (the title, then, is the site's: a plain http page is not blamed on the tunnel).
   * A host the table puts on the integration path, in any spelling the table reads, is refused before the route is asked, unless the front's `integration` carries it:
   * the route's far end would look the name up. That holds for a domain whose row was revoked and for every other name once `*` has a chain as it does for `.eth`.
   * A front with `open` refuses only the root-dot spelling of such a name, which is another origin for the same name: `open` refuses every other one itself.
   * A name under a domain found for a proxy is no such host: the router puts it on the engine path, so the route carries it and the chain is never asked about it.
   */
  async function reach (host: string, port: number, urls: readonly string[] | undefined, signal: AbortSignal, plain = false): Promise<{ socket: Socket } | { status: string, reason?: string, title?: string, secure?: true }> {
    const onPath = pathOf(host) === 'integration'
    const open = options.open ?? (options.integration !== undefined && onPath ? options.integration : undefined)
    if (open === undefined) {
      if (onPath) {
        if (host.endsWith('.')) spellingNote?.(host, port)
        return { status: '403 Forbidden' }
      }
    } else if (host.endsWith('.') && onPath) {
      spellingNote?.(host, port)
      return { status: '403 Forbidden', reason: ROUTED_NAME_NOT_CARRIED }
    }
    if (open !== undefined) {
      const [url, ...also] = urls ?? []
      if (url === undefined) return { status: '400 Bad Request' }
      try {
        return { socket: await open({ host, port, url, ...(also.length > 0 ? { alsoAsk: also } : {}), ...(plain ? { plain: true as const } : {}), signal }) }
      } catch (error) {
        const refusal = error instanceof FrontRefusal ? error : new FrontRefusal(502, NOT_REACHED)
        return { status: `${String(refusal.status)} ${REFUSAL_STATUS[refusal.status]}`, reason: refusal.reason, ...(refusal.secure ? { secure: true as const } : {}) }
      }
    }
    const provider = options.provider?.()
    if (provider === undefined) {
      const why = options.unavailable?.()
      return why === undefined ? { status: '503 Service Unavailable' } : { status: '503 Service Unavailable', reason: why, ...(options.unavailableTitle === undefined ? {} : { title: options.unavailableTitle }) }
    }
    try {
      const socket = await provider.connect(host, port, signal)
      replyNote?.(host, port, undefined)
      return { socket }
    } catch (error) {
      const reply = proxyReplyOf(error)
      replyNote?.(host, port, reply)
      const word = reply === undefined ? undefined : siteWordOfReply(reply)
      return word === undefined ? { status: '502 Bad Gateway' } : { status: '502 Bad Gateway', reason: siteRefusalSentence(word, true), title: SITE_REFUSAL_TITLE }
    }
  }

  const server: Server = createServer(SERVER_LIMITS, (req, res) => {
    forward(req, res).catch(() => { if (!res.headersSent) res.writeHead(502, OWN_ANSWER).end(); else res.destroy() })
  })

  server.on('connection', (socket) => {
    socket.on('error', () => {})
    track(socket)
  })

  server.on('connect', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => {})
    if (!authorised(req)) { refuse(socket, '407 Proxy Authentication Required', `Proxy-Authenticate: ${PROXY_AUTHENTICATE}\r\n`); return }
    const target = parseAuthority(req.url ?? '')
    if (target === undefined) { refuse(socket, '400 Bad Request'); return }
    // Read from the start, so the client giving up is heard while the route is still connecting, and anything it sends
    // early is kept for the tunnel.
    const early: Buffer[] = head.length > 0 ? [head] : []
    let earlyBytes = head.length
    const keepEarly = (chunk: Buffer): void => {
      earlyBytes += chunk.length
      if (earlyBytes > EARLY_LIMIT_BYTES) {
        early.length = 0
        socket.destroy()
        return
      }
      early.push(chunk)
    }
    if (earlyBytes > EARLY_LIMIT_BYTES) { early.length = 0; socket.destroy(); return }
    socket.on('data', keepEarly)
    const abandoned = new AbortController()
    const onClose = (): void => { abandoned.abort() }
    // The server accepts half-open connections, so a client that hung up is first heard as 'end'.
    socket.once('close', onClose)
    socket.once('end', onClose)
    reach(target.host, target.port, connectUrls(target.host, target.port), abandoned.signal).then((opened) => {
      socket.off('close', onClose)
      socket.off('end', onClose)
      socket.off('data', keepEarly)
      if ('status' in opened) { refuse(socket, opened.status); return }
      const upstream = opened.socket
      if (socket.destroyed) { upstream.destroy(); return }
      track(upstream)
      upstream.on('error', () => { socket.destroy() })
      socket.on('close', () => { upstream.destroy() })
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (early.length > 0) upstream.write(Buffer.concat(early))
      const answered = noteAnswered(target.host, upstream)
      if (answered !== undefined) upstream.once('data', answered)
      upstream.pipe(socket)
      socket.pipe(upstream)
    }).catch(() => { socket.destroy() })
  })

  async function forward (req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!authorised(req)) {
      res.writeHead(407, { ...OWN_ANSWER, 'Proxy-Authenticate': PROXY_AUTHENTICATE, Connection: 'close', 'Content-Length': 0 }).end()
      return
    }
    const target = absoluteHttpTarget(req.url ?? '')
    if (target === undefined) {
      res.writeHead(400, { ...OWN_ANSWER, Connection: 'close', 'Content-Length': 0 }).end()
      return
    }
    const abandoned = new AbortController()
    res.once('close', () => { abandoned.abort() })
    const opened = await reach(target.host, target.port, [target.url], abandoned.signal, true)
    if ('status' in opened) {
      if (opened.secure === true && (req.method === 'GET' || req.method === 'HEAD')) {
        res.writeHead(307, { ...OWN_ANSWER, Location: `https://${target.host}${target.path}`, 'Cache-Control': 'no-store', Connection: 'close', 'Content-Length': 0 }).end()
        return
      }
      showRefusal(res, Number.parseInt(opened.status, 10), opened.reason, opened.title)
      return
    }
    const carrier = opened.socket
    const byTunnel = options.open === undefined && (options.integration === undefined || pathOf(target.host) !== 'integration')
    const judge = forwarding.get(carrier)
    if (res.destroyed) { carrier.destroy(); return }
    track(carrier)
    // A client that gave up leaves nothing open on the route.
    res.once('close', () => { if (!res.writableFinished) carrier.destroy() })

    // Headers the client named in `Connection` describe its hop, not the target's.
    const named = new Set(String(req.headers.connection ?? '').split(',').map((token) => token.trim().toLowerCase()).filter((token) => token !== ''))
    const headers: Record<string, string | string[]> = {}
    for (const [name, value] of Object.entries(req.headers)) if (value !== undefined && !NOT_FORWARDED.has(name) && !named.has(name)) headers[name] = value
    headers.connection = 'close'
    // The address in the request line is the destination, whatever Host says. The server of a written name is asked for by that name.
    const written = writtenAskedOf(carrier)
    headers.host = written?.host ?? target.authority
    // A proxy that is sent the request as it is takes the address, not the path; a site, or a tunnel to one, takes the path.
    const upstream = httpRequest({ createConnection: () => carrier, host: target.host, port: target.port, method: req.method, path: judge === undefined ? target.path : `http://${target.authority}${target.path}`, headers, maxHeaderSize: MAX_MESSAGE_HEADERS })
    const answered = noteAnswered(target.host, carrier)
    const judged = async (answer: IncomingMessage): Promise<void> => {
      const refusal = await judge?.(answer.statusCode ?? 502, answer.headersDistinct['proxy-authenticate'] ?? [])
      if (refusal !== undefined) {
        answer.destroy()
        carrier.destroy()
        showRefusal(res, refusal.status, refusal.reason)
        return
      }
      answered?.()
      const forwarded: string[] = []
      for (let index = 0; index + 1 < answer.rawHeaders.length; index += 2) {
        const name = answer.rawHeaders[index] ?? ''
        const value = answer.rawHeaders[index + 1] ?? ''
        if (!NOT_FORWARDED.has(name.toLowerCase())) forwarded.push(name, written !== undefined && name.toLowerCase() === 'location' ? hostLocation(value, target.host) : value)
      }
      try {
        res.writeHead(answer.statusCode ?? 502, reasonFor(answer.statusMessage), forwarded)
      } catch {
        // The head is the far server's to write, and Node refuses some of what one may hold: the page is told so, not left with a cut connection.
        carrier.destroy()
        res.writeHead(502, { ...OWN_ANSWER, Connection: 'close', 'Content-Length': 0 }).end()
        return
      }
      answer.pipe(res)
      // A body cut short must not leave the client waiting for the rest.
      answer.on('error', () => { res.destroy() })
      answer.on('aborted', () => { res.destroy() })
    }
    upstream.on('response', (answer) => {
      judged(answer).catch(() => { res.destroy(); carrier.destroy() })
    })
    upstream.on('error', () => {
      if (res.headersSent) { res.destroy(); return }
      // Only a stream the tunnel itself carried is blamed on it: `open` and the integration path are other roads.
      showRefusal(res, 502, byTunnel ? undefined : NOT_REACHED)
    })
    // A route hands its stream over paused (the provider's contract); the request reads it from here on.
    upstream.on('socket', (socket) => { socket.resume() })
    req.pipe(upstream)
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  server.once('close', () => { options.onClosed?.() })
  const { port } = server.address() as AddressInfo

  const closeTunnels = (): void => { for (const socket of [...live]) socket.destroy() }
  return {
    port,
    username: USERNAME,
    secret,
    closeTunnels,
    drain: async () => {
      // A connection with no request in flight has nothing to finish.
      server.closeIdleConnections()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    },
    close: async () => {
      closeTunnels()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}
