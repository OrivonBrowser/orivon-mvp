// The per-origin table: the state one origin's handles live in, and the
// operations that only ever need that one table. A real class, not free
// functions taking a table parameter: a bare exported function would give
// up the #-privacy that stops anything outside HandleTable from mutating a
// table without the ownership check HandleTable performs first. Giving
// OriginTable its own methods keeps the state and its mutators in one
// place instead of splitting an invariant across a file boundary -- see
// ./handles.ts for two examples (`insert`/`closeTree` here, `record.
// children` written in ./handles.ts and cleaned up here).
//
// BROKER-INTERNAL. Nothing outside ./handles.ts should construct or hold a
// bare OriginTable -- HandleTable is the ownership boundary; this class is the
// state it owns, not a second entry point to it.

import { LIMITS } from '../../contracts/index.js'
import type { GrantId, OrivonError, OrivonErrorCode, Pattern } from '../../contracts/index.js'
import { fail } from '../errors.js'
import { UNDECLARED_FILES, type FileBound } from './file-pool.js'
import { CLOSED_ID_MEMORY, endedAs, makeRoom } from './tombstones.js'
import type { EndedAs } from './tombstones.js'
import type { SlotWaiter } from './in-flight.js'
import type {
  Authorisation,
  CloseReason,
  DestroyResource,
  HandleEntry,
  HandleKind,
  HandleTableFault,
  OriginCounts
} from './handle-contracts.js'

/**
 * ONE message for every "this origin does not hold that handle" answer,
 * whether the id is unknown, belongs to another origin, or was never valid.
 *
 * If those differed an app could ask "does this id exist somewhere else?" and
 * enumerate other origins' handle ids one probe at a time. errors.ts's
 * uniformity rule for `denied` applies to the message as well as the code.
 */
export const NOT_YOURS = 'no such handle for this origin'

/**
 * A budget for IdentityHandles, which handle-contracts.md's "Limits" section
 * caps nowhere.
 *
 * NOT IN THE SPECIFICATION, and flagged as an AI decision. An unbounded row
 * count is T11 whatever the row holds. 64 is already absurdly generous -- the
 * v0 surface has one identity kind ('nostr') and a real app holds one.
 *
 * A PER-KIND budget, not a cap on total rows. A total-row backstop has the
 * failure mode backwards: an uncapped kind (identities, up to 576 of them,
 * free to acquire) would exhaust the total and leave the origin unable to
 * open a single socket or file, while counts() truthfully reported zero
 * sockets. A backstop that lets the uncapped kind consume the capped
 * kinds' budgets is not a backstop.
 */
const MAX_IDENTITY_HANDLES = 64

/**
 * Kinds that consume the socket budget.
 *
 * DEVIATION FROM THE SPECIFICATION, flagged: the "Limits" section enumerates "TcpSocket +
 * UdpSocket + accepted connections", which omits the LISTENING socket of a
 * TcpServer. A listener is an open fd like any other, manifest `listen`
 * patterns are port RANGES rather than single ports, and leaving servers
 * uncounted would let one origin hold unbounded listeners inside its declared
 * range. Counting it is strictly more conservative and costs a real app one
 * slot out of 512.
 *
 * Exported: acquireDerived() on HandleTable checks a parent's kind against
 * this set before letting a handle inherit its grant.
 */
export const SOCKET_KINDS: ReadonlySet<HandleKind> = new Set<HandleKind>(['tcpSocket', 'tcpServer', 'udpSocket'])

export interface PendingOperation {
  readonly controller: AbortController
  readonly reject: (error: OrivonError) => void
}

export interface HandleRecord {
  readonly entry: HandleEntry
  /** What authorises it now: `entry.authorisedBy`, until a grant replacement re-files it (./grant-replacement.ts). */
  authorisation: Authorisation
  readonly stillCovered: ((patterns: readonly Pattern[]) => boolean) | undefined
  readonly stillRouted: (() => boolean) | undefined
  /** Derived handles, by id. Closing this record closes all of them. */
  readonly children: Set<string>
  readonly operations: Set<PendingOperation>
  readonly destroy: DestroyResource
  readonly resolveClosed: () => void
  readonly rejectClosed: (error: OrivonError) => void
  /** Being closed, and refused to the app already (./teardown.ts). */
  ending: boolean
  /** Set through HandleTable.onUnlink, fired once by closeTree below. */
  unlink: ((reason: CloseReason, code?: OrivonErrorCode, released?: Promise<void>) => void) | undefined
}

