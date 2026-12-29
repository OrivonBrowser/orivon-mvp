// The handle table's own vocabulary -- types and small pure helpers, split out
// of ./handles.ts so that file could stay under the 500-line guideline
// (docs/development/code-guidelines.md Rule 2). No state lives here.
//
// Spec: docs/architecture/handle-contracts.md. See ./handles.ts's header for
// why this directory holds state at all and what it may and may not import.

import type { BrokerFolderWatch } from '../capabilities/folder-watch.js'
import type { Datagram, DirectoryHandle, FileHandle, FolderWatchOptions, GrantId, Handle, OrivonErrorCode, Pattern, TcpSocket, UdpMulticast } from '../../contracts/index.js'

/**
 * What kind of resource a handle names.
 *
 * Mirrors the five interfaces in handle-contracts.md. It exists here rather
 * than in src/contracts/ because it is an implementation concern -- an app
 * never names a kind, it calls `orivon.net.connect` and receives a TcpSocket.
 */
export type HandleKind = 'tcpSocket' | 'tcpServer' | 'udpSocket' | 'file' | 'identity' | 'webContext' | 'embed' | 'fetch'

/**
 * What authorises a handle to exist.
 *
 * A DISCRIMINATED UNION rather than `grantId: string | null`, because the
 * `userSelected` case is the one exception to the revocation cascade
 * (handle-contracts.md's "FileHandle" section) and a nullable field lets a caller fall
 * into it by accident -- a failed grant lookup yielding null would silently
 * mint a handle no revoke can ever reach. Here the exception has to be
 * spelled out in words at the call site.
 */
export type Authorisation =
  | { readonly by: 'grant', readonly grantId: GrantId }
  /**
   * A FileHandle or DirectoryHandle from `orivon.fs.userSelected`. The
   * user's one-time choice at the OS picker IS the authorisation, so
   * revoking the standing `fs` grant does not close it. The LIVE HANDLE is
   * session-scoped, not a standing grant of its own: `dropOrigin` takes it,
   * which is what "does not survive a restart" means (D-0007's own
   * distinction is between this in-memory handle and the PERSISTED pick
   * record naming it, which does survive -- ../grants/picked-path-ledger.js).
   *
   * `pickId` addresses this one pick for the OTHER revocation path: a person
   * revoking it from the settings permissions list, which must tear down any
   * live handle it still authorises (../handles.ts's `revokeUserSelected`)
   * the same way an ordinary grant's revoke does -- see `byPickedPath` in
   * ./handle-store.ts, the index this id is looked up through.
   */
  | { readonly by: 'userSelected', readonly pickId: string }

/**
 * Why a handle is being torn down. The injected destroy callback decides the
 * WIRE EFFECT from it, per handle-contracts.md's "TcpSocket" close table.
 *
 *   'closed'       the app called close(). FIN, buffered writes flushed.
 *   'revoked'      the user withdrew the grant. RST, buffered data discarded
 *                  on both sides -- the abruptness the "Revocation" section requires.
 *   'sessionEnded' the app navigated away, was closed, or restarted. FIN,
 *                  buffered writes FLUSHED. Distinct from 'revoked' because
 *                  nobody withdrew anything: sending an RST to every peer and
 *                  discarding a half-written torrent piece because a user
 *                  clicked a link is data loss, not enforcement.
 *   'aborted'      the app called writable.abort() on this handle. RST, same
 *                  wire effect as 'revoked' -- but nobody withdrew a grant,
 *                  the app itself chose to discard a still-live connection
 *                  (handle-contracts.md's close table: "writable.abort(e)" ->
 *                  RST sent, `closed` rejects 'reset'). Kept distinct from
 *                  'revoked' so a fault log or a future policy never has to
 *                  guess which of the two actually happened.
 *   'failed'       the resource is ALREADY GONE -- the peer reset it, or the
 *                  acquisition that would have registered it was refused.
 *                  Release the fd and touch the wire not at all; a FIN here is
 *                  a write to a dead descriptor.
 *
 * A cascade propagates the reason that INITIATED it, so sockets accepted from
 * a server the app closed get 'closed', and the same sockets under a revoked
 * grant get 'revoked'.
 */
export type CloseReason = 'closed' | 'revoked' | 'sessionEnded' | 'aborted' | 'failed'

