// WASI 0.2's socket addresses and error codes, and the names a program
// resolved. A program resolves a name and then connects to an address, while
// an app's grants usually name hosts: connecting by the name the program
// resolved lets the broker check the grant it would check for Node's
// net.connect(name), and re-resolve it itself. An address the program did
// not resolve, or one several resolved names share, is passed as it is, and
// the broker decides.

import type { OrivonNet } from '../../contracts/capability-api.js'
import type { ConnectOptions } from '../../contracts/net-options.js'
import { WasiTerminated } from '../wasi/termination.js'
import type { ErrorCode } from './io.js'

export type IpAddress =
  | { readonly tag: 'ipv4', readonly val: readonly [number, number, number, number] }
  | { readonly tag: 'ipv6', readonly val: readonly number[] }

export type IpSocketAddress =
  | { readonly tag: 'ipv4', readonly val: { readonly port: number, readonly address: readonly [number, number, number, number] } }
  | { readonly tag: 'ipv6', readonly val: { readonly port: number, readonly flowInfo: number, readonly address: readonly number[], readonly scopeId: number } }

export type IpAddressFamily = 'ipv4' | 'ipv6'

/**
 * What a program's socket asks of a net when it connects. `localPort` is the port the program bound the socket to before it connected, named only
 * when the net said at the bind that it may be a source port (`SocketNet.bindSource`). `orivon.net.connect` takes no such field and never reads
 * it, so an app's net hands every socket a port the system picks, as it always did. The contract's `ConnectOptions` does not carry it.
 */
export type SocketConnectOptions = ConnectOptions & { readonly localPort?: number }

/** A TCP socket's bind to a port, as a net that has a rule for source ports is asked about it. */
export interface SourceBind {
  readonly port: number
  readonly family: IpAddressFamily
  /** Whether the bind is to the unspecified address of its family: every interface. */
  readonly wildcard: boolean
}

/** The part of orivon.net the socket interfaces reach. */
export type SocketNet = Pick<OrivonNet, 'listen' | 'udpBind' | 'lookup'> & {
  readonly connect: (options: SocketConnectOptions) => ReturnType<OrivonNet['connect']>
  /**
   * Asked at `start-bind` of a TCP socket that names a port. It answers whether a connect from this socket may leave from that port, which the
   * socket then names as `localPort`; false leaves the bind as it always was (a listen decides it, a connect leaves from a port the system picks).
   * It throws to refuse the bind: the program gets an `access-denied` for a `denied` and can bind again, or connect without a port. Absent, as for
   * every app's net, no bind names a source port. Only the boolean `true` is a yes: any other answer (a Promise, nothing) is no rule.
   */
  readonly bindSource?: (local: SourceBind) => boolean
}

/**
 * The `SocketNet` over an `orivon.net`: its `connect`, `listen`, `udpBind` and `lookup`, each read off it by name, and nothing else. A
 * Worker's `orivon.net` answers every member name with a function that calls the page, so one handed over whole would seem to hold a rule
 * for source ports (`bindSource`) that `orivon.net` has no such member for; a net with no rule has to be a net with no such member.
 */
export function socketNetOf (net: Pick<OrivonNet, 'connect' | 'listen' | 'udpBind' | 'lookup'>): SocketNet {
  return {
    connect: async (options) => await net.connect(options),
    listen: async (options) => await net.listen(options),
    udpBind: async (options) => await net.udpBind(options),
    lookup: async (options) => await net.lookup(options)
  }
}

export function formatAddress (address: IpAddress): string {
  if (address.tag === 'ipv4') return address.val.join('.')
  return address.val.map((part) => part.toString(16)).join(':')
}

export function parseAddress (text: string): IpAddress | undefined {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text)
  if (v4 !== null) {
    const parts = v4.slice(1).map(Number)
    return parts.every((part) => part <= 255) ? { tag: 'ipv4', val: parts as [number, number, number, number] } : undefined
  }
  if (!text.includes(':')) return undefined
  const [head = '', tail, extra] = text.replace(/^\[|\]$/g, '').split('::')
  if (extra !== undefined) return undefined
  const groups = (part: string): number[] | undefined => {
    if (part === '') return []
    const out: number[] = []
    for (const group of part.split(':')) {
      const embedded = parseAddress(group)
      if (embedded?.tag === 'ipv4') { const [a, b, c, d] = embedded.val; out.push((a << 8) | b, (c << 8) | d); continue }
      if (!/^[0-9a-f]{1,4}$/i.test(group)) return undefined
      out.push(parseInt(group, 16))
    }
    return out
  }
  const left = groups(head)
  const right = tail === undefined ? [] : groups(tail)
  if (left === undefined || right === undefined) return undefined
  const missing = 8 - left.length - right.length
  if (tail === undefined ? missing !== 0 : missing < 1) return undefined
  return { tag: 'ipv6', val: [...left, ...new Array<number>(tail === undefined ? 0 : missing).fill(0), ...right] }
}

export function socketAddressOf (address: IpAddress, port: number): IpSocketAddress {
  return address.tag === 'ipv4'
    ? { tag: 'ipv4', val: { port, address: address.val } }
    : { tag: 'ipv6', val: { port, flowInfo: 0, address: address.val, scopeId: 0 } }
}

