// One connection through a proxy the system names (an HTTP or HTTPS proxy by CONNECT, SOCKS5, SOCKS4), or straight to the
// address for a first `DIRECT`, for the name relay and for the local nodes. The proxy is asked for exactly the host the caller
// hands over: the relay hands `connectThroughProxy` and `connectDirect` an address, and `connectThroughProxyByName` a name it has
// checked, for a host the person's order sent to the engine. Every call hands the stream back paused. Tied to the operating
// system's network (`node:net`, `node:tls`), not to Electron.

import { connect as netConnect, isIP } from 'node:net'
import type { Socket } from 'node:net'
import { connect as tlsConnect, getCACertificates } from 'node:tls'
import { SocksClient } from 'socks'
import { answersPerConnection } from './proxy-authorization.js'
import { createSocks5Provider } from './socks5.js'
import type { Socks5Credentials } from './socks5.js'

/** A proxy the system names, as the URL scheme a session's proxy rules give it (`SOCKS` is `socks4`). */
export interface ProxyEntry {
  readonly scheme: 'http' | 'https' | 'socks5' | 'socks4'
  /** A name, or an IP literal without brackets. */
  readonly host: string
  readonly port: number
}

/** How long each step of reaching an address (connecting, then the proxy's answer) may take. */
export const UPSTREAM_TIMEOUT_MS = 15_000
const MAX_HEAD_BYTES = 16_384

/** What a failure means for what comes next: `proxy`, this proxy could not be reached (try the next one of the list); `address`, it could not reach that address (try the next address); `final`, neither would change the answer. */
export type UpstreamEffect = 'proxy' | 'address' | 'final'

export class UpstreamFailure extends Error {
  readonly effect: UpstreamEffect
  readonly word: 'unreachable' | 'sign-in' | 'refused'
  /** For a `sign-in`: whether the proxy's challenge is one only a connection can answer (`answersPerConnection`). */
  readonly connectionBased: boolean
  constructor (effect: UpstreamEffect, word: UpstreamFailure['word'], connectionBased = false) {
    super(`the upstream did not carry the connection (${effect}, ${word})`)
    this.effect = effect
    this.word = word
    this.connectionBased = connectionBased
  }
}

/** What a `CONNECT` carries to sign in to the proxy it is sent to. */
export interface ProxySignInHeader { readonly value: string }

/** Signs in to an HTTP or HTTPS proxy that asks for it. What it gives is written to a connection to that proxy, ahead of the tunnel, and nowhere else. */
export interface ProxySignIn {
  /** What to send before the proxy asks, once it has been signed in to. */
  readonly ahead: (proxy: ProxyEntry, authority: string) => ProxySignInHeader | undefined
  /**
   * The proxy answered 407 to `sent`, with these `Proxy-Authenticate` lines: what to try next, `refused` when the sign-in stands and
   * the proxy will not carry this connection, or undefined when there is none to give. May wait for a person; rejects when `signal` fires.
   */
  readonly asked: (proxy: ProxyEntry, authority: string, challenges: readonly string[], sent: ProxySignInHeader | undefined, signal: AbortSignal) => Promise<ProxySignInHeader | 'refused' | undefined>
  /** The proxy took `sent`, whether or not it then carried the connection. */
  readonly taken: (proxy: ProxyEntry, sent: ProxySignInHeader) => void
  /** The connection that carried `sent`, or was to, is over; the proxy may have said nothing of it. */
  readonly over: (sent: ProxySignInHeader) => void
}

export interface UpstreamOptions {
  readonly timeoutMs?: number
  readonly signIn?: ProxySignIn
  /** The certificates an HTTPS proxy is verified against, as PEM; the bundled and the system's roots when left out. */
  readonly roots?: readonly string[]
  /** Offered to a SOCKS5 proxy next to "no authentication", for one that keeps connections apart by them. */
  readonly credentials?: Socks5Credentials
}

/** What a connection that its client gave up on rejects with. */
export function abandoned (): Error {
  return Object.assign(new Error('the connection was abandoned'), { name: 'AbortError' })
}

function ignore (): void {}