/**
 * Releases the real resource. Injected -- this module never imports electron
 * and never touches an fd.
 *
 * CALLED EXACTLY ONCE, ALWAYS, including when the acquisition that would have
 * registered the handle is itself refused. A caller has usually already
 * created the socket by the time it registers it, so an acquisition that threw
 * without releasing would leak one fd per attempt against a limit an attacker
 * can hit in a loop.
 *
 * IT MUST SETTLE. The table imposes no timeout on it -- it has no clock policy
 * of its own -- and `release()` waits for it, so a destroy that hangs hangs the
 * app's `close()`. Anything that talks to a MessagePortMain to do its teardown
 * needs its own timeout (handle-contracts.md's "What the shim must do" section, rule 3:
 * that transport's failure mode is silence, not an error). Revocation is not
 * affected either way -- the app is told before any of these run.
 */
export type DestroyResource = (reason: CloseReason) => void | Promise<void>

/**
 * The registry's view of one live handle.
 *
 * BROKER-INTERNAL. DO NOT RETURN THIS TO A RENDERER. `closed` is a Promise and
 * is not structured-cloneable, so putting an entry in a ResponseEnvelope's
 * `result` either loses the field or throws depending on the path; and
 * `authorisedBy.grantId` is a grant-ledger identifier the page has no use for
 * and should not be handed. The app-facing shape is `Handle` in
 * src/contracts/handles.ts -- `{ id, closed, close() }` and nothing else. Use
 * `toWire()` to get the part that may cross.
 */
export interface HandleEntry {
  /** Opaque, per-origin, not forgeable across origins (T11c). */
  readonly id: string
  /** The canonical origin, which may differ from the string the caller passed. */
  readonly origin: string
  readonly kind: HandleKind
  /**
   * Captured at acquisition. This is what the "Revocation" section walks,
   * except that `HandleTable.replaceGrant` may re-file a handle under the
   * grant that replaced this one; the table tracks that on its own record.
   */
  readonly authorisedBy: Authorisation
  /** The handle this one was derived from, or null if it was acquired directly. */
  readonly parentId: string | null
  /**
   * Resolves on a clean close, rejects with an OrivonError otherwise --
   * 'revoked' when a grant was withdrawn, 'internal' when the teardown itself
   * failed. Handed straight to the app-facing handle object.
   */
  readonly closed: Promise<void>
}

/**
 * The only part of a HandleEntry that may cross to a renderer.
 *
 * A function rather than a convention, because the path of least resistance
 * for a caller is to spread the entry into its response, and that is the wrong
 * one. See HandleEntry.
 */
export function toWire (entry: HandleEntry): { readonly id: string } {
  return { id: entry.id }
}

export interface AcquireRequest {
  readonly origin: string
  readonly kind: HandleKind
  readonly authorisedBy: Authorisation
  readonly destroy: DestroyResource
  /**
   * This origin's socket allowance, from its manifest via
   * `GrantLedger.socketAllowance`. Omitted falls back to
   * `LIMITS.concurrentSockets`, the platform ceiling -- so a caller that does
   * not know the origin's declaration can never accidentally grant a SMALLER
   * budget than the app is entitled to, only the largest one.
   */
  readonly socketLimit?: number
  /**
   * Whether a replacement grant's `patterns` still authorise this handle
   * (`HandleTable.replaceGrant`). Omitted, the handle survives a replacement
   * only when the new patterns cover the old ones entirely.
   */
  readonly stillCovered?: (patterns: readonly Pattern[]) => boolean
  /** For a socket that leaves this computer: whether the route it was opened on is still the one its call would take (`HandleTable.dropRerouted`). */
  readonly stillRouted?: () => boolean
}

/**
 * A handle produced by another handle: a socket accepted from a TcpServer's
 * `connections` stream.
 *
 * There is deliberately no `authorisedBy` field. The grant is read from the
 * parent record, so "derived handles inherit the parent's grant" is
 * structurally true rather than a rule every call site has to remember.
 */
export interface AcquireDerivedRequest {
  readonly origin: string
  readonly kind: HandleKind
  readonly parentId: string
  readonly destroy: DestroyResource
  /** As AcquireRequest.socketLimit -- an accepted connection counts against the same budget. */
  readonly socketLimit?: number
}

/**
 * What an in-flight operation is attributed to.
 *
 * `handle` is the ordinary case. `grant` covers an acquisition still in
 * flight -- a connect that has passed the policy check but has no handle yet.
 * Without it those calls would escape the in-flight cap entirely, which is the
 * cap that keeps the broker responsive, and revoking mid-connect would leave
 * the app awaiting a promise for a capability it no longer holds.
 *
 * The table cannot and does not verify that the grant exists: the grant ledger
 * is a different component, and the caller has already checked it. This is an
 * accounting and cancellation tag, not an authorisation.
 */
export type OperationScope =
  | { readonly on: 'handle', readonly handleId: string }
  | { readonly on: 'grant', readonly grantId: GrantId }

