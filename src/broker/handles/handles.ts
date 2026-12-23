// The per-origin handle table and the revocation cascade.
//
// Spec: docs/architecture/handle-contracts.md's "Common shape", "Revocation"
// and "Limits" sections. README.md states the four properties this exists to
// guarantee, and its Design notes say why this file holds state, the split
// across files, and where a spec deviation is recorded.

import { LIMITS } from '../../contracts/index.js'
import type { GrantId, OrivonError, OrivonErrorCode, Pattern } from '../../contracts/index.js'
import { fail } from '../errors.js'
import { OriginRegistry } from './origin-registry.js'
import {
  OriginTable,
  NOT_YOURS,
  SOCKET_KINDS,
  cancelOperation
} from './handle-store.js'
import { REVOKED_GRANT_MEMORY, remember } from './tombstones.js'
import type { PendingOperation } from './handle-store.js'
import { aliasesOf, replaceGrantIn } from './grant-replacement.js'
import { queueFull, releaseSlot, tryTakeSlot, waitForSlot } from './in-flight.js'
import { throwIfAbandoned, watchAbandon } from './abandon.js'
import { releaseUnregistered } from './unregistered.js'
import type {
  AcquireDerivedRequest,
  AcquireRequest,
  CloseReason,
  DestroyResource,
  HandleEntry,
  HandleTableFault,
  HandleTableOptions,
  OperationScope,
  OriginCounts
} from './handle-contracts.js'

/** The per-origin handle table. One instance per browser session. */
export class HandleTable {
  readonly #registry = new OriginRegistry()
  readonly #onFault: (fault: HandleTableFault) => void

  constructor (options: HandleTableOptions = {}) {
    this.#onFault = options.onFault ?? ((): void => {})
  }

