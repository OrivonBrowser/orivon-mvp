// Upstreams on loopback for the relay's tests: an HTTP CONNECT proxy (plain or over TLS) that records what it was asked, a
// SOCKS4 proxy, and a server that echoes. A name reaches a destination only through `targets`, which maps the address the
// relay was asked for (a documentation address no test reaches) to the local port that stands in for it. Not *.test.ts, so
// vitest does not collect it as a suite.

import { createHash, randomBytes } from 'node:crypto'
import { connect as netConnect, createServer, isIP } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'

export interface Started {
  readonly port: number
}

const open: Array<() => Promise<void>> = []
const watched: ConnectProxy[] = []

/** Closes everything started since the last call; a test file runs it after each test. */
export async function closeAll (): Promise<void> {
  while (open.length > 0) await open.pop()?.()
  const named = watched.splice(0).flatMap((proxy) => proxy.namesSeen)
  if (named.length > 0) throw new Error(`a CONNECT proxy was asked for a name: ${named.join(' | ')}`)
}

/** Listens on a free loopback port and arranges for the server and every connection to it to be closed. */
export async function listening (server: Server): Promise<number> {
  const sockets = new Set<Socket>()
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {}) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  open.push(async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  })
  return (server.address() as AddressInfo).port
}

/** A loopback port nothing listens on. */
export async function closedPort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  return port
}

/** Runs `close` at `closeAll`, for a server this module did not start. */
export function closeLater (close: () => Promise<void>): void {
  open.push(close)
}

/** Keeps a socket a test opened until `closeAll`. */
export function keep<T extends Socket> (socket: T): T {
  socket.on('error', () => {})
  open.push(async () => { socket.destroy() })
  return socket
}

/** A TCP server that writes back whatever it reads, and sends `greeting` first when given. */
export async function startEcho (greeting?: string): Promise<Started & { readonly connections: () => number }> {
  let connections = 0
  const server = createServer((socket) => {
    connections += 1
    if (greeting !== undefined) socket.write(greeting)
    socket.on('data', (chunk) => socket.write(chunk))
  })
  const port = await listening(server)
  return { port, connections: () => connections }
}

export interface SeenConnect {
  /** The request line as it arrived. */
  readonly requestLine: string
  /** Header names in lowercase. */
  readonly headers: Readonly<Record<string, string>>
}

export interface ConnectProxyOptions {
  /** `address:port` to the local port that stands in for it; any other destination is answered 502. */
  readonly targets?: Readonly<Record<string, number>>
  /** Answers every CONNECT with this status instead of tunnelling. */
  readonly status?: number
  /** Written in the same segment as the 200 answer, as a server that speaks first would. */
  readonly firstBytes?: string
  /** The `Proxy-Authenticate` lines a refusal carries, one header each: a 407 with none is what a proxy that names no scheme sends. */
  readonly challenges?: readonly string[]
  /** Expects names: a request for one is not a failure of the test, and `targets` is keyed `name:port` for it. */
  readonly byName?: boolean
  /** The `Proxy-Authenticate` lines a CONNECT that is not signed in is answered 407 with; undefined lets it through, and `silence` leaves the request with no answer. Read for each request, so a test can change what it takes. */
  readonly wants?: (authorization: string | undefined, authority: string) => readonly string[] | 'silence' | undefined
  /** Accepts the connection and never answers. */
  readonly silent?: boolean
  /** Closes the connection after reading the request. */
  readonly hangUp?: boolean
  /** Answers with something that is not HTTP. */
  readonly garbage?: boolean
  /** Serves TLS with this key and certificate, as an HTTPS proxy does. */
  readonly tls?: { readonly key: string, readonly cert: string }
}

export interface ConnectProxy extends Started {
  /** One entry per request head, in order. */
  readonly seen: SeenConnect[]
  /** Every request whose line or `Host` named something but an IP literal: `closeAll` fails the test that left one. */
  readonly namesSeen: string[]
  /** What clients sent inside their tunnels, which reaches the far side and not the proxy. */
  readonly tunnelled: string[]
}

/** What `wants` answers for a proxy that takes one Basic login. */
export function basicProxy (username: string, password: string, realm = 'corp'): NonNullable<ConnectProxyOptions['wants']> {
  const good = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
  return (authorization) => authorization === good ? undefined : [`Basic realm="${realm}"`]
}

