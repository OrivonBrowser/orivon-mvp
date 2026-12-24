// Types for net.connect/net.close's transport dependencies. Split out of
// ../ipc.ts under code-guidelines.md Rule 2 (by concern -- this is one
// question, "what does the byte pump's transport layer need?" -- not by
// line count), the same way ../ipc-validation.ts already split off untrusted-
// input checks. No logic here, only shapes; ../ipc.ts still owns dispatch(),
// registerBrokerIpc and the real MessageChannelMain/WebFrameMain wiring.

import type { SenderFrameLike } from '../../policy/origin.js'
import type { PortRegistry } from './port-registry.js'
import type { PendingDials } from '../pending-dials.js'
import type { RegisteredBareWorker } from './bare-worker.js'
import type { PendingUses } from '../pending-uses.js'
import type { PortDeliveryOptions } from './deliver-port.js'
import type { BrokerToRendererMessage, SecureHandshake, UdpMulticast } from '../../../contracts/index.js'
import type { DatagramsMessage } from '../../../shared/datagram-batch.js'

/**
 * What `orivon.net.connect` resolves to over CONTROL_CHANNEL. Deliberately
 * NOT a `TcpSocket`: `readable`, `writable`, `close` and `closed` do not
 * survive structured clone, and the actual bytes travel over the port
 * PORT_CHANNEL delivers separately, tagged with this same `id`.
 */
export interface SocketDescriptor {
  readonly id: string
  readonly remoteAddress: string
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
  /** `net.connectSecure` only: what the handshake established, already plain data (the peer certificate's bytes clone as a Uint8Array). */
  readonly tls?: SecureHandshake
}

/**
 * What `orivon.net.udpBind` resolves to over CONTROL_CHANNEL. Deliberately not
 * a `UdpSocket`, for the same reason SocketDescriptor is not a `TcpSocket`.
 *
 * `droppedInbound`/`droppedOutbound` are absent on purpose: they are LIVE
 * counters, and a number cloned once at acquisition would be zero forever.
 * They reach the page over the port instead, on every DatagramMessage and
 * SendFailedMessage.
 */
export interface UdpSocketDescriptor {
  readonly id: string
  readonly localAddress: string
  readonly localPort: number
}

/**
 * What `orivon.net.listen` resolves to over CONTROL_CHANNEL. Deliberately not
 * a `TcpServer`, for the same reason SocketDescriptor is not a `TcpSocket`:
 * `connections` does not survive structured clone. Accepted connections
 * arrive over the server's own port instead, as `AcceptedMessage`
 * (`contracts/ipc.ts`, A114/d-0028) -- see `./server.ts`.
 */
export interface TcpServerDescriptor {
  readonly id: string
  readonly localAddress: string
  readonly localPort: number
}

/**
 * The shape of a real `MessagePortMain` this module needs, structurally --
 * a fake stands in for it in tests the same way `SenderFrameLike` lets a
 * literal stand in for `WebFrameMain`.
 *
 * `transfer` is used for exactly one `BrokerToRendererMessage` member,
 * `AcceptedMessage.port` (contracts/ipc.ts's own header rule 1: never on the
 * renderer -> main path, only here). Every other message this module posts
 * carries no transferable and omits it.
 */
/**
 * What goes over a port: a message, with any port it hands over in `transfer`
 * alone (AcceptedMessage's `port` is set back on it by the preload).
 */
export type PortMessageOnTheWire = DatagramsMessage | (BrokerToRendererMessage extends infer M ? M extends { port: unknown } ? Omit<M, 'port'> : M : never)

export interface PortLike {
  postMessage: (message: PortMessageOnTheWire, transfer?: readonly unknown[]) => void
  onMessage: (listener: (message: unknown) => void) => void
  /**
   * Fires when the OTHER side of the port closes -- a real
   * `MessagePortMain`'s own `'close'` event, which a renderer navigating
   * away or explicitly closing its side triggers without ever calling
   * `net.close`. The only other release trigger is `socket.closed`
   * settling, which never happens on its own for an idle, healthy,
   * established socket -- so without this, an abandoned renderer's socket,
   * registry slot and pumps live for the process's lifetime (T11b).
   */
  onClose: (listener: () => void) => void
  close: () => void
}

/** `port1` (kept in ../ipc.ts, wired to the pump) and `port2` (handed to the calling frame's PORT_CHANNEL delivery). */
export interface PortPair {
  readonly port1: PortLike
  readonly port2: unknown
}

/**
 * What `net.close`, `net.setNoDelay` and `net.setKeepAlive` (`../ipc.ts`) need
 * beyond the raw socket: enough to release it and to answer the other two
 * operations declared on `TcpSocket` (`handles.ts`) -- all three dispatch
 * through this same per-origin lookup, the same ownership check `close`
 * relies on (T11c: a handle id from one origin means nothing presented by
 * another). Registered by ./socket.ts and ./datagram.ts.
 */
