// A local node's network while the system sends connections through a proxy: the same `NodeNetDeps` node-net.ts is built on,
// with every connection opened the way main says the system sends it (way-source.ts), through the proxy it names or, where
// the system itself says so, straight to the address. No datagram leaves, and a name is looked up over DNS-over-HTTPS the
// same way. README.md says what this carries; node-net.ts still decides which addresses may be reached.

import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import type { Socket } from 'node:net'
import type { ConnectionOptions } from 'node:tls'
import { createNat64, translated } from '../../broker/adapters/nat64.js'
import { listenTcp, resolveLookup } from '../../broker/adapters/node-adapters.js'
import { fail } from '../../broker/errors.js'
import { abandoned, connectDirect, connectThroughProxy, UpstreamFailure } from '../../broker/route/proxy-upstream.js'
import type { ProxyEntry } from '../../broker/route/proxy-upstream.js'
import type { RouteProvider } from '../../broker/route/provider.js'
import { dnsOverHttpsBind } from './dns-datagrams.js'
import { certifiesName } from './name-certificate.js'
import { createNodeLookup } from './node-dns.js'
import type { NodeLookupOptions } from './node-dns.js'
import type { NodeNetDeps } from './node-net.js'
import { routedDial, routedFetch } from './node-route.js'
import { createNodeSignIn } from './node-sign-in.js'
import type { SignInSource } from './node-sign-in.js'
import type { DialLimits, Trace } from './node-route.js'
import type { AskWay } from './way-source.js'

/** Connections being opened at once, and how long one address and one dial may take: a proxy answers in one round trip, or waits for a dead peer. */
export const PROXY_DIALS: DialLimits = { pending: 64, addressMs: 20_000, totalMs: 40_000 }
const HANDSHAKE_MS = 10_000
const QUERY_TIMEOUT_MS = 10_000

/** How many times in a row a proxy must refuse a port before it is left alone, and for how long. */
export const REFUSALS_BEFORE_REST = 3
export const PORT_REST_MS = 5 * 60_000
/** The port of the web, which a proxy refuses for one address and not for another. */
const HTTPS_PORT = 443

export interface ProxiedOptions {
  /** The person's answers to a proxy that wants a sign-in; without it none is given. */
  readonly signIn?: SignInSource
  /** The proxy asks for a sign-in nobody gave, or, with true, for a kind the node cannot give. */
  readonly onSignIn?: (unsupported: boolean) => void
  readonly log?: (line: string) => void
  readonly now?: () => number
  /** The NAT64 prefix of a network with only IPv6, for a connection the system sends outside any proxy. */
  readonly prefixNow?: () => Promise<string | undefined>
  /** The certificates an HTTPS proxy is checked against, for a test. */
  readonly roots?: readonly string[]
}

export interface ProxyRoute extends RouteProvider {
  /** The system's proxy moved: every connection opened under the old answer ends, and what was learned of the old proxy goes. */
  readonly reset: () => void
}