/**
 * Stateless -- exported so ./handles.ts's revoke() and dropOrigin() can cancel
 * an operation the same way closeTree() below does.
 *
 * DELIBERATELY UNGUARDED, and this was checked rather than assumed. An
 * AbortSignal listener is broker code and may throw; a try/catch here would
 * not catch it, because EventTarget dispatch routes the throw to Node's
 * emitUncaughtException out of band rather than back through abort() -- a
 * wrapper here would catch nothing and imply a protection it does not
 * provide. What matters is verified instead: the sweep continues and every
 * remaining handle is still torn down (see the test), and the exception
 * stays loud, which handle-contracts.md's "What the shim must do" section
 * rule 2 requires of anything touching error handling in security-relevant
 * code.
 */
export function cancelOperation (operation: PendingOperation, error: OrivonError): void {
  // Abort first, so work that checks the signal can start tearing down before
  // it learns its caller has already been told.
  operation.controller.abort(error)
  operation.reject(error)
}

/**
 * 128 bits from the platform CSPRNG, as hex.
 *
 * UNGUESSABILITY IS DEFENCE IN DEPTH, NOT THE SECURITY BOUNDARY. The boundary
 * is the per-origin ownership check in `record()` below. If guessing an id
 * were enough to use a handle, a handle would be a bearer capability --
 * exactly what the "Common shape" section forbids, and exactly why handles are not
 * transferable. A counter or a timestamp would still be refused by the
 * ownership check, but it would also hand an attacker a valid id to present,
 * and every layer above would then be one bug away from honouring it.
 */
function newHandleId (): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * One origin's handles, and the operations that touch only this table.
 *
 * See the file header for why this is a class rather than an interface plus
 * free functions: the methods below are the ownership-sensitive core that
 * HandleTable used to hold as #-private methods, kept together with the state
 * they mutate rather than split across a file boundary.
 */
export class OriginTable {
  readonly handles = new Map<string, HandleRecord>()
  /** grantId -> the ids it authorised. userSelected handles are in NO set here. */
  readonly byGrant = new Map<GrantId, Set<string>>()
  /**
   * pickId -> the ids it authorised. The `userSelected` mirror of `byGrant`
   * above, and the reason a picked handle is revocable at all: it holds no
   * GrantId, so `byGrant` structurally cannot reach it (that omission is the
   * "FileHandle" exception itself). `HandleTable.revokeUserSelected` is the
   * cascade that walks this index.
   */
  readonly byPickedPath = new Map<string, Set<string>>()
  /** Operations attributed to a grant rather than a handle: acquisitions in flight. */
  readonly grantOperations = new Map<GrantId, Set<PendingOperation>>()
  readonly recentlyClosed = new Map<string, EndedAs>()
  /**
   * Grants this origin held and no longer does.
   *
   * THE CASCADE IS NOT A ONE-SHOT SWEEP. Without this, an acquisition that
   * passed the policy check before the revoke and materialised after it -- the
   * ordinary connect path, which is exactly what OperationScope's 'grant' case
   * exists to describe -- registers a live handle under a withdrawn grant. The
   * permissions UI fires exactly one revoke, so nothing ever sweeps again.
   */
  readonly revokedGrants = new Set<GrantId>()
  /** A replaced grant -> the grant that replaced it and kept everything it authorised (./grant-replacement.ts). */
  readonly grantAliases = new Map<GrantId, GrantId>()
  /**
   * Set for the whole of dropOrigin, including while teardowns are still in
   * flight. Deleting the table synchronously and then awaiting was not enough:
   * a picker callback resolving one tick late simply built a NEW table for a
   * dead origin, and the fs.userSelected handle it registered survived the
   * session it is specified not to survive (the "FileHandle" section).
   */
  dropping = false
  inFlight = 0
  /** Live rows by budget, kept as they are made and unlinked: counting them on every acquisition grows with their number. */
  readonly #live = { sockets: 0, files: 0, identities: 0, webContexts: 0, embeds: 0, fetches: 0 }
  /** Operations waiting for an in-flight slot, oldest first (./in-flight.ts). */
  readonly slotWaiters: SlotWaiter[] = []