/** Resolves with `socket`, paused, once it emits `ready`; rejects as `effect` on an error or the time allowed, and as an abort when `signal` fires. */
async function readied (socket: Socket, ready: 'connect' | 'secureConnect', signal: AbortSignal, timeoutMs: number, effect: UpstreamEffect): Promise<Socket> {
  socket.on('error', ignore)
  return await new Promise((resolve, reject) => {
    const finish = (): void => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); socket.off(ready, onReady); socket.off('error', onError) }
    const onError = (): void => { finish(); socket.destroy(); reject(new UpstreamFailure(effect, 'unreachable')) }
    const onAbort = (): void => { finish(); socket.destroy(); reject(abandoned()) }
    const onReady = (): void => { finish(); socket.pause(); resolve(socket) }
    const timer = setTimeout(onError, timeoutMs)
    if (signal.aborted) { onAbort(); return }
    signal.addEventListener('abort', onAbort, { once: true })
    socket.once('error', onError)
    socket.once(ready, onReady)
  })
}

let systemRoots: string[] | undefined | null = null

/** The roots Node reads: its bundled ones and the operating system's. A runtime that cannot read the system's keeps Node's own. */
function trustedRoots (): string[] | undefined {
  if (systemRoots === null) {
    try {
      systemRoots = [...getCACertificates('bundled'), ...getCACertificates('system')]
    } catch {
      systemRoots = undefined
    }
  }
  return systemRoots
}

/** A connection to `proxy`, an HTTP or HTTPS proxy, paused, with nothing said on it: a `CONNECT` is written to it, or a plain request as it is. */
export async function dialProxy (proxy: ProxyEntry, signal: AbortSignal, options: UpstreamOptions = {}): Promise<Socket> {
  const timeoutMs = options.timeoutMs ?? UPSTREAM_TIMEOUT_MS
  if (proxy.scheme === 'https') {
    const ca = options.roots === undefined ? trustedRoots() : [...options.roots]
    const secure = tlsConnect({ host: proxy.host, port: proxy.port, ...(isIP(proxy.host) === 0 ? { servername: proxy.host } : {}), ...(ca === undefined ? {} : { ca }) })
    return await readied(secure, 'secureConnect', signal, timeoutMs, 'proxy')
  }
  return await readied(netConnect({ host: proxy.host, port: proxy.port }), 'connect', signal, timeoutMs, 'proxy')
}

/** The proxy's answer to a CONNECT: its status, what it asks for a sign-in, and whatever followed its head. The stream is paused afterwards. */
async function readAnswer (socket: Socket, signal: AbortSignal, timeoutMs: number): Promise<{ status: number, challenges: string[], rest: Buffer }> {
  return await new Promise((resolve, reject) => {
    let buffered = Buffer.alloc(0)
    const finish = (): void => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); socket.off('data', onData); socket.off('close', onClose); socket.pause() }
    const fail = (error: Error): void => { finish(); reject(error) }
    const onClose = (): void => { fail(new UpstreamFailure('proxy', 'unreachable')) }
    const onAbort = (): void => { fail(abandoned()) }
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk])
      const end = buffered.indexOf('\r\n\r\n')
      if (end === -1) {
        if (buffered.length > MAX_HEAD_BYTES) fail(new UpstreamFailure('proxy', 'unreachable'))
        return
      }
      const head = buffered.subarray(0, end).toString('latin1')
      const status = /^HTTP\/1\.[01] (\d{3})[ \r]/.exec(`${head}\r`)
      if (status === null) { fail(new UpstreamFailure('proxy', 'unreachable')); return }
      finish()
      const challenges = head.split('\r\n').flatMap((line) => /^proxy-authenticate:\s*(.*)$/i.exec(line)?.[1] ?? [])
      resolve({ status: Number(status[1]), challenges, rest: buffered.subarray(end + 4) })
    }
    const timer = setTimeout(() => { fail(new UpstreamFailure('address', 'unreachable')) }, timeoutMs)
    signal.addEventListener('abort', onAbort, { once: true })
    socket.on('data', onData)
    socket.once('close', onClose)
    socket.resume()
  })
}

