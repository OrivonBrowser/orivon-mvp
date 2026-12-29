// `orivon.net.udpBind`'s own broker vocabulary: the bound socket it injects and the bind that makes one. Split out of ./broker-contracts.ts by
// subsystem, as ./listen-contracts.ts was, and re-exported from there. No runtime code.

import type { BindScope, Datagram, IpFamily, OrivonErrorCode } from '../contracts/index.js'
import type { DestroyResource } from './handles/handle-contracts.js'
import type { BoundMulticast } from './multicast-contracts.js'
import type { PortRange, TakenPort } from './policy/bind.js'

/**
 * One outbound datagram's fate.
 *
 * NEVER A REJECTION, and that is the point of it being a value. A caller's
 * only way to report a rejected send is to error the app's
 * `WritableStream<Datagram>`, which errors it PERMANENTLY -- and a denied
 * destination is ordinary traffic for a P2P app, so the first DHT peer outside
 * the granted patterns would tear down a working session
 * (docs/open-questions.md A87). The send is absorbed, the datagram is
 * discarded, and the caller counts it.
 */
export type SendOutcome =
  | { readonly sent: true }
  | { readonly sent: false, readonly code: OrivonErrorCode, readonly platformCode?: string }

/**
 * What `orivon.net.udpBind` needs from a bound UDP socket, minus the handle
 * bookkeeping (`id`/`closed`/`close()`) `createBroker` supplies.
 *
 * NOT `Omit<UdpSocket, keyof Handle>`, unlike DialedSocket (./broker-contracts.ts), and the
 * difference is deliberate rather than an oversight: the contract's
 * `writable: WritableStream<Datagram>` CANNOT express the specified behaviour
 * on this side of the boundary, because a WritableStream sink reports a single
 * failed write only by rejecting, and that errors the stream. `send` returning
 * a SendOutcome is what lets a refusal be counted instead. The app still gets
 * a real `WritableStream<Datagram>`; it is built in the main world over the
 * port (src/preload/), the same way its TCP counterpart is.
 */
export interface BoundUdpSocket {
  readonly readable: ReadableStream<Datagram>
  readonly send: (datagram: Datagram) => Promise<SendOutcome>
  readonly localAddress: string
  /** Resolved BEFORE this object exists -- handle-contracts.md SSUdpSocket. */
  readonly localPort: number
  /** Live, not a snapshot: implementations expose it as a getter. */
  readonly droppedInbound: number
  readonly destroy: DestroyResource
  /** Absent on a socket that cannot take part in multicast, as one of Orivon's own tunnels cannot. */
  readonly multicast?: BoundMulticast
}

/**
 * Binds a UDP socket to a free port inside `ranges` -- every range already
 * returned by `checkBind` (policy/bind.ts), which is what makes "an ephemeral
 * port still lands inside what the user approved" structural rather than
 * remembered. An implementation MUST NOT bind outside them, and MUST fail with
 * 'limit' rather than widening when every port in them is taken.
 *
 * `scope` is the interface: `'local'` binds loopback only, `'network'` every
 * interface (ADR-0034). `family` is `IpFamily`, `'ipv4'` when omitted.
 * `localAddress` reports what was actually bound. `address`, when given, is
 * the one opened. `reuseAddress` shares the port with sockets that allow it,
 * and only the broker's own check decides which port may be shared.
 *
 * `signal` fires the instant the grant authorising this bind is revoked while
 * the bind is still in flight, exactly as `Dial`'s does.
 *
 * `taken` names the ports this bind treats as taken: each is skipped as a port that fails to bind is, and a bind of one such port fails as a taken port does.
 *
 * `ownsIpv4` answers the scope at which the binding origin itself holds a port on IPv4: a bind of an IPv6 address takes a port anyone else holds on 127.0.0.1 as taken.
 */
export type Bind = (ranges: readonly PortRange[], signal: AbortSignal, scope: BindScope, taken?: TakenPort, family?: IpFamily, ownsIpv4?: (port: number) => BindScope | undefined, address?: string, reuseAddress?: boolean) => Promise<BoundUdpSocket>
