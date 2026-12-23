// What a network route has to offer the broker, and nothing about how it is
// carried. Any proxy that can open a TCP stream to host:port can be one; UDP
// and name resolution are optional, and a missing one is refused, never
// replaced by a direct call. README.md says what this directory may import.

import type { Socket } from 'node:net'
import type { LookupAddress, OrivonError } from '../../contracts/index.js'
import { errnoOf, fail } from '../errors.js'
import { isOrivonError } from '../io-errors.js'

/** One datagram carried by a route. `host` is whatever the app named, an address literal or a name, never resolved on this machine. */
export interface RoutedDatagram {
  readonly host: string
  readonly port: number
  readonly data: Uint8Array
}

/** A datagram channel through the route. Close it and the route's relay is released. */
export interface RoutedUdp {
  send: (datagram: RoutedDatagram) => Promise<void>
  /** Called with every datagram that arrives from the route, and from nothing else. */
  onDatagram: (listener: (datagram: RoutedDatagram) => void) => void
  /** Called once when the channel ends, whoever ended it. */
  onClose: (listener: () => void) => void
  close: () => Promise<void>
}

export interface RouteProvider {
  /**
   * How long opening one connection may take before the broker answers `timeout`, where that is not the direct
   * dial's 30 s: a route that has to bring its own network up first (a mixnet tunnel starting) needs longer.
   */
  readonly dialBudgetMs?: number
  /**
   * Opens a TCP stream to `host`:`port` and resolves once it is established.
   * `host` is passed as the app named it, a name or an address literal: a
   * provider that resolves names does so on its side. `signal` aborts a
   * connect still in flight. A `Socket`, not a bare duplex, because the
   * broker's stream wrappers and the TLS layer are written against one.
   */
  connect: (host: string, port: number, signal: AbortSignal) => Promise<Socket>
  /** Absent when the route cannot carry UDP. */
  udp?: (signal: AbortSignal) => Promise<RoutedUdp>
  /** Absent when the route cannot resolve names. */
  resolve?: (host: string, signal: AbortSignal) => Promise<readonly LookupAddress[]>
}

/** What the broker asks of a route, for one caller. */
export interface Route {
  readonly provider: RouteProvider
}

/**
 * The way the page or process that makes a call leaves, named by main from the session it runs in. The broker reads nothing in
 * it: it keeps it with what the call opens and hands it back to `RouteFor`.
 */
export type CallWay = string

/**
 * The route in force for a call of an origin key made by a page that leaves by `way`, or undefined for one that has none. With no
 * `way`, a call no page made: the origin's own route.
 */
export type RouteFor = (key: string, way?: CallWay) => Route | undefined

/** The part of `CreateBrokerOptions` that carries routes. */
export interface RouteBrokerOptions {
  /**
   * Read on every call, so a change applies to the next one. A routed app's `orivon.net` goes through
   * its route and nothing else: no local DNS, no direct dial, no T20 check, because the route is its
   * proxy. Omitted, no app is routed.
   */
  readonly routeFor?: RouteFor
  /**
   * Read at each connection or datagram to a port of this machine itself (never through a route): false refuses it. Only a host instance's net carries one, so that
   * an instance on one route never reaches a loopback listener that an instance on another route holds. Omitted, every port may be reached as before.
   */
  readonly loopbackGate?: (port: number) => boolean
}

/**
 * A failure inside a route as the app sees it: `unreachable`. An error the
 * broker already shaped, such as the one an aborted call carries, passes
 * through. The message is fixed so nothing about the proxy reaches the page.
 */
export function mapRouteError (error: unknown): OrivonError {
  if (isOrivonError(error)) return error
  return fail('unreachable', 'the route could not carry the connection', undefined, errnoOf(error))
}
