// What takes a grant, a pick or a whole origin away, and closes what each authorised: the revokes, dropOrigin
// and forgetOrigin of the broker. Split out of ./index.ts, which wires them over the state it holds.
// Each ledger write comes first and synchronously; the handle teardown that follows runs even when the write failed.

import type { CapabilityKind, Grant, GrantId } from '../contracts/index.js'
import { errnoOf, fail } from './errors.js'
import { createForgetOrigin } from './forget-origin.js'
import type { CodeGrantLedger } from './grants/code-grant-ledger.js'
import type { GrantLedger } from './grants/grant-ledger.js'
import type { GrantsChangeEmitter } from './grants/grant-events.js'
import type { PickedPath, PickedPathLedger } from './grants/picked-path-ledger.js'
import type { HandleTable } from './handles/handles.js'
import { parsePrincipal } from './policy/principal.js'

export interface TeardownDeps {
  readonly canonical: (origin: string) => string
  readonly ledger: GrantLedger
  readonly codeGrants: CodeGrantLedger
  readonly handleTable: HandleTable
  readonly pickedPaths: PickedPathLedger
  readonly embed: { readonly forgetScript: (key: string) => void }
  readonly grantsChanged: GrantsChangeEmitter
  readonly grants: (origin: string) => Promise<readonly Grant[]>
  readonly pickedPathsFor: (origin: string) => Promise<readonly PickedPath[]>
  readonly forgetPinnedManifest: (origin: string) => void
  /** Forgets that the origin's files were counted (./capabilities/fs.ts). */
  readonly forgetUsage: (origin: string) => void
}

export interface Teardown {
  readonly revoke: (origin: string, grantId: GrantId) => Promise<void>
  readonly revokePersisted: (origin: string, capability: CapabilityKind) => Promise<boolean>
  readonly revokeUserSelectedPath: (origin: string, pickId: string) => Promise<boolean>
  readonly dropOrigin: (origin: string) => Promise<void>
  readonly dropRerouted: () => Promise<void>
  readonly endIntegrationSockets: (match?: (principal: string) => boolean, cause?: 'route-moved') => Promise<void>
  readonly endVisit: (origin: string) => Promise<void>
  readonly forgetCodeGrants: (origin: string) => Promise<void>
  readonly forgetAllSiteCodeGrants: () => Promise<void>
  readonly forgetOrigin: (origin: string) => Promise<void>
}

/** The kinds that open or accept a socket, or resolve a name for one, and the pages an integration shows, which make requests of their own. */
const NETWORK_KINDS: readonly CapabilityKind[] = ['tcp.connect', 'https.connect', 'udp.send', 'tcp.listen.local', 'tcp.listen.network', 'udp.bind.local', 'udp.bind.network', 'web.embed']