  /** The ownership check itself. See HandleTable.lookup. */
  record (handleId: string): HandleRecord {
    const record = this.handles.get(handleId)
    if (record?.ending === true) throw fail('revoked', 'the grant authorising this handle was withdrawn', handleId)
    if (record !== undefined) return record

    // EBADF so the shim hands Node code the errno it gets for an fd it closed.
    const ended = this.recentlyClosed.get(handleId)
    if (ended === 'revoked') throw fail('revoked', 'the grant authorising this handle was withdrawn', handleId)
    if (ended === 'closed') throw fail('closed', 'the handle is already closed', handleId, 'EBADF')
    throw fail('denied', NOT_YOURS, handleId)
  }

  /** Is this authorisation still one the origin may register against? */
  assertAcquirable (authorisedBy: Authorisation): void {
    if (this.dropping) {
      throw fail('revoked', 'the session holding this capability ended')
    }
    if (authorisedBy.by === 'grant' && this.revokedGrants.has(this.currentGrantFor(authorisedBy.grantId))) {
      throw fail('revoked', 'the grant authorising this handle was withdrawn')
    }
  }

  /** How many file handles this origin holds, for the pool every origin shares. */
  openFiles (): number {
    return this.#live.files
  }

  assertCapacity (kind: HandleKind, socketLimit: number = LIMITS.concurrentSockets, files: () => FileBound = () => UNDECLARED_FILES): void {
    const counts = this.#live

    // The app's own declared allowance when the caller knows it, the platform
    // ceiling otherwise -- never above the ceiling, which GrantLedger clamps
    // before the number ever reaches here.
    if (SOCKET_KINDS.has(kind) && counts.sockets >= socketLimit) {
      throw fail('limit', `origin holds ${String(socketLimit)} sockets`)
    }
    // Counted however the user authorised it: the userSelected exception is to
    // the revocation cascade, not to the limits. An open fd is an open fd.
    if (kind === 'file') {
      const { allowance, pool, everywhere } = files()
      if (counts.files >= allowance) throw fail('limit', `origin holds ${String(allowance)} file handles`, undefined, 'EMFILE')
      // Each open file is a descriptor in the browser's own process, so origins share a pool above what each is sure of.
      if (counts.files >= LIMITS.guaranteedFileHandles && everywhere() >= pool) {
        throw fail('limit', `every origin together holds the ${String(pool)} files the system gives the browser`, undefined, 'EMFILE')
      }
    }
    if (kind === 'identity' && counts.identities >= MAX_IDENTITY_HANDLES) {
      throw fail('limit', `origin holds ${String(MAX_IDENTITY_HANDLES)} identity handles`)
    }
    // ADR-0019's own budget, LIMITS.webContexts -- a flat platform ceiling,
    // not a manifest-declared allowance the way socketLimit is: an app never
    // declares how many contexts it wants, so there is nothing for a caller
    // to widen the way `socketLimit` can widen the socket cap.
    if (kind === 'webContext' && counts.webContexts >= LIMITS.webContexts) {
      throw fail('limit', `origin holds ${String(LIMITS.webContexts)} web contexts`)
    }
    // ADR-0039's own budget, the same flat ceiling shape as webContexts.
    if (kind === 'embed' && counts.embeds >= LIMITS.embeds) {
      throw fail('limit', `origin holds ${String(LIMITS.embeds)} embedded pages`)
    }
    // An orivon.fetch body. The same ceiling is what the broker's slots count, from the call rather than from the head.
    if (kind === 'fetch' && counts.fetches >= LIMITS.concurrentFetches) {
      throw fail('limit', `origin holds ${String(LIMITS.concurrentFetches)} open reads`)
    }
  }

  /** `grantId`, or the grant that replaced it and kept its handles. */
  currentGrantFor (grantId: GrantId): GrantId {
    return this.grantAliases.get(grantId) ?? grantId
  }