export interface OriginCounts {
  /** TcpSocket + TcpServer + UdpSocket + accepted connections. */
  readonly sockets: number
  readonly files: number
  readonly identities: number
  /** Every live row, whatever its kind. */
  readonly handles: number
  readonly inFlight: number
  /** Grants currently holding at least one live handle. */
  readonly grants: number
  /** Tombstones held, so the bound on them is testable rather than asserted. */
  readonly revokedGrants: number
}

/** One origin's sockets and calls in flight against its allowance, as `Broker.app.socketUsageSync` reports them. */
export interface SocketUsage {
  /** TCP sockets, listeners, UDP sockets and accepted connections: what the allowance counts. */
  readonly open: number
  /** Calls running now, among them every dial that has not answered yet; a call waiting for a slot is not counted. */
  readonly inFlight: number
  readonly allowance: number
}

export interface HandleTableFault {
  readonly origin: string
  /** Null when the resource was never registered -- a refused acquisition. */
  readonly handleId: string | null
  readonly error: unknown
}

export interface HandleTableOptions {
  /**
   * Called when an injected destroy callback fails. The enum says an
   * 'internal' error is "a broker fault; should never be observed by an app,
   * always logged" -- this is the always-logged half. Swallowing a failed
   * teardown in security code would hide exactly the case where a socket the
   * user revoked is still open.
   */
  readonly onFault?: (fault: HandleTableFault) => void
  /** How many files an origin may hold: its `resources` grant's number, else the safe value. */
  readonly openFileAllowance?: (origin: string) => number
  /** The files all origins share (./file-pool.ts). Omitted, the one an unread system limit gives. */
  readonly filePool?: number
}

/**
 * A `TcpSocket` widened with one broker-internal escape hatch: telling the
 * handle table a resource died on its own, from underneath the app, rather
 * than through `close()` or a revoke. NOT part of `contracts/` -- an app
 * never sees this method; only `../transport/ipc.ts`'s port pump calls it, the moment it
 * detects the underlying OS socket has errored. It is the one caller of
 * `HandleTable.fail` (`./handles.ts`).
 *
 * Lives here, not in `../index.ts`, for the same reason the rest of this file
 * does (Rule 2) -- and because widening `../index.ts`'s own `connect()` return
 * type, rather than `contracts/capability-api.ts`'s `TcpSocket`, is what
 * keeps this out of the durable, cross-app surface in the first place.
 */
export interface FailableTcpSocket extends TcpSocket {
  /**
   * Rejects `closed` with `code` (and `platformCode` if given) instead of
   * resolving it, and releases the handle the same way `close()` does. Never
   * throws: a caller in a fire-and-forget context has nothing further to do
   * with a failure here beyond logging it, which `handleTable.fail` itself
   * does not do either. A throwing call site would otherwise become an
   * unhandled rejection on a socket-teardown path, which on the Electron main
   * process takes the whole browser down.
   */
  fail: (code: OrivonErrorCode, platformCode?: string) => void

  /**
   * The app itself discarding this handle (`writable.abort()`), as opposed to
   * `fail` reporting one that died on its own. Releases the handle the same
   * way `fail` does, but the CloseReason it hands the injected destroy
   * callback is 'aborted', not 'failed' -- the wire here is still alive, and
   * an active reset is the whole point, where `fail`'s 'failed' means the
   * opposite (the wire is already dead; touch nothing). Never throws, for the
   * same reason `fail` never does.
   */
  abort: () => void

  /**
   * Registers the one listener told when this handle leaves the broker's
   * tables -- synchronously, ahead of its teardown. `code` is the terminal
   * error code, or undefined for a close the app asked for.
   *
   * The consumer needs a trigger that is not `closed`, because teardown itself
   * can stall without limit: a clean close is a half-close, and a peer that
   * stops reading never lets it finish (open-questions.md A84). `closed` stays
   * as the backstop and carries the same reason.
   *
   * `reason` IS PASSED, AND THE CONSUMER MUST BRANCH ON IT. A listener that
   * tears the resource down unconditionally here corrupts a clean close:
   * `destroy` flushes for 'closed'/'sessionEnded' and destroys outright for
   * the rest, so acting immediately on a flushing reason discards whatever the
   * app had queued. Measured, not theorised -- see transport/relay/socket.ts's own note
   * and ../adapters/tests/socket-drain.test.ts's truncation case.
   *
   * `released` settles once that teardown has, so a consumer can leave the resource alone while it flushes.
   */
  onUnlink: (listener: (reason: CloseReason, code?: OrivonErrorCode, released?: Promise<void>) => void) => void
}