  /**
   * Registers a handle authorised directly by a grant, or by the user's
   * picker choice.
   *
   * Throws 'revoked' when the grant has been withdrawn or the session is being
   * torn down, 'limit' when the origin is at a cap, 'internal' when the origin
   * string is not one that may key storage. `request.destroy` is invoked with
   * 'failed' before any of those throw, so a refused acquisition cannot leak
   * the resource.
   */
  acquire (request: AcquireRequest): HandleEntry {
    try {
      const origin = this.#key(request.origin)
      const table = this.#table(origin)
      table.assertAcquirable(request.authorisedBy)
      table.assertCapacity(request.kind, request.socketLimit, () => this.#registry.openFiles())
      return table.insert(origin, request.kind, request.authorisedBy, null, request.destroy, request.stillCovered, request.stillRouted)
    } catch (error) {
      releaseUnregistered(request.origin, request.destroy, this.#onFault)
      throw error
    }
  }

  /**
   * Registers a handle produced by another handle, inheriting the parent's
   * grant and becoming its child.
   *
   * Both edges are the specification's: "registered as a child of both the
   * server's grant AND the server handle itself". The grant edge is what a
   * revoke walks; the parent edge is what makes closing the server close the
   * sockets it produced.
   */
  acquireDerived (request: AcquireDerivedRequest): HandleEntry {
    try {
      const origin = this.#key(request.origin)
      const table = this.#table(origin)
      // The ownership check applies to the parent as well: an origin cannot
      // hang a handle off another origin's server.
      const parent = table.record(request.parentId)
      // Only a socket is ever derived, and only from another socket --
      // handle-contracts.md's "TcpServer" section's accepted connection is the case the specification
      // describes. The rule that matters is the parent's: an unconstrained
      // inherit is how a socket would come to carry `userSelected`, which puts
      // it in no grant's set, where no revoke could ever reach it. Stated as a
      // kind check rather than an authorisation check so that a FileHandle can
      // never become a parent even if it is grant-authorised.
      if (!SOCKET_KINDS.has(parent.entry.kind) || request.kind !== 'tcpSocket') {
        throw fail('internal', 'only a tcpSocket may be derived, and only from a socket')
      }
      table.assertAcquirable(parent.authorisation)
      table.assertCapacity(request.kind, request.socketLimit)
      const entry = table.insert(origin, request.kind, parent.authorisation, parent.entry.id, request.destroy)
      parent.children.add(entry.id)
      return entry
    } catch (error) {
      releaseUnregistered(request.origin, request.destroy, this.#onFault)
      throw error
    }
  }

  /**
   * The ownership re-check. Every operation on a handle goes through this or
   * through `run`.
   *
   * Throws 'closed' for a handle this origin held and has already closed, and
   * 'denied' -- uniformly, with one message -- for everything else.
   */
  lookup (origin: string, handleId: string): HandleEntry {
    // Deliberately does not create a table: a read must not allocate one per
    // origin that merely asked.
    const table = this.#registry.existing(this.#key(origin))
    if (table === undefined) throw fail('denied', NOT_YOURS, handleId)
    return table.record(handleId).entry
  }

  /**
   * Runs one operation under the origin's in-flight budget (./in-flight.ts:
   * past the cap it waits, briefly and in a bounded queue, for a slot),
   * cancelling it if the authorisation behind it is withdrawn while it is
   * waiting or running.
   *
   * `work` receives an AbortSignal that fires on revocation so it can tear the
   * real resource down. The promise this returns does not wait for `work` to
   * notice: it rejects with 'revoked' the moment the cascade reaches it, which
   * is what makes revocation abrupt rather than graceful. Cancelling cannot
   * stop `work` running to completion, so `work` should check
   * `signal.aborted` and destroy what it produced rather than rely on
   * `acquire` refusing a withdrawn grant.
   *
   * `abandon` is the app withdrawing this one call: the signal passed to `work` fires and the promise rejects 'closed' at
   * once, freeing the slot or the place in the queue whether or not `work` notices.
   */
  async run<T> (origin: string, scope: OperationScope, work: (signal: AbortSignal) => Promise<T>, abandon?: AbortSignal): Promise<T> {
    throwIfAbandoned(abandon)
    const key = this.#key(origin)

    // Ownership first, so an unauthorised caller learns nothing about the origin's budget. A handle-scoped call
    // allocates no table either, the rule `lookup` states.
    let table: OriginTable
    let operations: Set<PendingOperation>
    if (scope.on === 'handle') {
      const existing = this.#registry.existing(key)
      if (existing === undefined) throw fail('denied', NOT_YOURS, scope.handleId)
      table = existing
      operations = table.record(scope.handleId).operations
    } else {
      const existing = this.#registry.existing(key)
      if (existing?.revokedGrants.has(scope.grantId) === true || existing?.dropping === true) {
        throw fail('revoked', 'the grant authorising this operation was withdrawn')
      }
      table = this.#table(key)
      // Allocated after the in-flight check below, which may throw.
      operations = new Set<PendingOperation>()
    }

    if (queueFull(table)) {
      throw fail('limit', `origin has ${String(LIMITS.inFlightOperations)} operations in flight and as many waiting`)
    }

    // Only now is the grant's bucket made: before the cap check it leaked an empty Set per refused call.
    if (scope.on === 'grant') operations = table.grantOperationsFor(scope.grantId)

    const controller = new AbortController()
    let cancel!: (error: OrivonError) => void
    // Promise.race attaches a handler at once, so this never becomes an unhandled rejection.
    const cancelled = new Promise<never>((_resolve, reject) => { cancel = reject })
    const operation: PendingOperation = { controller, reject: cancel }

    // Registered before waiting, so a revoke or close reaches a queued call.
    operations.add(operation)
    const stopWatching = watchAbandon(abandon, (error) => { controller.abort(); cancel(error) })
    try {
      if (!tryTakeSlot(table)) await waitForSlot(table, cancelled)
      try {
        return await Promise.race([work(controller.signal), cancelled])
      } finally {
        releaseSlot(table)
      }
    } finally {
      stopWatching()
      operations.delete(operation)
      // Drop the grant's bucket once it empties, or the table keeps an empty Set per grant id it has ever seen.
      if (scope.on === 'grant' && operations.size === 0 && table.grantOperations.get(scope.grantId) === operations) {
        table.grantOperations.delete(scope.grantId)
      }
      this.#reap(key, table)
    }
  }

  /**
   * The app closing a handle itself.
   *
   * IDEMPOTENT WITHOUT QUALIFICATION, per handle-contracts.md's "Common
   * shape" section's `close(): Promise<void>  // idempotent`. Closing
   * anything this origin does not currently hold -- an id it closed a moment
   * ago, an id it closed ten thousand handles ago, an id that was never
   * real, an id belonging to somebody else -- is a silent no-op.
   *
   * Real BitTorrent code calls `socket.destroy()` defensively on an
   * already-dead socket, and `orivon-node-shim` has to present that Node
   * shape faithfully, so a bounded memory of recently-closed ids answering
   * 'denied' beyond it would make close() start throwing after the torrent
   * app's ordinary cycling through peers -- reachable in seconds, not an
   * edge case. Silence costs nothing here: T11c is about OPERATIONS on a
   * resource -- read, write, derive, all of which still reject -- and a
   * close that closes nothing has not given the caller anything.
   *
   * Cascades to derived handles: closing a TcpServer closes every socket it
   * produced that is still open.
   */
  async release (origin: string, handleId: string): Promise<void> {
    const key = this.#key(origin)
    const table = this.#registry.existing(key)
    const record = table?.handles.get(handleId)
    if (table === undefined || record === undefined) return

    await table.closeTree(record, 'closed', this.#onFault)
    this.#reap(key, table)
  }

  /**
   * Registers the one listener told when this handle leaves the tables --
   * synchronously, ahead of its teardown. Silent no-op for a handle this
   * origin does not hold, including one already unlinked: registering late
   * must not invent a terminal reason it cannot know, and the resource's own
   * `closed` promise already carries the real one. See README.md's design
   * notes for why this hook exists.
   */
  onUnlink (origin: string, handleId: string, listener: (reason: CloseReason, code?: OrivonErrorCode) => void): void {
    const record = this.#registry.existing(this.#key(origin))?.handles.get(handleId)
    if (record !== undefined) record.unlink = listener
  }

  /**
   * The resource layer reporting that a handle died on its own.
   *
   * handle-contracts.md's "TcpSocket" close table requires `closed` to reject with 'reset' when the
   * peer resets, and every handle-contracts error other than 'denied' to carry
   * the real `platformCode`. Without this method, every removal path is
   * initiated by the app or by the user, so a peer RST would be reported to
   * the app as a CLEAN CLOSE -- the common way a socket ends.
   *
   * The destroy callback is told 'failed': the fd needs releasing, the wire
   * needs nothing.
   *
   * This module does not model half-close. `closed` settles when the handle is
   * released, and deciding that both directions have reached a terminal state
   * is the socket layer's job -- it calls `release` or `fail` when they have.
   */
  fail (origin: string, handleId: string, code: OrivonErrorCode, platformCode?: string): void {
    this.#closeWithError(origin, handleId, 'failed', fail(code, 'the handle failed', handleId, platformCode))
  }

  /**
   * The app itself discarding a handle (`writable.abort()`), as opposed to
   * `fail` reporting one that died on its own.
   *
   * The CloseReason handed to the destroy callback is 'aborted', not
   * 'failed' -- that is the whole difference from `fail` above. `fail`'s
   * 'failed' means the wire is already dead and must not be touched; an
   * app-initiated abort means the opposite, the wire is still live and an
   * ACTIVE reset is the entire point (handle-contracts.md's close table:
   * `writable.abort(e)` -> RST sent, `closed` rejects 'reset').
   */
  abort (origin: string, handleId: string): void {
    this.#closeWithError(origin, handleId, 'aborted', fail('reset', 'the app aborted this handle', handleId))
  }

  /**
   * Shared shape of `fail` and `abort`: both look up a record still owned by
   * `origin`, tear its whole tree down with a synthesized error rather than
   * an app request, and reap the table afterwards. They differ only in the
   * CloseReason passed to the injected destroy callback -- see `abort`'s doc.
   */
  #closeWithError (origin: string, handleId: string, reason: CloseReason, error: OrivonError): void {
    const key = this.#key(origin)
    const table = this.#registry.existing(key)
    if (table === undefined) throw fail('denied', NOT_YOURS, handleId)
    const record = table.record(handleId)

    void table.closeTree(record, reason, this.#onFault, error).catch((error: unknown) => { console.error('[broker] closing a handle tree failed:', error) })
    this.#reap(key, table)
  }

  /**
   * The cascade. Withdraws one grant from one origin.
   *
   * Every handle the grant authorised closes at once, along with everything
   * derived from those handles, and every promise the app is awaiting on any
   * of them rejects with 'revoked'. Idempotent, and safe against an origin
   * holding zero handles or one the table has never seen.
   *
   * DOES NOT WAIT FOR TEARDOWN. The app is told synchronously, before any
   * destroy callback runs, and this promise settles as soon as that is done.
   * The broker awaits it on the UI thread to update the permissions panel, and
   * a destroy that never completes -- which is precisely the documented failure
   * mode of MessagePortMain teardown, silence rather than an error -- would
   * otherwise leave the permissions UI stuck mid-revoke with no timeout in the
   * path. That is T11b arriving through the door this module was built to shut.
   * Teardown failures are reported through `onFault`.
   *
   * userSelected handles are in no grant's set, so this cannot reach them --
   * the "FileHandle" exception (handle-contracts.md) is structural here, not a special case.
   */
  async revoke (origin: string, grantId: GrantId): Promise<void> {
    const key = this.#key(origin)
    const existing = this.#registry.existing(key)
    // Still tombstone it: the acquisition this is racing may not have built a
    // table yet, and it must be refused when it does.
    const table = existing ?? this.#table(key)
    remember(table.revokedGrants, grantId, REVOKED_GRANT_MEMORY)
    // Grants this one replaced while keeping their handles: work still in
    // flight under them answers to this grant now (./grant-replacement.ts).
    for (const alias of aliasesOf(table, grantId)) {
      table.grantAliases.delete(alias)
      void this.revoke(origin, alias).catch((error: unknown) => { console.error('[broker] revoking a replaced grant alias failed:', error) })
    }

    const pending = table.grantOperations.get(grantId)
    if (pending !== undefined) {
      for (const operation of Array.from(pending)) {
        cancelOperation(operation, fail('revoked', 'the grant authorising this operation was withdrawn'))
      }
      table.grantOperations.delete(grantId)
    }

    const ids = table.byGrant.get(grantId)
    if (ids !== undefined) {
      for (const id of Array.from(ids)) {
        const record = table.handles.get(id)
        // Absent means a sibling's cascade already took it -- a socket
        // reachable both as a member of this grant and as a child of a server.
        if (record !== undefined) void table.closeTree(record, 'revoked', this.#onFault).catch((error: unknown) => { console.error('[broker] closing a handle tree failed:', error) })
      }
      // NOTHING IS DELETED HERE. closeTree removes each id from its grant's
      // set as it goes and drops the set once it empties, so by this point the
      // bucket is already gone if it should be. Deleting it wholesale here
      // would orphan any row registered mid-cascade -- a destroy callback
      // re-entering acquire -- into no grant's set at all, where not even a
      // later revoke of the same grant could find it. A guarded version is
      // also wrong: `ids` is a stale reference by now, so it would test the
      // wrong set's size.
    }

    this.#reap(key, table)
    await Promise.resolve()
  }

  /**
   * One grant replaced by another for the same capability. Handles the new
   * `patterns` still cover (each handle's own `stillCovered`, or `coversAll`
   * when it has none) are re-filed under `replacement` and keep running;
   * the rest are revoked exactly as `revoke(replaced)` would revoke them.
   * Does not wait for teardown, for `revoke`'s reason.
   */
  async replaceGrant (origin: string, replaced: GrantId, replacement: GrantId, patterns: readonly Pattern[], coversAll: boolean): Promise<void> {
    const key = this.#key(origin)
    const table = this.#registry.existing(key) ?? this.#table(key)
    replaceGrantIn(table, replaced, replacement, patterns, coversAll, this.#onFault)
    this.#reap(key, table)
    await Promise.resolve()
  }

  /**
   * The OTHER revocation path a `userSelected` handle answers to: a person
   * revoking one picked path from the settings permissions list. `revoke`'s
   * own doc explains why that cascade cannot reach a picked handle at all --
   * this is the one that can, walking `byPickedPath` instead of `byGrant`.
   * No tombstone, unlike `revoke`: a `pickId` is minted fresh at the moment
   * of a successful pick and registered in the same call, so there is no
   * window for a late acquisition to race an already-issued revoke of it,
   * the hazard `revokedGrants` exists to close for an ordinary grant.
   */
  async revokeUserSelected (origin: string, pickId: string): Promise<void> {
    const key = this.#key(origin)
    const existing = this.#registry.existing(key)
    if (existing === undefined) return

    const ids = existing.byPickedPath.get(pickId)
    if (ids !== undefined) {
      for (const id of Array.from(ids)) {
        const record = existing.handles.get(id)
        if (record !== undefined) void existing.closeTree(record, 'revoked', this.#onFault).catch((error: unknown) => { console.error('[broker] closing a handle tree failed:', error) })
      }
    }

    this.#reap(key, existing)
    await Promise.resolve()
  }

  /**
   * The broker recording that the user has granted a capability.
   *
   * Clears the tombstone, so a capability the user withdrew and then granted
   * again works. Needed because nothing in the repository yet decides whether
   * a re-grant mints a fresh GrantId or reuses a stable one derived from
   * (origin, capability, pattern set) -- and under the stable reading a
   * permanent tombstone would silently make re-granting impossible, which is a
   * failure nobody would trace back to here. Cheap insurance either way; see
   * docs/open-questions.md A16.
   */
  grantIssued (origin: string, grantId: GrantId): void {
    const table = this.#registry.existing(this.#key(origin))
    table?.revokedGrants.delete(grantId)
  }

  /**
   * Session teardown: the app was closed, navigated away, or restarted.
   *
   * Unlike `revoke` this DOES take userSelected handles, which is the other
   * half of the "FileHandle" exception (handle-contracts.md) -- the picker choice outlives a grant
   * revocation but not the session.
   *
   * The reason reported is 'sessionEnded', not 'revoked'. Nobody withdrew
   * anything, and 'revoked' means RST with buffered data discarded: a user
   * clicking a link away from a torrent app would have reset every peer
   * connection and dropped a half-written piece on the floor.
   *
   * This one DOES await its teardowns, unlike `revoke` -- no UI is blocked on
   * it, and the table must not be handed out again until the previous session's
   * descriptors are actually gone. A destroy that hangs therefore leaves the
   * origin unusable until the process restarts. That is the safe direction (its
   * fds are still open) and it is reported through `onFault`.
   */
  async dropOrigin (origin: string): Promise<void> {
    const key = this.#key(origin)
    const existing = this.#registry.existing(key)
    if (existing === undefined) return
    existing.dropping = true

    for (const operations of existing.grantOperations.values()) {
      for (const operation of Array.from(operations)) {
        cancelOperation(operation, fail('revoked', 'the session holding this operation ended'))
      }
    }
    existing.grantOperations.clear()

    const teardowns: Array<Promise<void>> = []
    for (const record of Array.from(existing.handles.values())) {
      if (existing.handles.has(record.entry.id)) {
        teardowns.push(existing.closeTree(record, 'sessionEnded', this.#onFault))
      }
    }

    await Promise.all(teardowns)
    // Only now, so that a late registration is refused by `dropping` rather
    // than quietly building a fresh table for a session that has ended.
    this.#registry.deleteIfCurrent(key, existing)
  }

  /**
   * Closes every handle opened by a way the origin's traffic no longer goes (`AcquireRequest.stillRouted`), with what is
   * derived from it. The grants stand: the app opens its sockets again and they take the new way.
   */
  async dropRerouted (): Promise<void> {
    const teardowns: Array<Promise<void>> = []
    for (const [key, table] of this.#registry.all()) {
      for (const record of Array.from(table.handles.values())) {
        if (table.handles.has(record.entry.id) && record.stillRouted?.() === false) teardowns.push(table.closeTree(record, 'sessionEnded', this.#onFault))
      }
      this.#reap(key, table)
    }
    await Promise.all(teardowns)
  }

  /** What the origin currently holds. Drives the permissions UI. */
  counts (origin: string): OriginCounts {
    const existing = this.#registry.existing(this.#key(origin))
    return existing === undefined
      ? { sockets: 0, files: 0, identities: 0, handles: 0, inFlight: 0, grants: 0, revokedGrants: 0 }
      : existing.counts()
  }

  /** The keys with a live table (an origin or an integration principal), and how many there are; the count exists so the no-allocation rule is testable. */
  origins (): readonly string[] { return this.#registry.keys() }
  originCount (): number { return this.#registry.size() }

  /** The isolation key for `origin`. See ./origin-registry.ts's `key` for why this normalises rather than trusts the raw string. */
  #key (origin: string): string {
    return this.#registry.key(origin, this.#onFault)
  }

  /** The table for an already-normalised key, creating one if this is that origin's first handle. */
  #table (key: string): OriginTable {
    return this.#registry.getOrCreate(key)
  }

  /** Drops `key`'s table once it holds nothing at all. See ./origin-registry.ts's `reap`. */
  #reap (key: string, table: OriginTable): void {
    this.#registry.reap(key, table)
  }
}