  insert (
    origin: string,
    kind: HandleKind,
    authorisedBy: Authorisation,
    parentId: string | null,
    destroy: DestroyResource,
    stillCovered?: (patterns: readonly Pattern[]) => boolean,
    stillRouted?: () => boolean
  ): HandleEntry {
    let id = newHandleId()
    // Astronomically unlikely at 128 bits, and free to rule out. An overwrite
    // here would orphan a live record: destroy never called, `closed` never
    // settling -- exactly the silent class this file exists to prevent.
    while (this.handles.has(id) || this.recentlyClosed.has(id)) id = newHandleId()

    let resolveClosed!: () => void
    let rejectClosed!: (error: OrivonError) => void
    const closed = new Promise<void>((resolve, reject) => {
      resolveClosed = () => { resolve() }
      rejectClosed = reject
    })
    // The app may never look at `closed`. An unhandled rejection on it would
    // take the broker down for a socket the user deliberately revoked, so it
    // is always handled here -- the app's own handler still sees it.
    void closed.catch((): void => {})

    // Copied, not retained. `authorisedBy` is the caller's object and indexes
    // `byGrant`/`byPickedPath`; a caller mutating it afterwards would
    // desynchronise the row from whichever revocation index has to find it.
    const authorisation: Authorisation = Object.freeze(
      authorisedBy.by === 'grant'
        ? { by: 'grant' as const, grantId: authorisedBy.grantId }
        : { by: 'userSelected' as const, pickId: authorisedBy.pickId }
    )

    const entry: HandleEntry = Object.freeze({ id, origin, kind, authorisedBy: authorisation, parentId, closed })
    // An acquisition that was in flight when its grant was replaced files
    // under the replacement, where a revoke can still reach it.
    const current: Authorisation = authorisation.by === 'grant'
      ? Object.freeze({ by: 'grant' as const, grantId: this.currentGrantFor(authorisation.grantId) })
      : authorisation
    const record: HandleRecord = {
      entry,
      authorisation: current,
      stillCovered,
      stillRouted,
      children: new Set(),
      operations: new Set(),
      ending: false,
      unlink: undefined,
      destroy,
      resolveClosed,
      rejectClosed
    }

    this.handles.set(id, record)
    this.#live[budgetOf(kind)] += 1
    if (current.by === 'grant') {
      const set = this.byGrant.get(current.grantId) ?? new Set<string>()
      set.add(id)
      this.byGrant.set(current.grantId, set)
    } else if (authorisation.by === 'userSelected') {
      const set = this.byPickedPath.get(authorisation.pickId) ?? new Set<string>()
      set.add(id)
      this.byPickedPath.set(authorisation.pickId, set)
    }
    return entry
  }