/** A Digest proxy (RFC 7616, `qop=auth`) that checks each answer by itself, with a nonce of its own for every challenge and `stale` for one it no longer takes. */
export function digestProxy (username: string, password: string, { algorithm = 'MD5', realm = 'corp', uses = Infinity }: { algorithm?: string, realm?: string, uses?: number } = {}): NonNullable<ConnectProxyOptions['wants']> {
  const live = new Map<string, number>()
  const hash = (text: string): string => createHash(algorithm.toLowerCase().startsWith('sha-256') ? 'sha256' : 'md5').update(text).digest('hex')
  return (authorization, authority) => {
    const nonce = randomBytes(8).toString('hex')
    const challenge = (stale: boolean): string[] => { live.set(nonce, 0); return [`Digest realm="${realm}", nonce="${nonce}", qop="auth", algorithm=${algorithm}, opaque="op,aque"${stale ? ', stale=true' : ''}`] }
    const fields = new Map([...(authorization ?? '').matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)].map(([, name = '', quoted, plain]) => [name, quoted ?? plain ?? '']))
    if (!authorization?.startsWith('Digest ')) return challenge(false)
    const used = live.get(fields.get('nonce') ?? '')
    if (used === undefined || used >= uses) return challenge(true)
    const count = Number.parseInt(fields.get('nc') ?? '', 16)
    let secret = hash(`${username}:${realm}:${password}`)
    if (algorithm.toLowerCase().endsWith('-sess')) secret = hash(`${secret}:${fields.get('nonce') ?? ''}:${fields.get('cnonce') ?? ''}`)
    const expected = hash([secret, fields.get('nonce'), fields.get('nc'), fields.get('cnonce'), 'auth', hash(`CONNECT:${authority}`)].join(':'))
    const right = fields.get('response') === expected && fields.get('uri') === authority && fields.get('username') === username && fields.get('opaque') === 'op,aque' && count > used
    if (!right) return challenge(false)
    live.set(fields.get('nonce') ?? '', count)
    return undefined
  }
}

/** The host of `host:port` or `[v6]:port`. */
function hostOf (authority: string): string {
  return authority.startsWith('[') ? authority.slice(1, authority.indexOf(']')) : authority.slice(0, authority.lastIndexOf(':'))
}

export async function startConnectProxy (options: ConnectProxyOptions = {}): Promise<ConnectProxy> {
  const seen: SeenConnect[] = []
  const namesSeen: string[] = []
  const tunnelled: string[] = []
  const serve = (socket: Socket): void => {
    socket.on('error', () => {})
    let buffered = Buffer.alloc(0)
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk])
      const end = buffered.indexOf('\r\n\r\n')
      if (end === -1) return
      socket.off('data', onData)
      const [requestLine = '', ...lines] = buffered.subarray(0, end).toString('latin1').split('\r\n')
      const headers: Record<string, string> = {}
      for (const line of lines) headers[line.slice(0, line.indexOf(':')).toLowerCase()] = line.slice(line.indexOf(':') + 1).trim()
      seen.push({ requestLine, headers })
      const target = requestLine.split(' ')[1] ?? ''
      if (isIP(hostOf(target)) === 0 || headers.host !== target) namesSeen.push(requestLine)
      const early = buffered.subarray(end + 4)
      if (options.silent === true) return
      if (options.hangUp === true) { socket.destroy(); return }
      if (options.garbage === true) { socket.end('this is not http\r\n\r\n'); return }
      const wants = options.wants?.(headers['proxy-authorization'], target)
      if (wants === 'silence') return
      if (wants !== undefined) { socket.end(`HTTP/1.1 407 Proxy Authentication Required\r\n${wants.map((line) => `Proxy-Authenticate: ${line}\r\n`).join('')}Content-Length: 6\r\n\r\ndenied`); return }
      const local = options.targets?.[target]
      const status = options.status ?? (local === undefined ? 502 : 200)
      if (status < 200 || status >= 300) { socket.end(`HTTP/1.1 ${String(status)} Refused\r\n${(options.challenges ?? []).map((value) => `Proxy-Authenticate: ${value}\r\n`).join('')}Content-Length: 0\r\n\r\n`); return }
      if (local === undefined) { socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); return }
      const upstream = netConnect({ host: '127.0.0.1', port: local })
      upstream.on('error', () => { socket.destroy() })
      socket.on('close', () => upstream.destroy())
      upstream.once('connect', () => {
        socket.write(`HTTP/1.1 200 Connection established\r\n\r\n${options.firstBytes ?? ''}`)
        socket.on('data', (sent: Buffer) => { tunnelled.push(sent.toString('latin1')) })
        if (early.length > 0) upstream.write(early)
        socket.pipe(upstream)
        upstream.pipe(socket)
      })
    }
    socket.on('data', onData)
  }
  const server = options.tls === undefined
    ? createServer(serve)
    : createTlsServer({ key: options.tls.key, cert: options.tls.cert }, serve)
  const port = await listening(server)
  const proxy = { port, seen, namesSeen, tunnelled }
  if (options.byName !== true) watched.push(proxy)
  return proxy
}

