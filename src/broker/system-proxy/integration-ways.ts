// How the connections of an integration leave this computer when no tunnel carries them: each the way the system sends it (./way.ts). One rule for every integration, read from the kind of its
// principal and from nothing else about it; an app keeps T20's refusal, whose socket calls say nothing a proxy could carry for the person's sake alone. The capability files decide what a grant
// allows and hand over addresses that were checked; this file decides which way they go, and ends what was opened when that way moves. README.md has the rules in one place. No Electron.

import type { Socket } from 'node:net'
import type { LookupAddress } from '../../contracts/index.js'
import { refuseUnopenableCredentials } from '../adapters/tls-adapter.js'
import { noPortOfItsOwn } from '../capabilities/chosen-endpoint.js'
import type { BoundUdpSocket, DialedSecureSocket, DialedSocket, DialSecure, SecureDialOptions, SecureDialTarget } from '../broker-contracts.js'
import { fail } from '../errors.js'
import { isPublicUnicast } from '../policy/address.js'
import type { PortRange } from '../policy/bind.js'
import type { Resolver } from '../policy/connect.js'
import { parsePrincipal } from '../policy/principal.js'
import { withDeadline } from '../route/deadline.js'
import { mapRouteError } from '../route/provider.js'
import type { RouteProvider } from '../route/provider.js'
import { connectDirect } from '../route/proxy-upstream.js'
import { dialSecureThroughRoute } from '../route/routed-secure.js'
import { wrapRouted } from '../route/routed-socket.js'
import { dnsOnlySocket } from './dns-datagrams.js'
import { createProxyRoute } from './proxy-route.js'
import type { ProxiedWay, ProxyRoute } from './proxy-route.js'
import { createSharedSignIn } from './proxy-sign-in.js'
import type { SharedSignIn } from './proxy-sign-in.js'
import type { NamesOverHttps, SystemProxy, SystemWay, WayWord } from './way.js'

/** How long one address may take through a proxy, and all the addresses of one connection together. */
export const ADDRESS_MS = 20_000
export const TOTAL_MS = 40_000
/** The addresses of one name that are tried through a proxy. */
export const MAX_ADDRESSES = 4

/** The dials of a connection that needs no proxy: today's own, over addresses that were checked. */
type Direct<T> = (addresses: readonly string[], signal: AbortSignal) => Promise<T>

/** One connection, or one lookup, an integration asked for: the way is asked about once, when it is first needed. */
export interface Leg {
  /** `Resolver` for `host`, the way the system sends it: this computer's own resolver only for a name the system sends outside any proxy. */
  readonly resolve: Resolver
  readonly lookup: (host: string) => Promise<readonly LookupAddress[]>
  /** Opens a stream to one of `addresses`, which passed the grant: `direct` when the system sends them all outside any proxy. `fromPort`: the holder named a port of this computer to dial from, which no proxy keeps. */
  readonly dial: (addresses: readonly string[], signal: AbortSignal, direct: Direct<DialedSocket>, fromPort?: boolean) => Promise<DialedSocket>
  /** The same for a TLS stream; the handshake and its checks are the broker's own, inside whatever carries the bytes. */
  readonly dialSecure: (target: SecureDialTarget, options: SecureDialOptions, signal: AbortSignal, direct: DialSecure) => Promise<DialedSecureSocket>
  /**
   * A TLS stream to `target` by its name, which the proxy looks up; undefined when the system sends the name outside any proxy, so that it is dialled as any other. For a name the grant writes out
   * itself and whose certificate the handshake is checked against (`../capabilities/net-connect-secure.ts` decides): no address is known, so none is checked.
   */
  readonly dialSecureByName: (target: { readonly host: string, readonly port: number }, options: SecureDialOptions, signal: AbortSignal) => Promise<DialedSecureSocket | undefined>
  /** Whether the system sends the host this leg is for outside any proxy: what a test's stand-in server may answer for. */
  readonly goesDirect: () => Promise<boolean>
  /** Ends `handle` when the system's proxy moves, at once if it moved since this leg began. */
  readonly keep: (handle: Ending) => void
}

/** What is ended when the proxy moves. */
export interface Ending {
  /** Settles when it ended by itself, however it did. */
  readonly closed: Promise<unknown>
  readonly end: () => void
}

export interface IntegrationWays {
  /** The leg of a connection of `key`; undefined for a caller this rule is not for. */
  readonly leg: (key: string, host: string, port: number) => Leg | undefined
  /** Whether `key` is a caller this rule is for. */
  readonly carries: (key: string) => boolean
  /** Whether the system may send a connection through a proxy now. */
  readonly behindProxy: () => Promise<boolean>
  /** The datagram socket of `key` while it may: DNS questions alone (./dns-datagrams.ts). It says it holds a port of `ranges`. */
  readonly datagrams: (key: string, ranges: readonly PortRange[]) => BoundUdpSocket
  /** `Leg.keep`, for what was opened with no destination (a datagram socket, a listener): `since` is what `now` said before it was. */
  readonly keep: (handle: Ending, since: AbortSignal) => void
  /** The answers in force: aborts when the proxy moves. */
  readonly now: () => AbortSignal
}

