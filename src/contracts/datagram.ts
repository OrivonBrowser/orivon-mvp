// What a `UdpSocket` (./handles.js) reads and writes, and how it takes part in
// multicast. handles.ts re-exports these types, so no import site names this file.

import type { OrivonErrorCode } from './errors.js'
import type { LanPort } from './lan.js'
import type { BindScopes, Pattern } from './manifest.js'

/** One UDP packet. The broker never splits or coalesces a datagram. */
export interface Datagram {
  data: Uint8Array
  address: string
  port: number
  family: 'IPv4' | 'IPv6'
  /**
   * How far a datagram the app SENDS may travel: the IPv4 time to live or
   * IPv6 hop limit of this one packet, an integer from 1 to 255. Omitted, the
   * system's usual one, and 1 for a multicast group, as every system does.
   * Never set on a received datagram. A value outside the range, any value
   * for a destination reached through the person's proxy or tunnel, more than
   * `LIMITS.maxRoutedMulticastHops` for a group a router may forward (any but
   * 224.0.0.0/24, ff01:: and ff02::), and on Windows any value for an IPv6
   * address (`'invalid'` with `platformCode` 'ENOTSUP': it cannot be set
   * there), is a refusal, not a send. A socket without
   * `UdpSocket.datagramTtl` ignores it.
   */
  ttl?: number
}

/**
 * One outbound datagram the broker did not send, delivered on
 * `UdpSocket.refusals` (open-questions.md A87).
 *
 * `address` and `port` are exactly what the app passed to the write that
 * produced this refusal -- never a resolved form, and never anything about
 * WHICH granted pattern excluded it. Handing back more would let an app map
 * the shape of its own grant by probing addresses and reading the reason,
 * which is the same hazard `errors.ts` already avoids by keeping every
 * 'denied' uniform. `code` is that same closed enum, so 'denied' here never
 * carries a `platformCode` either.
 */
export interface SendRefusal {
  readonly address: string
  readonly port: number
  readonly code: OrivonErrorCode
}

/** `UdpMulticast.joinGroup` and `leaveGroup`'s options. */
export interface GroupOptions {
  /**
   * One of the addresses `net.localAddresses()` answers: the group is joined on
   * the network card that holds it, and on no other (Node's
   * `multicastInterface`). An address of either family names the card. Omitted,
   * on every card that has such an address. Any other value is `'invalid'`.
   */
  address?: string
  /**
   * Source-specific membership (Node's `addSourceSpecificMembership`): only
   * datagrams from this unicast address are delivered. Of the group's family.
   */
  source?: string
}

/**
 * Multicast on a `UdpSocket`, for finding devices on the local network. Needs
 * the `udp.discovery` grant (`UdpCapability.discovery`, ./manifest.js) and a
 * socket bound with `scope: 'network'`; without either, every call but
 * `leaveGroup` rejects `'denied'`, and so does every call while the app's
 * traffic goes through the person's proxy or tunnel, or the system has a
 * proxy configured.
 *
 * WITH THE SAME GRANT, a datagram written to a multicast group, to
 * 255.255.255.255 or to the directed broadcast address of one of this
 * computer's networks is sent whatever `udp.send` says. Those sends are paced:
 * past `LIMITS.discoveryDatagramBurst` at once or
 * `LIMITS.discoveryDatagramsPerSecond` sustained, per app, one is refused
 * `'limit'` on `UdpSocket.refusals`; one over
 * `LIMITS.maxDiscoveryDatagramBytes` is refused `'invalid'`. A multicast
 * datagram leaves on the card the system's routing picks for the group,
 * unless `setMulticastInterface` named one.
 *
 * WHICH GROUPS: IPv4 224.0.0.0/24, 224.0.1.0/24, 232.0.0.0/8 and 239.0.0.0/8,
 * and IPv6 groups of interface, link, realm, admin or site scope. Any other
 * reaches past the local network and is `'denied'`. A group is written without
 * a `%zone`: the card is chosen by `address`, and an app is told no card name.
 *
 * macOS ASKS THE PERSON TOO, once, whether Orivon as a whole may reach the
 * local network. Until they allow it a join resolves and nothing arrives, and
 * a send to a group or to 255.255.255.255 is refused `'unreachable'` on
 * `UdpSocket.refusals`.
 *
 * These members are `undefined` in a browser that does not offer them.
 */
export interface UdpMulticast {
  /**
   * Delivers datagrams sent to `group` on this socket's port to `readable`.
   * Joining what is already joined resolves. A socket holds at most
   * `LIMITS.maxGroupsPerSocket` groups (`'limit'`). Rejects `'unreachable'`
   * when no card could join. Cards that appear later are not joined.
   */
  joinGroup?: (group: string, options?: GroupOptions) => Promise<void>
  /** Undoes `joinGroup` with the same arguments; without `address`, on every card. Leaving what is not joined resolves. */
  leaveGroup?: (group: string, options?: GroupOptions) => Promise<void>
  /**
   * The card multicast datagrams leave on from now (Node's
   * `setMulticastInterface`, `IP_MULTICAST_IF`): the one holding `address`,
   * one of `net.localAddresses()`'s, of either family; any other is
   * `'invalid'`. It applies to every family the socket is bound for.
   *
   * WITHOUT IT, on a computer with several cards, each multicast datagram
   * leaves on ONE of them, the system's choice for the group, usually the
   * default route's, which may be a VPN's. A program that wants every network
   * calls this before each send, or binds one socket per card. A broadcast to
   * 255.255.255.255 also leaves on one card the system picks; a directed
   * broadcast address names its own.
   */
  setMulticastInterface?: (address: string) => Promise<void>
  /**
   * Whether this computer's own sockets hear the multicast datagrams this one
   * sends. On until set, as in every system. Windows applies the setting of
   * the RECEIVING socket, Linux and macOS that of the sending one.
   */
  setMulticastLoopback?: (on: boolean) => Promise<void>
}

/** A manifest's `net.udp` (./manifest.js's `NetCapability`). */
export interface UdpCapability {
  /**
   * Port ranges to receive datagrams on, split by who may reach them
   * (ADR-0034). Same rules as `TcpCapability.listen`.
   */
  readonly bind?: BindScopes
  /** host:port patterns, same rules as tcp.connect: `"*:*"` is every PUBLIC address, never the person's own network. */
  readonly send?: readonly Pattern[]
  /** Ports to send to on the devices of the person's own network: a grant of its own, `udp.send.lan` (`LanPort`). */
  readonly sendLan?: readonly LanPort[]
  /**
   * Finding devices on the local network: joining multicast groups, sending to
   * them and to broadcast addresses, and `udpBind`'s `reuseAddress` (see
   * `UdpMulticast` below). On top of `bind.network`, which is what
   * opens the socket. Presence-only: `true` is the only value the loader
   * accepts.
   */
  readonly discovery?: true
}