/**
 * The UDP counterpart of `FailableTcpSocket`: everything a bound socket
 * exposes to the broker's own transport layer, and nothing an app sees.
 *
 * It is NOT `UdpSocket` widened, the way FailableTcpSocket widens TcpSocket.
 * The contract's `writable: WritableStream<Datagram>` is replaced by `send`,
 * because a WritableStream cannot report one refused datagram without erroring
 * the whole stream -- see `SendOutcome` in ../broker-contracts.ts, and A87. The
 * app's real `WritableStream<Datagram>` is built over the port in the main
 * world, not here.
 *
 * `fail`, `abort` and `onUnlink` mean exactly what they mean on
 * FailableTcpSocket; their docs are not repeated. `abort` is the odd one out
 * and worth a line: a UDP socket has no wire state to reset, so 'aborted' and
 * 'revoked' produce the same close, and it exists only so the two stay
 * distinguishable in a fault log.
 */
export interface FailableUdpSocket extends Handle, UdpMulticast {
  readonly readable: ReadableStream<Datagram>
  readonly send: (datagram: Datagram) => Promise<import('../broker-contracts.js').SendOutcome>
  readonly localAddress: string
  readonly localPort: number
  readonly droppedInbound: number
  fail: (code: OrivonErrorCode, platformCode?: string) => void
  abort: () => void
  onUnlink: (listener: (reason: CloseReason, code?: OrivonErrorCode) => void) => void
}

/**
 * The `TcpServer` counterpart of `FailableTcpSocket`/`FailableUdpSocket`:
 * what `orivon.net.listen` needs from the broker beyond the app-facing
 * `TcpServer` (contracts/handles.ts). `fail` and `onUnlink` mean exactly
 * what they mean there; their docs are not repeated.
 *
 * NO `abort`, unlike the other two. A `TcpServer` has no writable of its own
 * to abort -- contracts/handles.ts's own type has only `connections`,
 * `localAddress` and `localPort`. Only the sockets it PRODUCES have one, and
 * each of those is its own `FailableTcpSocket` with its own `abort`.
 *
 * `connections` yields `FailableTcpSocket`, never the app-facing `TcpSocket`
 * -- exactly as `net.connect`'s own return widens `TcpSocket` today, each
 * accepted connection needs the same escape hatch for whichever future
 * transport layer relays it to a page (not built by this handle-table layer;
 * see src/broker/README.md).
 */
export interface FailableTcpServer extends Handle {
  readonly connections: ReadableStream<FailableTcpSocket>
  readonly localAddress: string
  readonly localPort: number
  fail: (code: OrivonErrorCode, platformCode?: string) => void
  onUnlink: (listener: (reason: CloseReason, code?: OrivonErrorCode) => void) => void
}

/**
 * A `FileHandle` widened with the same broker-internal escape hatch every
 * other handle kind gets: `fail` and `onUnlink` mean exactly what they mean
 * on `FailableTcpSocket`, and their docs are not repeated.
 *
 * NO `abort`, unlike `FailableTcpSocket` -- see README.md's design notes for
 * why a FileHandle's `readable()`/`writable()` factories leave this method
 * with no single stream to mean.
 */
export interface FailableFileHandle extends FileHandle {
  /** Broker-made handles always carry the basename, so the dispatch can answer it without a fallback. */
  readonly name: string
  fail: (code: OrivonErrorCode, platformCode?: string) => void
  onUnlink: (listener: (reason: CloseReason, code?: OrivonErrorCode) => void) => void
}

/**
 * A `DirectoryHandle` widened the same way `FailableFileHandle` widens
 * `FileHandle` -- same escape hatch, same absence of `abort` and for the
 * same reason (a directory has no single stream to mean it either).
 */
export interface FailableDirectoryHandle extends Omit<DirectoryHandle, 'open' | 'watch'> {
  /** `DirectoryHandle.watch`, as the broker holds one: read by asking (../capabilities/folder-watch.js). */
  watch: (opts?: FolderWatchOptions) => Promise<BrokerFolderWatch>
  fail: (code: OrivonErrorCode, platformCode?: string) => void
  onUnlink: (listener: (reason: CloseReason, code?: OrivonErrorCode) => void) => void
  /**
   * Widens `DirectoryHandle.open`'s return type the same way
   * `FailableTcpServer.connections` widens `TcpServer`'s (this file's own
   * doc on that field): a nested handle a `Failable*` type PRODUCES needs
   * the same broker-internal escape hatch its parent already has, or a
   * caller holding only the app-facing `FileHandle` this would otherwise
   * inherit could never register it with `fail`/`onUnlink` the way
   * `transport/dispatch/fs.ts`'s `fs.dirOpen` case does (A195) -- `../user-selected-
   * capability.ts`'s real `open` already returns exactly this shape, so
   * this only tightens the type to match, no behaviour change.
   */
  open(path: string, flags: string): Promise<FailableFileHandle>
}