/** A proxied stream to a host, opened the way the system sends each one. */
export function createProxyRoute (ask: AskWay, options: ProxiedOptions = {}): ProxyRoute {
  const now = options.now ?? Date.now
  const prefixNow = options.prefixNow ?? createNat64()
  const open = new Set<Socket>()
  const refusals = new Map<number, { times: number, restingUntil: number }>()
  // A proxy that keeps connections apart by their sign-in gives the node circuits no page of the person's shares.
  const own = { userId: randomBytes(16).toString('hex'), password: randomBytes(16).toString('hex') }
  const signIn = createNodeSignIn(options.signIn?.ask ?? (async () => ({ none: 'unanswered' })), (unsupported) => { options.onSignIn?.(unsupported) })
  options.signIn?.onRenew(signIn.renew)
  /** Ends every connection opened, or being opened, under the answers of now; replaced when the proxy moves. */
  let current = new AbortController()

  function refused (port: number): Error {
    return fail('unreachable', `the system's proxy does not carry connections to port ${String(port)}`, undefined, 'ECONNREFUSED')
  }

  function noteRefusal (port: number): void {
    if (port === HTTPS_PORT) return
    const times = (refusals.get(port)?.times ?? 0) + 1
    const resting = times >= REFUSALS_BEFORE_REST
    if (times === REFUSALS_BEFORE_REST) options.log?.(`the system's proxy refuses connections to port ${String(port)}, so it is not asked for that port for a while`)
    refusals.set(port, { times, restingUntil: resting ? now() + PORT_REST_MS : 0 })
  }

  async function through (proxies: readonly ProxyEntry[], isolate: boolean, host: string, port: number, signal: AbortSignal): Promise<Socket> {
    let last: UpstreamFailure | undefined
    let answered: ProxyEntry | undefined
    for (const proxy of proxies) {
      try {
        const socket = await connectThroughProxy(proxy, host, port, signal, { signIn, ...(isolate ? { credentials: own } : {}), ...(options.roots === undefined ? {} : { roots: options.roots }) })
        refusals.delete(port)
        return socket
      } catch (error) {
        if (!(error instanceof UpstreamFailure)) throw error
        last = error
        answered = proxy
        // Only a proxy that cannot be reached gives way to the next of the list; one that answered has answered.
        if (error.effect !== 'proxy') break
      }
    }
    // A SOCKS proxy has no way to be signed in to here; one asked over CONNECT has said so already.
    if (last?.word !== 'sign-in') {
      if (last?.effect === 'final') noteRefusal(port)
    } else if (answered?.scheme === 'socks5' || answered?.scheme === 'socks4') options.onSignIn?.(true)
    throw last?.effect === 'final' ? refused(port) : fail('unreachable', 'the system\'s proxy could not reach the address', undefined, 'EHOSTUNREACH')
  }

  return {
    connect: async (host, port, signal) => {
      const under = AbortSignal.any([signal, current.signal])
      const way = await ask(host, port)
      under.throwIfAborted()
      if (way.kind === 'refused') throw fail('unreachable', 'the system gave no way to the address')
      if (way.kind === 'proxies' && (refusals.get(port)?.restingUntil ?? 0) > now()) throw refused(port)
      const target = way.kind === 'direct' && isIP(host) !== 0 ? translated(host, await prefixNow()) : host
      under.throwIfAborted()
      const socket = way.kind === 'direct'
        ? await connectDirect(target, port, under)
        : await through(way.proxies, way.isolate === true, host, port, under)
      if (under.aborted) {
        socket.destroy()
        throw abandoned()
      }
      open.add(socket)
      socket.once('close', () => { open.delete(socket) })
      return socket
    },
    reset: () => {
      current.abort()
      current = new AbortController()
      refusals.clear()
      signIn.forget()
      for (const socket of [...open]) socket.destroy()
    }
  }
}

export interface ProxiedNetOptions extends ProxiedOptions {
  /** Adds trust for a test's DNS-over-HTTPS certificate. */
  readonly tls?: ConnectionOptions
  readonly trace?: Trace
  readonly report?: NodeLookupOptions['report']
}

/** Everything a node reaches while the system has a proxy. The API listener stays on loopback. */
export function createProxiedNetDeps (ask: AskWay, dohEndpoints: readonly string[], options: ProxiedNetOptions = {}): { readonly deps: NodeNetDeps, readonly reset: () => void } {
  const route = createProxyRoute(ask, options)
  const source = async (): Promise<RouteProvider> => route
  const fetch = routedFetch(source, options.tls, HANDSHAKE_MS)
  const shared = { endpoints: dohEndpoints, fetch, queryTimeoutMs: QUERY_TIMEOUT_MS, ...(options.log === undefined ? {} : { log: options.log }), ...(options.report === undefined ? {} : { report: options.report }) }
  const overProxy = createNodeLookup(shared)
  // For a name the system sends outside any proxy, which is then looked up as a node with no proxy looks it up.
  const goesDirect = async (host: string): Promise<boolean> => (await ask(host, HTTPS_PORT).catch(() => undefined))?.kind === 'direct'
  const own = async (hostname: string): ReturnType<typeof resolveLookup> => {
    // Asked again: DNS-over-HTTPS was tried first, and the proxy may have been turned on meanwhile.
    if (!await goesDirect(hostname)) throw fail('unreachable', 'names are looked up through the system\'s proxy')
    return await resolveLookup(hostname)
  }
  const outside = createNodeLookup({ ...shared, system: own, certifies: async (address, hostname) => await goesDirect(address) ? await certifiesName(address, hostname) : undefined })
  return {
    deps: {
      dial: routedDial(source, options.trace, PROXY_DIALS),
      listen: listenTcp,
      bind: dnsOverHttpsBind(dohEndpoints, fetch, QUERY_TIMEOUT_MS),
      lookup: async (hostname) => await goesDirect(hostname) ? await outside(hostname) : await overProxy(hostname)
    },
    reset: route.reset
  }
}