export function addressOf (socket: IpSocketAddress): IpAddress {
  return socket.tag === 'ipv4' ? { tag: 'ipv4', val: socket.val.address } : { tag: 'ipv6', val: socket.val.address }
}

/** An address reported by orivon.net, as WASI's and always of `family`: an unparseable one, or one of the other family, reads as that family's unspecified address. */
export function reportedAddress (text: string, port: number, family: IpAddressFamily): IpSocketAddress {
  const parsed = parseAddress(text)
  if (parsed?.tag === family) return socketAddressOf(parsed, port)
  return socketAddressOf(family === 'ipv4' ? { tag: 'ipv4', val: [0, 0, 0, 0] } : { tag: 'ipv6', val: [0, 0, 0, 0, 0, 0, 0, 0] }, port)
}

export function isUnspecified (address: IpAddress): boolean {
  return address.val.every((part) => part === 0)
}

export function isLoopback (address: IpAddress): boolean {
  return address.tag === 'ipv4' ? address.val[0] === 127 : address.val.slice(0, 7).every((part) => part === 0) && address.val[7] === 1
}

/** `::ffff:a.b.c.d`, which WASI 0.2 refuses in a bind or connect. */
export function isIpv4Mapped (address: IpAddress): boolean {
  return address.tag === 'ipv6' && address.val.slice(0, 5).every((part) => part === 0) && address.val[5] === 0xffff
}

/**
 * The address a bind to `asked` holds once orivon.net reports `gotText`: what
 * was asked, unless every interface was asked and only loopback was given (the
 * network scope was refused and the local one served), then loopback of the
 * same family.
 */
export function addressGot (asked: IpAddress, gotText: string): IpAddress {
  const got = parseAddress(gotText)
  if (!isUnspecified(asked) || got === undefined || !isLoopback(got)) return asked
  return asked.tag === 'ipv4' ? { tag: 'ipv4', val: [127, 0, 0, 1] } : { tag: 'ipv6', val: [0, 0, 0, 0, 0, 0, 0, 1] }
}

/** Which interface a bind to `address` reaches: orivon.net binds loopback or every interface, never one address. */
export function scopeOf (address: IpAddress): 'local' | 'network' {
  return isLoopback(address) ? 'local' : 'network'
}

/** Addresses remembered at once; past this, the least recently resolved is forgotten and reached by address. */
const REMEMBERED_ADDRESSES = 1024
/** An address two or more resolved names share: reached by address, so only that fact is kept. */
const SHARED = Symbol('shared')

/** The names a program resolved, by the address each resolved to, the most recent first to be kept. */
export class ResolvedNames {
  readonly #names = new Map<string, string | typeof SHARED>()

  remember (name: string, address: IpAddress): void {
    const text = formatAddress(address)
    const known = this.#names.get(text)
    this.#names.delete(text)
    this.#names.set(text, known === undefined || known === name ? name : SHARED)
    if (this.#names.size > REMEMBERED_ADDRESSES) this.#names.delete(this.#names.keys().next().value as string)
  }

  /** What orivon.net is asked to reach for `address`: the one name the program resolved it from, else the address. */
  hostFor (address: IpAddress): string {
    const text = formatAddress(address)
    const name = this.#names.get(text)
    return typeof name === 'string' ? name : text
  }
}

/**
 * What an orivon.net rejection becomes: a revoked grant stops the component,
 * as it stops a preview1 program, and anything else is a socket error code.
 */
export function socketFailure (error: unknown): string | WasiTerminated {
  if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'revoked') return new WasiTerminated('revoked')
  return socketErrorCode(error)
}

/** A socket stream's failure, named for network-error-code. */
export function networkCode (error: unknown): ErrorCode {
  return { kind: 'network', code: socketErrorCode(error) }
}

/** An orivon.net rejection as the socket error code the component sees. */
export function socketErrorCode (error: unknown): string {
  const { code, platformCode } = typeof error === 'object' && error !== null ? error as { code?: unknown, platformCode?: unknown } : {}
  switch (platformCode) {
    case 'ENOTFOUND': return 'name-unresolvable'
    case 'EAI_AGAIN': return 'temporary-resolver-failure'
    case 'ECONNREFUSED': return 'connection-refused'
    case 'ECONNRESET': return 'connection-reset'
    case 'ECONNABORTED': return 'connection-aborted'
    case 'EADDRINUSE': return 'address-in-use'
    case 'EADDRNOTAVAIL': return 'address-not-bindable'
    case 'EHOSTUNREACH': case 'ENETUNREACH': return 'remote-unreachable'
    case 'ETIMEDOUT': return 'timeout'
    case 'ENOTSUP': return 'not-supported'
  }
  switch (code) {
    case 'denied': return 'access-denied'
    case 'unreachable': return 'remote-unreachable'
    case 'timeout': return 'timeout'
    case 'reset': return 'connection-reset'
    case 'limit': return 'new-socket-limit'
    case 'invalid': return 'invalid-argument'
    case 'notFound': return 'name-unresolvable'
    case 'closed': return 'invalid-state'
    default: return 'unknown'
  }
}