export interface Socks4Seen {
  readonly command: number
  readonly address: string
  readonly port: number
  readonly userId: string
}

export interface Socks4Proxy extends Started {
  readonly seen: Socks4Seen[]
}

/** A SOCKS4 proxy: `reply` is the code it answers with (90 granted, 91 failed, 92 or 93 the user id refused), and a granted one tunnels to `targets`. */
export async function startSocks4Proxy (options: { readonly targets?: Readonly<Record<string, number>>, readonly reply?: number } = {}): Promise<Socks4Proxy> {
  const seen: Socks4Seen[] = []
  const server = createServer((socket) => {
    socket.on('error', () => {})
    let buffered = Buffer.alloc(0)
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk])
      const nul = buffered.indexOf(0, 8)
      if (buffered.length < 9 || nul === -1) return
      socket.off('data', onData)
      const address = [...buffered.subarray(4, 8)].join('.')
      const port = buffered.readUInt16BE(2)
      seen.push({ command: buffered[1] ?? 0, address, port, userId: buffered.subarray(8, nul).toString('latin1') })
      const target = options.targets?.[`${address}:${String(port)}`]
      const code = options.reply ?? (target === undefined ? 91 : 90)
      const answer = Buffer.from([0, code, 0, 0, 0, 0, 0, 0])
      if (code !== 90 || target === undefined) { socket.end(answer); return }
      const early = buffered.subarray(nul + 1)
      const upstream = netConnect({ host: '127.0.0.1', port: target })
      upstream.on('error', () => { socket.destroy() })
      socket.on('close', () => upstream.destroy())
      upstream.once('connect', () => {
        socket.write(answer)
        if (early.length > 0) upstream.write(early)
        socket.pipe(upstream)
        upstream.pipe(socket)
      })
    }
    socket.on('data', onData)
  })
  const port = await listening(server)
  return { port, seen }
}

/** Reads from `socket` until `count` bytes have come, or it ends. */
export async function readBytes (socket: Socket, count: number): Promise<string> {
  return await new Promise((resolve) => {
    let text = ''
    const finish = (): void => { socket.off('data', onData); socket.off('close', finish); resolve(text) }
    const onData = (chunk: Buffer): void => { text += chunk.toString('latin1'); if (text.length >= count) finish() }
    socket.on('data', onData)
    socket.once('close', finish)
    socket.resume()
  })
}

export interface Socks4aSeen {
  readonly command: number
  /** The address field as four numbers: 0.0.0.x with x not zero is SOCKS4a's mark that a name follows. */
  readonly address: string
  readonly port: number
  readonly userId: string
  /** The name that followed the user id; undefined for a request that carried an address. */
  readonly host?: string
}

/** A SOCKS4a proxy: it reads the name after the user id when the address says one follows, and a granted request tunnels to `targets` (keyed `host:port`, or `address:port`). */
export async function startSocks4aProxy (options: { readonly targets?: Readonly<Record<string, number>>, readonly reply?: number } = {}): Promise<{ readonly port: number, readonly seen: Socks4aSeen[] }> {
  const seen: Socks4aSeen[] = []
  const server = createServer((socket) => {
    socket.on('error', () => {})
    let buffered = Buffer.alloc(0)
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk])
      const userEnd = buffered.indexOf(0, 8)
      if (buffered.length < 9 || userEnd === -1) return
      const address = [...buffered.subarray(4, 8)].join('.')
      const named = buffered[4] === 0 && buffered[5] === 0 && buffered[6] === 0 && buffered[7] !== 0
      const hostEnd = named ? buffered.indexOf(0, userEnd + 1) : userEnd
      if (hostEnd === -1) return
      socket.off('data', onData)
      const host = named ? buffered.subarray(userEnd + 1, hostEnd).toString('latin1') : undefined
      const port = buffered.readUInt16BE(2)
      seen.push({ command: buffered[1] ?? 0, address, port, userId: buffered.subarray(8, userEnd).toString('latin1'), ...(host === undefined ? {} : { host }) })
      const target = options.targets?.[`${host ?? address}:${String(port)}`]
      const code = options.reply ?? (target === undefined ? 91 : 90)
      const answer = Buffer.from([0, code, 0, 0, 0, 0, 0, 0])
      if (code !== 90 || target === undefined) { socket.end(answer); return }
      const early = buffered.subarray(hostEnd + 1)
      const upstream = netConnect({ host: '127.0.0.1', port: target })
      upstream.on('error', () => { socket.destroy() })
      socket.on('close', () => upstream.destroy())
      upstream.once('connect', () => {
        socket.write(answer)
        if (early.length > 0) upstream.write(early)
        socket.pipe(upstream)
        upstream.pipe(socket)
      })
    }
    socket.on('data', onData)
  })
  const port = await listening(server)
  return { port, seen }
}