/** Whether a proxy's status to a CONNECT says that address could not be reached, so that the next is worth a try; a 403 or 407 ends the attempt. */
export function nextAddressAfterStatus (status: number): boolean {
  return status === 502 || status === 503 || status === 504
}

/** Whether the word a SOCKS proxy gives for a refused connect (the `socks` package's name for the reply) says the address was unreachable or refused. */
export function nextAddressAfterSocks (reply: string): boolean {
  return reply === 'NetworkUnreachable' || reply === 'HostUnreachable' || reply === 'ConnectionRefused' || reply === 'Failed'
}

function failureOfStatus (status: number, challenges: readonly string[]): UpstreamFailure {
  if (nextAddressAfterStatus(status)) return new UpstreamFailure('address', 'unreachable')
  return status === 407 ? new UpstreamFailure('final', 'sign-in', answersPerConnection(challenges)) : new UpstreamFailure('final', 'refused')
}

/** How often one connection may answer a proxy that goes on asking: a nonce that grew old costs a try, and so does each wrong answer. */
const SIGN_IN_TRIES = 5

/**
 * `CONNECT <address>:<port>` to an HTTP or HTTPS proxy. The request carries the host it was handed and nothing else that could name a
 * site. A proxy that asks for a sign-in is answered by `options.signIn` on a new connection, so what it sent with its refusal is no
 * part of the tunnel.
 */