export type RegisteredSocket =
  | {
    readonly kind: 'tcp'
    readonly close: () => Promise<void>
    readonly setNoDelay: (on: boolean) => Promise<void>
    readonly setKeepAlive: (on: boolean, initialDelayMs?: number) => Promise<void>
  }
  /**
   * A UDP socket answers `net.close` and nothing else -- `setNoDelay` and
   * `setKeepAlive` are Nagle and TCP keepalive, which have no meaning for a
   * connectionless socket.
   *
   * A DISCRIMINATED UNION rather than optional methods, for the reason
   * `Authorisation` in ../../handles/handle-contracts.ts gives for the same
   * choice: with optional methods, `entry.setNoDelay?.(on)` on a UDP handle
   * silently does nothing, and a real bug in an app looks exactly like
   * success. Here the caller has to say which kind it is holding.
   */
  | { readonly kind: 'udp', readonly close: () => Promise<void>, readonly multicast: UdpMulticast }
  /**
   * A `TcpServer` answers `net.close` and nothing else either -- it has no
   * Nagle or keepalive setting of its own (only the sockets it *produces*
   * do, each registered separately under its own `kind: 'tcp'` entry by
   * `./server.ts`'s reuse of `./socket.ts`).
   */
  | { readonly kind: 'server', readonly close: () => Promise<void> }

/**
 * Everything net.connect/net.close need beyond `broker` itself: a way to
 * mint a real port pair, and the per-origin registry (./port-registry.js)
 * a later net.close call looks a live socket up in. ONE instance lives for
 * the subsystem's whole lifetime (registerBrokerIpc creates it once); every
 * `dispatch` call shares it.
 */
export interface PortTransport {
  readonly createPortPair: () => PortPair
  readonly registry: PortRegistry<RegisteredSocket>
  /** The dials a page may still cancel (../pending-dials.ts). */
  readonly dials: PendingDials
  /** The `use.call` requests a page may still cancel (../pending-uses.ts). */
  readonly uses: PendingUses
  /** Told of each `use.call` or `use.stream` refused for an id the frame still had open, by its method and never its id: the count `orivon://report` holds (`../../../main/diagnostics/request-id-notes.ts`). */
  readonly onReusedId?: (method: 'use.call' | 'use.stream') => void
  /**
   * Where the port of a socket goes when the frame that asked is not a page under its origin, which is `deliverPort`'s one
   * rule: the host of an integration is a document of its offering site's origin and speaks as the integration, so the
   * check there is that it is the host's own main frame (../../../main/integration-host/net-bridge.ts). Absent, `deliverPort`.
   */
  readonly deliver?: (options: PortDeliveryOptions) => Promise<void>
  /** `bare.close`, `bare.kill` and `bare.awaitExit`'s lookup: the live workers, by origin and id (./bare-worker.ts). */
  readonly bare: PortRegistry<RegisteredBareWorker>
}

/**
 * The shape of Electron's `IpcMainInvokeEvent` ../ipc.ts reads: `senderFrame`,
 * widened with the one extra capability net.connect needs -- `postMessage`,
 * to deliver PORT_CHANNEL's port to the SAME frame the request came from. A
 * real `WebFrameMain` satisfies this with room to spare; `SenderFrameLike`
 * (policy/origin.ts) alone would not, which is why this type lives here
 * rather than being reused unwidened.
 */
export interface PortDeliveryFrame extends SenderFrameLike {
  // Method shorthand, not a `postMessage: (...) => void` property -- this is
  // what makes a real WebFrameMain (whose own transfer parameter is the
  // narrower MessagePortMain[]) assignable here. TypeScript checks method-
  // shorthand signatures bivariantly; arrow-typed properties are checked
  // strictly contravariant and would reject it.
  postMessage (channel: string, message: unknown, transfer?: unknown[]): void
}

/**
 * The WebContents that sent a control request -- distinct from
 * `senderFrame` above, which is the FRAME. `isAttributedSession`
 * (policy/origin.ts) compares `mainFrame` against `senderFrame` itself to
 * refuse a subframe, an embed guest or a web-context document speaking for
 * its top frame's origin, then hands this whole object to the injected
 * `attributed` predicate, which reads `session` (and this object's own
 * identity) to decide whether it is the WebContents `origin`'s documents
 * belong in. `isDestroyed` guards `stillOn`'s live re-check
 * (`dispatch()`'s `app.requestGrant` case); `reload` mirrors the real
 * WebContents this type stands in for, though nothing on this channel
 * calls it -- attribution is decided at a document's own commit, not
 * re-established by reloading it mid-call.
 */
export interface ControlSender {
  /** The web contents id (Electron's `WebContents.id`). */
  readonly id?: number
  readonly mainFrame: PortDeliveryFrame | null
  readonly session: unknown
  reload: () => void
  isDestroyed: () => boolean
}

/** The per-request event shape `../ipc.ts` and `../dispatch/net.ts` both read `senderFrame`/`sender` off. */
export interface ControlEvent {
  readonly senderFrame: PortDeliveryFrame | null
  readonly sender: ControlSender
}
