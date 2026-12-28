// `orivon.net.listen`'s own broker vocabulary: the listener it injects. Split out of ./broker-contracts.ts by
// subsystem, as ./secure-dial-contracts.ts was, and re-exported from there. No runtime code.

import type { BindScope, IpFamily } from '../contracts/index.js'
import type { DestroyResource } from './handles/handle-contracts.js'
import type { PortRange, TakenPort } from './policy/bind.js'
import type { DialedSocket } from './broker-contracts.js'

/**
 * The connections a listener holds that the app has not claimed: they are no
 * handles yet, so the handle table does not count them. `boundBy` gives the
 * listener a second bound beside its own, asked at each arrival: what the
 * origin may hold over all its listeners (./capabilities/waiting-room.ts).
 */
export interface WaitingConnections {
  readonly count: () => number
  readonly boundBy: (hasRoom: () => boolean) => void
}

/**
 * A listening TCP server's own side of the `Listen` contract below: what
 * `orivon.net.listen` needs beyond the handle bookkeeping `createBroker`
 * supplies once the server is registered.
 *
 * `accept()` IS THE PULL. handle-contracts.md's "TcpServer" section specifies
 * `connections` as a stream created with `highWaterMark: 0` so the broker
 * never pre-accepts a connection the app has not asked for by reading --
 * `../index.ts`'s `listen` calls this exactly once per `ReadableStream`
 * `pull()`, which is exactly once per app `read()`.
 *
 * RESOLVES null ONLY FOR A GRACEFUL END ('closed'/'sessionEnded' --
 * ../handles/handle-contracts.ts's CloseReason), matching `connections`'
 * own `controller.close()`. It REJECTS for an abrupt one ('revoked'/
 * 'aborted'/'failed'): a pending `accept()` is exactly the "promise the app
 * is awaiting on this handle" the "Revocation" section requires to reject,
 * and the generic handle-table cascade (`HandleTable.revoke`) has no
 * reference to this bespoke `ReadableStream`'s own pull promise -- only to
 * `ListenedServer.destroy` below, which is what settles it either way.
 */
export interface ListenedServer {
  readonly localAddress: string
  /** Resolved BEFORE this object exists -- handle-contracts.md SSTcpServer, same rule as UdpSocket's localPort. */
  readonly localPort: number
  accept(): Promise<DialedSocket | null>
  readonly destroy: DestroyResource
  /** Absent only on a listener that queues nothing of its own, as a test's stand-in. */
  readonly waiting?: WaitingConnections
}

/**
 * Opens a TCP listening socket inside `ranges` -- every range already
 * returned by `checkBind` (policy/bind.ts, shared with `Bind` above: its own
 * header has always anticipated this second caller). An implementation MUST
 * NOT listen outside them, and MUST fail with 'limit' rather than widening
 * when every port in them is taken. `scope` is the interface, as for `Bind`
 * above: `'local'` is loopback only, `'network'` every interface; `family`
 * as for `Bind` too, and `ownsIpv4`; `address`, when given, is the one opened.
 *
 * `signal` fires the instant the grant authorising this listen is revoked
 * while the bind is still in flight, exactly as `Dial`'s and `Bind`'s do.
 *
 * `taken` names the ports this listen treats as taken, as `Bind`'s does.
 */
export type Listen = (ranges: readonly PortRange[], signal: AbortSignal, scope: BindScope, taken?: TakenPort, family?: IpFamily, ownsIpv4?: (port: number) => BindScope | undefined, address?: string) => Promise<ListenedServer>