export function createTeardown ({ canonical, ledger, codeGrants, handleTable, pickedPaths, embed, grantsChanged, grants, pickedPathsFor, forgetPinnedManifest, forgetUsage }: TeardownDeps): Teardown {
  /** Revokes by (origin, capability) so the settings list can revoke an app
   * that is not loaded. Mirrors `revoke`'s own canonicalisation, and returns
   * whether anything was removed rather than resolving silently either way. */
  async function revokePersisted (origin: string, capability: CapabilityKind): Promise<boolean> {
    const key = canonical(origin)
    // CAPTURED BEFORE THE DELETE, because after it `currentGrant` is undefined
    // and the id needed to tear down this grant's handles is gone with it.
    //
    // WITHOUT THIS CASCADE THE REVOKE BUTTON LIES. Dropping the capability from
    // the ledger only blocks FUTURE calls; a socket or listener the app already
    // holds lives in `handleTable`, whose ongoing reads and writes are scoped to
    // the HANDLE and never re-checked against the ledger. So a user could revoke
    // network access, see the row disappear, and leave the page reading from its
    // open socket indefinitely. `revoke` below does the same.
    const live = ledger.currentGrant(key, capability)
    let persistError: unknown
    let removed = false
    try {
      // Ledger first, synchronously, then the cascade -- the same ordering
      // `revoke` documents: a grants()/connect() call racing the teardown must
      // never observe a grant whose handles are already going away.
      removed = ledger.revokePersisted(key, capability)
    } catch (error) {
      persistError = error
    }
    // UNCONDITIONAL, exactly as in `revoke`: a disk failure must never be the
    // reason a revoked grant's handles are left running.
    if (live !== undefined) await handleTable.revoke(key, live.id)
    // web.embed's stored script string is not one of `handleTable`'s
    // handles, so its own revoke above never reaches it -- without this it
    // outlives the grant that justified storing it.
    if (live !== undefined && capability === 'web.embed') embed.forgetScript(key)
    // Before the throw below, same reasoning as the cascade above: a live
    // Settings page reads `app.grants()`, which is the in-memory ledger, so
    // it must hear about an in-memory change even when persisting it failed.
    if (removed || live !== undefined) grantsChanged.emit(key)
    if (persistError !== undefined) {
      throw fail('internal', 'the revocation could not be persisted', undefined, errnoOf(persistError))
    }
    return removed
  }

  /**
   * `revokePersisted`'s own picked-path counterpart -- see this method's
   * doc on `Broker.revokeUserSelectedPath` for why it goes through
   * `handleTable.revokeUserSelected` rather than `handleTable.revoke`: a
   * pick holds no GrantId for the ordinary cascade to find.
   *
   * `pickedPaths.revoke` first, synchronously, then the handle-table
   * cascade -- the same ordering `revokePersisted` documents: a
   * `pickedPaths()`/`userSelected()` call racing the teardown must never
   * observe a pick whose handle is already going away. UNCONDITIONAL and
   * thrown last, as there: a refused write leaves the pick gone from memory,
   * and its handles must close and listeners hear of it all the same.
   */
  async function revokeUserSelectedPath (origin: string, pickId: string): Promise<boolean> {
    const key = canonical(origin)
    let persistError: unknown
    let removed = false
    try {
      removed = pickedPaths.revoke(key, pickId)
    } catch (error) {
      persistError = error
    }
    await handleTable.revokeUserSelected(key, pickId)
    if (removed || persistError !== undefined) grantsChanged.emit(key)
    if (persistError !== undefined) throw fail('internal', 'the revocation could not be persisted', undefined, errnoOf(persistError))
    return removed
  }

  /**
   * Same deferred-throw shape as the broker's `grant`, for the same reason:
   * `GrantLedger.revoke` (A23) can throw when persisting the removal fails,
   * after applying it in memory, but `handleTable.revoke` below must still
   * run regardless -- a disk failure must never be the reason a REVOKED
   * grant's handles (an open socket, a listener) are left running. The
   * ledger's own OrivonError is thrown only after that teardown completes.
   */
  async function revoke (origin: string, grantId: GrantId): Promise<void> {
    const key = canonical(origin)
    // CAPTURED BEFORE THE DELETE, same reason as `revokePersisted`'s own
    // `live`: once `ledger.revoke` runs, nothing says which capability
    // `grantId` named, and clearing an embed script below needs to know it
    // WAS `web.embed`.
    const embedGrant = ledger.currentGrant(key, 'web.embed')
    let persistError: unknown
    try {
      // Ledger first, synchronously: a grants()/connect() call racing the
      // cascade must never observe a grant whose handles are already mid-
      // teardown. Mirrors HandleTable.revoke's own "tell the app before any
      // teardown runs" ordering, one layer up.
      ledger.revoke(key, grantId)
    } catch (error) {
      persistError = error
    }
    await handleTable.revoke(key, grantId)
    // `revokePersisted`'s own comment above -- the script string is not a handle.
    if (embedGrant?.id === grantId) embed.forgetScript(key)
    grantsChanged.emit(key)
    if (persistError !== undefined) throw fail('internal', 'the revocation could not be persisted', undefined, errnoOf(persistError))
  }

  /** See `Broker.dropOrigin`'s own doc. Nothing here touches the ledger:
   * unlike `revoke`, a session ending withdraws no grant, so what is
   * persisted on disk is untouched -- only the in-memory handles go. */
  async function dropOrigin (origin: string): Promise<void> {
    await handleTable.dropOrigin(canonical(origin))
  }

  /** See `Broker.dropRerouted`'s own doc. */
  async function dropRerouted (): Promise<void> {
    await handleTable.dropRerouted()
  }

  /** See `Broker.endVisit`'s own doc. Kept apart from `dropOrigin`: a route change closes handles while the page stays open. */
  async function endVisit (origin: string): Promise<void> {
    codeGrants.dropOrigin(canonical(origin))
  }

  /** See `Broker.forgetCodeGrants`'s own doc. */
  async function forgetCodeGrants (origin: string): Promise<void> {
    codeGrants.forgetOrigin(canonical(origin))
  }

  /** See `Broker.forgetAllSiteCodeGrants`'s own doc. */
  async function forgetAllSiteCodeGrants (): Promise<void> {
    codeGrants.forgetAllSites()
  }

  const forgetOrigin = createForgetOrigin({ canonical, grants, revokePersisted, pickedPaths: pickedPathsFor, revokeUserSelectedPath, handleTable, ledger, codeGrants, forgetPinnedManifest, forgetUsage, grantsChanged })
  /**
   * Ends every socket, listener, shown page and call in flight that an integration principal `match` accepts opened under a grant of a network kind (all of them
   * when omitted), `revoked`, and leaves the grants as they are. For a change under a live socket that no grant made: the route its traffic leaves by
   * moved, or the integration was turned off. A principal's next connect is served by its grant as before. A route that moved leaves a loopback listener
   * and what it accepted: no route carries them, and a page whose listener ends is without its port until its host starts again.
   */
  async function endIntegrationSockets (match: (principal: string) => boolean = () => true, cause?: 'route-moved'): Promise<void> {
    const ended: Array<Promise<void>> = []
    for (const key of handleTable.origins()) {
      if (parsePrincipal(key)?.kind !== 'integration' || !match(key)) continue
      for (const kind of NETWORK_KINDS) {
        if (cause === 'route-moved' && kind === 'tcp.listen.local') continue
        const live = ledger.currentGrant(key, kind)
        if (live === undefined) continue
        ended.push(handleTable.revoke(key, live.id))
        // `revoke` ends what the grant carried and remembers the id as spent; the grant stands, so its id is issued again for the next call.
        handleTable.grantIssued(key, live.id)
      }
    }
    await Promise.all(ended)
  }

  return { revoke, revokePersisted, revokeUserSelectedPath, dropOrigin, dropRerouted, endIntegrationSockets, endVisit, forgetCodeGrants, forgetAllSiteCodeGrants, forgetOrigin }
}