async function viaConnect (proxy: ProxyEntry, address: string, port: number, signal: AbortSignal, options: UpstreamOptions): Promise<Socket> {
  const authority = `${isIP(address) === 6 ? `[${address}]` : address}:${String(port)}`
  const { signIn } = options
  let sent = signIn?.ahead(proxy, authority)
  for (let tries = 1; ; tries += 1) {
    let socket: Socket | undefined
    try {
      socket = await dialProxy(proxy, signal, options)
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${sent === undefined ? '' : `Proxy-Authorization: ${sent.value}\r\n`}\r\n`)
      const { status, challenges, rest } = await readAnswer(socket, signal, options.timeoutMs ?? UPSTREAM_TIMEOUT_MS)
      if (status !== 407 && sent !== undefined) signIn?.taken(proxy, sent)
      if (status >= 200 && status < 300) {
        if (rest.length > 0) socket.unshift(rest)
        return socket
      }
      if (status !== 407 || signIn === undefined) throw failureOfStatus(status, challenges)
      socket.destroy()
      const next = tries < SIGN_IN_TRIES ? await signIn.asked(proxy, authority, challenges, sent, signal) : 'refused'
      if (next === 'refused') throw new UpstreamFailure('final', 'refused')
      if (next === undefined) throw new UpstreamFailure('final', 'sign-in', answersPerConnection(challenges))
      sent = next
    } catch (error) {
      socket?.destroy()
      if (sent !== undefined) signIn?.over(sent)
      throw error
    }
  }
}

/** What an error from the `socks` package says about the proxy's answer; one that is not an answer means the proxy could not be reached. */
function failureOfSocks (error: unknown): UpstreamFailure {
  const message = error instanceof Error ? error.message : ''
  const rejected = /^Socks[45] [Pp]roxy rejected connection - \(?(\w+)/.exec(message)
  if (rejected !== null) {
    const reply = rejected[1] ?? ''
    if (nextAddressAfterSocks(reply)) return new UpstreamFailure('address', 'unreachable')
    return new UpstreamFailure('final', reply === 'Rejected' || reply === 'RejectedIdent' ? 'sign-in' : 'refused')
  }
  if (/Authentication failed|no accepted authentication type/.test(message)) return new UpstreamFailure('final', 'sign-in')
  return new UpstreamFailure(message === 'Proxy connection timed out' ? 'address' : 'proxy', 'unreachable')
}

/** Bytes the proxy sent behind its answer are the target's first words: held until the package has resumed the stream, then put back in front of it. */
async function keepEarlyBytes (socket: Socket): Promise<void> {
  const held: Buffer[] = []
  const hold = (chunk: Buffer): void => { held.push(chunk) }
  socket.on('data', hold)
  await new Promise<void>((resolve) => { setImmediate(resolve) })
  socket.off('data', hold)
  socket.pause()
  if (held.length > 0 && !socket.destroyed) socket.unshift(Buffer.concat(held))
}

async function viaSocks4 (proxy: ProxyEntry, address: string, port: number, signal: AbortSignal, options: UpstreamOptions): Promise<Socket> {
  const timeoutMs = options.timeoutMs ?? UPSTREAM_TIMEOUT_MS
  const socket = await dialProxy(proxy, signal, options)
  socket.resume()
  const onAbort = (): void => { socket.destroy() }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    const established = await SocksClient.createConnection({ proxy: { host: proxy.host, port: proxy.port, type: 4 }, command: 'connect', destination: { host: address, port }, existing_socket: socket, timeout: timeoutMs })
    await keepEarlyBytes(established.socket)
    return established.socket
  } catch (error) {
    socket.destroy()
    throw signal.aborted ? abandoned() : failureOfSocks(error)
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

async function viaSocks5 (proxy: ProxyEntry, address: string, port: number, signal: AbortSignal, options: UpstreamOptions): Promise<Socket> {
  try {
    return await createSocks5Provider({ host: proxy.host, port: proxy.port, timeoutMs: options.timeoutMs ?? UPSTREAM_TIMEOUT_MS, ...(options.credentials === undefined ? {} : { credentials: options.credentials }) }).connect(address, port, signal)
  } catch (error) {
    throw signal.aborted ? abandoned() : failureOfSocks(error)
  }
}

/**
 * A stream to `address:port` through `proxy`, paused. Rejects with an `UpstreamFailure` saying what to try next, or with an
 * `AbortError` when `signal` fires first. `address` may be a name where the proxy is to look it up (SOCKS4 takes one as 4a); SOCKS4
 * carries no IPv6 address.
 */
export async function connectThroughProxy (proxy: ProxyEntry, address: string, port: number, signal: AbortSignal, options: UpstreamOptions = {}): Promise<Socket> {
  if (proxy.scheme === 'socks4' && isIP(address) === 6) throw new UpstreamFailure('address', 'unreachable')
  if (proxy.scheme === 'socks5') return await viaSocks5(proxy, address, port, signal, options)
  if (proxy.scheme === 'socks4') return await viaSocks4(proxy, address, port, signal, options)
  return await viaConnect(proxy, address, port, signal, options)
}

/** What a name may be where it is written into a proxy's request: letters, digits, hyphens, underscores and dots, as Chromium's own host names are, and no more than DNS allows. A line break or a space would end the request line and begin another. */
const PROXY_HOST_NAME = /^[a-z0-9_]([a-z0-9._-]*[a-z0-9_])?$/i
const MAX_HOST_NAME_CHARACTERS = 253

/**
 * A stream to `host:port` through `proxy`, paused, with `host` given to the proxy as a name: `CONNECT host:port` to an HTTP or HTTPS
 * proxy, a domain-name address to SOCKS5, and SOCKS4a's name to SOCKS4. The proxy looks the name up, as it would for Chromium. A
 * name that is not made of the characters a host name has is refused (`final`) before the proxy is dialled, and an IP literal is
 * connected to as an address. Rejects as `connectThroughProxy` does.
 */
export async function connectThroughProxyByName (proxy: ProxyEntry, host: string, port: number, signal: AbortSignal, options: UpstreamOptions = {}): Promise<Socket> {
  if (isIP(host) !== 0) return await connectThroughProxy(proxy, host, port, signal, options)
  if (host.length > MAX_HOST_NAME_CHARACTERS || !PROXY_HOST_NAME.test(host)) throw new UpstreamFailure('final', 'refused')
  if (proxy.scheme === 'socks5') return await viaSocks5(proxy, host, port, signal, options)
  if (proxy.scheme === 'socks4') return await viaSocks4(proxy, host, port, signal, options)
  return await viaConnect(proxy, host, port, signal, options)
}

/** A stream straight to `address:port`, paused, for a connection the system sends outside any proxy. */
export async function connectDirect (address: string, port: number, signal: AbortSignal, options: UpstreamOptions = {}): Promise<Socket> {
  return await readied(netConnect({ host: address, port }), 'connect', signal, options.timeoutMs ?? UPSTREAM_TIMEOUT_MS, 'address')
}