export interface IntegrationWaysDeps {
  readonly system: SystemProxy
  readonly resolve: Resolver
  readonly resolveLookup: (host: string, asker?: string) => Promise<readonly LookupAddress[]>
}

/** The words of a name that does not resolve, for every name that is not looked up: which names Orivon serves is not said. */
const unresolved = (host: string): Error => fail('unreachable', `could not resolve ${host}`)
const NO_WAY = 'the system gave no way to the address'

/** The IPv4 addresses first, as a proxy is likelier to reach them; the order otherwise kept. */
const v4First = (addresses: readonly string[]): string[] => [...addresses.filter((address) => !address.includes(':')), ...addresses.filter((address) => address.includes(':'))]

/** What one integration has at the proxy: its own circuits, its own refused ports and the last word said of it. */
interface OwnRoute {
  readonly route: ProxyRoute
  readonly names: NamesOverHttps
  readonly trying: () => void
  readonly forget: () => void
}

export function createIntegrationWays ({ system, resolve, resolveLookup }: IntegrationWaysDeps): IntegrationWays {
  let current = new AbortController()
  const open = new Set<Ending>()
  const routes = new Map<string, OwnRoute>()
  const signIn: SharedSignIn | undefined = system.signIn === undefined ? undefined : createSharedSignIn(system.signIn)

  system.onSignInsChanged?.(() => {
    signIn?.renew()
    // What was refused for want of a sign-in is worth asking for again.
    for (const own of routes.values()) own.forget()
  })
  system.onMoved(() => {
    const before = current
    current = new AbortController()
    signIn?.forget()
    // The next connection of each has circuits, refusals, looked-up names and connections to look them up over of its own again: nothing is carried from one proxy to the next.
    for (const own of routes.values()) own.forget()
    routes.clear()
    before.abort()
    const ended = [...open]
    open.clear()
    for (const handle of ended) {
      // One that ended by itself a moment ago has nothing left to end, and keeps no other from ending.
      try { handle.end() } catch { /* already gone */ }
    }
  })

  const carries = (key: string): boolean => parsePrincipal(key)?.kind === 'integration'

  /** Whether every way leads outside any proxy. */
  const allDirect = (ways: readonly SystemWay[]): boolean => ways.every(({ kind }) => kind === 'direct')

  function routeOf (key: string): OwnRoute {
    const known = routes.get(key)
    if (known !== undefined) return known
    let word: WayWord | undefined
    const say = (next: WayWord | undefined): void => {
      if (next === word) return
      word = next
      system.told?.(key, next)
    }
    const route = createProxyRoute({
      told: say,
      ...(signIn === undefined ? {} : { signIn: signIn.telling((unsupported) => { say(unsupported ? 'sign-in-kind' : 'sign-in') }) }),
      ...(system.log === undefined ? {} : { log: system.log })
    })
    // A sign-in that nobody gave stays said until a connection is carried; anything else is on its way through the proxy.
    const trying = (): void => { if (word === undefined) say('through') }
    const own: OwnRoute = {
      route,
      trying,
      names: system.namesOver(providerFor(key, route, trying)),
      forget: () => { route.forget(); say(undefined) }
    }
    routes.set(key, own)
    return own
  }

  /** The way to the DNS-over-HTTPS servers, which the proxy is given by name, as a browser gives it every host. */
  function providerFor (key: string, route: ProxyRoute, trying: () => void): RouteProvider {
    return {
      connect: async (host, port, signal): Promise<Socket> => {
        const since = current.signal
        const under = AbortSignal.any([signal, since])
        const way = await system.wayTo(host, port, key)
        under.throwIfAborted()
        if (way.kind === 'refused') throw fail('unreachable', NO_WAY)
        let socket: Socket
        if (way.kind === 'proxies') {
          trying()
          socket = await route.connect(way, host, port, under)
        } else {
          const [address] = await resolve(host, key)
          if (address === undefined) throw unresolved(host)
          socket = await connectDirect(address, port, under)
        }
        keep({ closed: new Promise((resolve) => { socket.once('close', resolve) }), end: () => { socket.destroy() } }, since)
        return socket
      }
    }
  }

  function leg (key: string, host: string, port: number): Leg | undefined {
    if (!carries(key)) return undefined
    const began = current.signal
    /** The answer for the name that was asked for; none for an address, which is its own name. */
    let named: Promise<SystemWay> | undefined
    const wayOfName = async (name: string): Promise<SystemWay> => {
      named ??= system.wayTo(name, port, key)
      const way = await named
      if (way.kind === 'refused' || began.aborted) throw unresolved(name)
      return way
    }

    /** `open` under the answers of now, its failure in the words of a connection that could not be made. */
    async function under<T> (signal: AbortSignal, open: (signal: AbortSignal) => Promise<T>, discard: (opened: T) => Promise<void>): Promise<T> {
      const both = AbortSignal.any([signal, began])
      try {
        both.throwIfAborted()
        const opened = await open(both)
        // Nothing of the old answers is handed over, however late their end is heard.
        if (!began.aborted || signal.aborted) return opened
        await discard(opened)
        throw fail('unreachable', NO_WAY)
      } catch (error) {
        if (signal.aborted) throw fail('revoked', 'the connection was abandoned')
        throw began.aborted ? fail('unreachable', NO_WAY) : error
      }
    }

    /** The way of each of `addresses`: what the system said of the name they answer for when it named proxies for it, else what it says of each. */
    async function waysOf (addresses: readonly string[]): Promise<readonly SystemWay[]> {
      const way = await named
      return way !== undefined && way.kind !== 'direct' ? addresses.map(() => way) : await Promise.all(addresses.map(async (address) => await system.wayTo(address, port)))
    }

    /**
     * A stream to the first of `addresses` that can be reached, each the way the system sends it. An address that is not a public one is reached outside a proxy or not at all: what a proxy would
     * reach there is on its own network, not the person's.
     */
    async function carry<T> (addresses: readonly string[], signal: AbortSignal, straight: Direct<T>, proxied: (way: ProxiedWay, address: string, attempt: AbortSignal) => Promise<T>, fromPort: boolean): Promise<T> {
      const tried = v4First(addresses)
      const ways = await waysOf(tried)
      signal.throwIfAborted()
      if (allDirect(ways)) return await straight(addresses, signal)
      let last: unknown = fail('unreachable', NO_WAY)
      const overall = AbortSignal.any([signal, AbortSignal.timeout(TOTAL_MS)])
      for (const [at, address] of tried.slice(0, MAX_ADDRESSES).entries()) {
        const way = ways[at]
        if (way === undefined || way.kind === 'refused' || (way.kind === 'proxies' && !isPublicUnicast(address))) continue
        if (way.kind === 'proxies' && fromPort) throw noPortOfItsOwn()
        try {
          return way.kind === 'direct' ? await straight([address], overall) : await proxied(way, address, overall)
        } catch (error) {
          if (signal.aborted) throw error
          last = overall.aborted ? fail('timeout', `connecting through the system's proxy exceeded ${String(TOTAL_MS)}ms`) : error
          if (overall.aborted) break
        }
      }
      throw last
    }

    const socketVia = async (way: ProxiedWay, host: string, attempt: AbortSignal): Promise<Socket> => {
      const { route, trying } = routeOf(key)
      trying()
      return await route.connect(way, host, port, attempt)
    }

    return {
      resolve: async (name) => {
        if ((await wayOfName(name)).kind === 'direct') return await resolve(name, key)
        return (await overHttps(key, name)).map(({ address }) => address)
      },
      lookup: async (name) => (await wayOfName(name)).kind === 'direct' ? await resolveLookup(name, key) : await overHttps(key, name),
      dial: async (addresses, signal, direct, fromPort = false) => await under(signal, async (both) => await carry(addresses, both, direct, async (way, address, attempt) => {
        const socket = await withDeadline(attempt, async (one) => await socketVia(way, address, one), ADDRESS_MS).catch((error: unknown) => { throw mapRouteError(error) })
        return wrapRouted(socket, address, port)
      }, fromPort), async (dialed) => { await dialed.destroy('aborted') }),
      dialSecure: async (target, options, signal, direct) => await under(signal, async (both) => {
        const addresses = target.addresses ?? [target.host]
        return await carry(addresses, both, async (some, attempt) => await direct({ ...target, addresses: some }, options, attempt), async (way, address, attempt) => {
          await refuseUnopenableCredentials(options)
          const dialed = await dialSecureThroughRoute({ provider: { connect: async (_host, _port, one) => await socketVia(way, address, one) } }, target, options, attempt, ADDRESS_MS)
          // The address that was checked, which a grant that narrows is judged by, not the name the handshake was for.
          return { ...dialed, remoteAddress: address }
        }, target.localPort !== undefined)
      }, async (dialed) => { await dialed.destroy('aborted') }),
      dialSecureByName: async (target, options, signal) => await under(signal, async (both) => {
        const way = await wayOfName(target.host)
        if (way.kind !== 'proxies') return undefined
        return await dialSecureThroughRoute({ provider: { connect: async (name, _port, one) => await socketVia(way, name, one) } }, target, options, both, ADDRESS_MS)
      }, async (dialed) => { await dialed?.destroy('aborted') }),
      goesDirect: async () => (await wayOfName(host)).kind === 'direct',
      keep: (handle) => { keep(handle, began) }
    }
  }

  async function overHttps (key: string, name: string): Promise<readonly LookupAddress[]> {
    const { names } = routeOf(key)
    const found = await names.lookup(name).catch(() => [])
    if (found.length === 0) throw unresolved(name)
    return found
  }

  function keep (handle: Ending, since: AbortSignal): void {
    if (since.aborted) { handle.end(); return }
    open.add(handle)
    const forget = (): void => { open.delete(handle) }
    handle.closed.then(forget, forget)
  }

  return {
    leg,
    carries,
    behindProxy: async () => await system.applies().catch(() => true),
    datagrams: (key, ranges) => dnsOnlySocket(async (question, ended) => await routeOf(key).names.ask(question, AbortSignal.any([ended, current.signal])), ranges),
    keep,
    now: () => current.signal
  }
}