  /**
   * Unlinks a handle and everything derived from it, then tears the resources
   * down.
   *
   * The unlink pass and the promise rejections are SYNCHRONOUS, before any
   * destroy callback runs. That ordering is what makes revocation immediate:
   * the app is told the moment the cascade reaches it, however slow the real
   * teardown is, and the returned promise is only for a caller that wants to
   * know the resources are actually gone.
   *
   * `onFault` is a parameter rather than stored on this class -- OriginTable
   * has no reference back to the HandleTable that owns the callback.
   */
  closeTree (
    root: HandleRecord,
    reason: CloseReason,
    onFault: (fault: HandleTableFault) => void,
    failure?: OrivonError
  ): Promise<void> {
    const doomed: HandleRecord[] = []
    const stack: HandleRecord[] = [root]

    while (stack.length > 0) {
      const record = stack.pop()
      if (record === undefined) break
      // Deleting here is also the visited check: a socket reachable both
      // through its grant and through its parent is torn down once.
      if (!this.handles.delete(record.entry.id)) continue
      this.#live[budgetOf(record.entry.kind)] -= 1
      doomed.push(record)
      for (const childId of record.children) {
        const child = this.handles.get(childId)
        if (child !== undefined) stack.push(child)
      }
    }

    // Settles once a record's destroy has, for a listener that must not let go of the resource before it has flushed.
    const released = new Map<HandleRecord, { readonly promise: Promise<void>, readonly resolve: () => void }>()

    for (const record of doomed) {
      const { id, parentId } = record.entry
      let resolve!: () => void
      const promise = new Promise<void>((done) => { resolve = done })
      released.set(record, { promise, resolve })
      const authorisedBy = record.authorisation
      if (authorisedBy.by === 'grant') {
        const set = this.byGrant.get(authorisedBy.grantId)
        set?.delete(id)
        // Reclaimed here rather than left behind: an empty Set per grant id the
        // origin has ever held is a slow leak, not a bound.
        if (set !== undefined && set.size === 0) this.byGrant.delete(authorisedBy.grantId)
      } else {
        // Same reclaim rule, `byPickedPath`'s own copy of it.
        const set = this.byPickedPath.get(authorisedBy.pickId)
        set?.delete(id)
        if (set !== undefined && set.size === 0) this.byPickedPath.delete(authorisedBy.pickId)
      }
      if (parentId !== null) this.handles.get(parentId)?.children.delete(id)
      if (!this.recentlyClosed.has(id)) makeRoom(this.recentlyClosed, CLOSED_ID_MEMORY)
      this.recentlyClosed.set(id, endedAs(reason))

      const error = failure ?? (reason === 'closed'
        ? fail('closed', 'the handle was closed', id)
        : fail('revoked', 'the grant authorising this handle was withdrawn', id))
      for (const operation of Array.from(record.operations)) {
        cancelOperation(operation, error)
      }
      record.operations.clear()

      // `closed` settles now for anything the app did not ask for -- it must
      // not have to wait for an RST to be told the capability is gone. A clean
      // close settles after the teardown, so that resolving means the resource
      // really is released.
      if (reason !== 'closed') record.rejectClosed(error)

      // Fired HERE, not after the destroy below, because destroy is precisely
      // what a peer that stops reading can stall forever: the consumer would
      // never learn the handle is gone, and nothing else can reach it once it
      // has left these tables.
      //
      // Guarded, unlike cancelOperation above, and the difference is real: a
      // plain callback's throw IS catchable here, where an AbortSignal
      // listener's is not.
      const unlink = record.unlink
      record.unlink = undefined
      if (unlink !== undefined) {
        try {
          unlink(reason, reason === 'closed' ? undefined : error.code, promise)
        } catch (caught) {
          onFault({ origin: record.entry.origin, handleId: id, error: caught })
        }
      }
    }

    const teardowns = doomed.map(async (record) => {
      try {
        await record.destroy(reason)
        if (reason === 'closed') record.resolveClosed()
      } catch (error) {
        onFault({ origin: record.entry.origin, handleId: record.entry.id, error })
        // A handle already told why it died does not change its story because
        // the teardown itself also failed.
        if (reason === 'closed') {
          record.rejectClosed(fail('internal', 'the handle could not be released cleanly', record.entry.id))
        }
      } finally {
        released.get(record)?.resolve()
      }
    })

    return Promise.all(teardowns).then((): void => {})
  }

  grantOperationsFor (grantId: GrantId): Set<PendingOperation> {
    const existing = this.grantOperations.get(grantId)
    if (existing !== undefined) return existing

    const created = new Set<PendingOperation>()
    this.grantOperations.set(grantId, created)
    return created
  }

  /**
   * What this origin currently holds. Drives the permissions UI.
   *
   * Picks fields explicitly rather than spreading `#live`:
   * `webContexts` has no slot in `OriginCounts` -- nothing consumes
   * a public count of it yet (ADR-0019's seven security properties do not
   * ask for one) -- and a bare spread would carry it across silently,
   * invisible to this method's own declared return type.
   */
  counts (): OriginCounts {
    const live = this.#live
    return {
      sockets: live.sockets,
      files: live.files,
      identities: live.identities,
      handles: this.handles.size,
      inFlight: this.inFlight,
      grants: this.byGrant.size,
      revokedGrants: this.revokedGrants.size
    }
  }
}

/** Which of an origin's budgets a handle counts against. */
function budgetOf (kind: HandleKind): 'sockets' | 'files' | 'identities' | 'webContexts' | 'embeds' | 'fetches' {
  if (SOCKET_KINDS.has(kind)) return 'sockets'
  if (kind === 'file') return 'files'
  if (kind === 'webContext') return 'webContexts'
  if (kind === 'fetch') return 'fetches'
  return kind === 'embed' ? 'embeds' : 'identities'
}
