// The capability broker. Everything under ./policy/ is a decision function;
// this file is what MAKES the decisions and HOLDS the state -- the piece
// structural decision of the broker. GrantLedger (the per-origin state -- manifest and grants, kept
// apart on purpose) lives in ./grants/grant-ledger.ts; this file keeps the
// dependency shape and the five capability entry points that consult it.
//
// `createBroker({ dial, resolve, now, fs, keychain })` -- EXACTLY that shape.
// It is fixed on purpose (policy/README.md): every capability
// test then runs against stubs, with no Electron and no network, which is
// what makes the six security-critical unit tests in
// docs/development/testing.md cheap enough to actually exist. Do not widen
// it -- a dependency this function reaches for itself is a dependency no
// stub can intercept.
//
// NO ELECTRON, NO IPC, NO MessagePortMain -- this file is constructible and
// fully testable in a plain Node test with stub dependencies. The real IPC
// wiring is ./transport/ipc.ts; if this file ever needs `electron`, it has
// crossed into that layer's job.
//
// THE FIRST JOB: hold the grant ledger per origin and consult IT, never the
// manifest, when checking a capability -- open-questions.md A18 decided the
// narrowing from "declared" to "granted" has to happen somewhere, and this
// is the only layer with both the manifest and the grant ledger in hand.
// See README.md's Design notes for this file's split history and the next seam.

import { createForgetOrigin } from './forget-origin.js'
import type { PersistedApp } from './grants/ledger-storage.js'
import { HandleTable } from './handles/handles.js'
import { errnoOf, fail } from './errors.js'
import { GrantLedger } from './grants/grant-ledger.js'
import { createGrantsChangeEmitter } from './grants/grant-events.js'
import { filePoolFrom } from './handles/file-pool.js'
import { resourceAllowance } from './policy/resource-pattern.js'
import { socketAllowanceOf, socketUsageOf } from './socket-usage.js'
import { canonical } from './canonical-origin.js'
import { isolationKeyFromUrl } from './policy/origin.js'
import { createReachProxyCheck } from './capabilities/reach-proxy.js'
import { widensAuthority } from './policy/update.js'
import { patternSetFromCapabilities } from './policy/manifest-patterns.js'
import { createListenerRegistry } from './capabilities/listener-registry.js'
import { createNetCapability } from './capabilities/net.js'
import { createIdCapability } from './capabilities/id.js'
import { createWebCapability } from './capabilities/web.js'
import { createEmbedCapability } from './capabilities/embed.js'
import { createSecretsCapability } from './capabilities/secrets.js'
import { createTrustCapability } from './capabilities/trust.js'
import { createFsCapability } from './capabilities/fs.js'
import { createFsBooks } from './capabilities/fs-books.js'
import { createPickGuardCheck, createUserSelectedCapability } from './capabilities/user-selected.js'
import { createDeclinedConsentEntryPoints } from './capabilities/declined-consent.js'
import { PickedPathLedger } from './grants/picked-path-ledger.js'
import type { PickedPath } from './grants/picked-path-ledger.js'
import type {
  CapabilityKind,
  Grant,
  GrantId,
  Manifest,
  Pattern
} from '../contracts/index.js'
import type { Broker, CreateBrokerOptions } from './broker-contracts.js'

export function createBroker (deps: CreateBrokerOptions): Broker {
  const handleTable = new HandleTable({
    filePool: filePoolFrom(deps.fs.descriptorLimit),
    openFileAllowance: (origin) => resourceAllowance(grantedPatternsSync(origin, 'resources'), 'openFiles')
  })
  const ledger = new GrantLedger(deps.ledgerStorage)
  // The picked-path state D-0007 needs, kept apart from `ledger` the same
  // way `ledger` itself is kept apart from `handleTable` -- see
  // ./grants/picked-path-ledger.ts's own header for why a pick is not a
  // Grant and does not belong inside GrantLedger (which has no line budget
  // left to grow a third concern into, A184's own landing having brought it
  // to exactly 500).
  // The picker guard, built once here and shared (Rule 3) with
  // `PickedPathLedger` below -- see `createPickGuardCheck`'s own doc.
  const pickGuardCheck = createPickGuardCheck(deps)
  const pickedPaths = new PickedPathLedger(deps.ledgerStorage, pickGuardCheck)
  // The Settings Apps list's live-update source (grant-events.ts's own
  // header): every one of this file's four mutators below emits on it.
  const grantsChanged = createGrantsChangeEmitter()
  // A restored app's pinned, hash-verified manifest (`hydrateFromPinnedManifest`),
  // standing in until `registerApp` supplies a fresh one. Not written into
  // `ledger`: `GrantLedger.registerApp` would raise the version floor and
  // mark the grants hydrated, and the fresh manifest must still re-validate
  // the restored grants when it arrives. The ledger's manifest always wins.
  const pinnedManifests = new Map<string, Manifest>()
  function registeredManifest (key: string): Manifest | undefined {
    return ledger.manifestFor(key) ?? pinnedManifests.get(key)
  }

  // orivon.net's three entry points. Lifted to ./capabilities/net.ts once
  // `listen` pushed this file past Rule 2's 500 lines -- see that file's own
  // header, and README.md's design notes, for why the split lands here.
  const listeners = createListenerRegistry()
  const net = createNetCapability({ deps, handleTable, ledger, canonical, listeners, onGrantsChanged: grantsChanged.onChange, socketAllowance: socketAllowanceSync })

  // orivon.id's two entry points (publicKey, sign) -- built alongside
  // capabilities/net.ts from the start rather than inlined here first, for
  // the same Rule 2 reason: this file was already 264 lines before `id`.
  // `registeredManifest` (this file's own `canonical`-keyed lookup, above)
  // is what an id grant's EMPTY patterns check against -- see
  // capabilities/id.ts's own doc on `requireGrantedCurve` for why.
  const id = createIdCapability({ deps, ledger, canonical, manifestFor: registeredManifest })

  // orivon.web's three entry points (ADR-0019) -- built the same shape as
  // `id` above, over the SAME `handleTable`/`ledger`/`canonical` every other
  // capability shares, so a web.context grant's revocation reaches
  // `handleTable.revoke` the identical, already-wired way this file's own
  // `grant`/`revoke`/`revokePersisted` below already cascade to every other
  // capability's live handles -- see ./capabilities/web.ts's own header.
  const web = createWebCapability({ deps, handleTable, ledger, canonical })

  // web.embed's broker half (ADR-0039): a shown page is a handle of kind
  // 'embed' under the grant, so the same `handleTable.revoke` cascade
  // closes it -- see ./capabilities/embed.ts's own header.
  const embed = createEmbedCapability({ handleTable, ledger, canonical, listeners })

  // orivon.secrets's three entry points (ADR-0033) -- built the same shape
  // as `id` above, over the seed `deps.keychain` already provides for it,
  // under a distinct derivation path (./policy/secret-seal.ts).
  const secrets = createSecretsCapability({ deps, ledger, canonical })
  const trust = createTrustCapability({ ledger, canonical })

  // orivon.fs's eight entry points -- readFile, writeFile, confineSync
  // (ADR-0016) plus mkdir/readdir/stat/rm/rename. Lifted to
  // ./capabilities/fs.ts for the same Rule 2 reason net/id were: see that
  // file's own header for the confinement guarantee every one of them shares.
  //
  // userSelected joins the same `fs` object from a SEPARATE factory
  // (./capabilities/user-selected.ts) rather than growing inside
  // capabilities/fs.ts -- it is authorised by the picker choice, not by the
  // `fs` grant every other method here checks, and that difference is
  // structural (handles.ts's "FileHandle" exception), not cosmetic.
  const books = createFsBooks()
  const { forgetUsage, ...ownFs } = createFsCapability({ deps, handleTable, ledger, books, canonical })
  const fs = { ...ownFs, ...createUserSelectedCapability({ deps, handleTable, manifestFor: registeredManifest, ledger, books, pickedPaths, canonical, pickGuardCheck, notifyGrantsChanged: grantsChanged.emit }) }

  async function manifest (origin: string): Promise<Manifest> {
    const found = registeredManifest(canonical(origin))
    // A broker fault, not a denial: every real caller registers a manifest
    // before wiring an origin's IPC at all (see Broker.registerApp's doc).
    // An app asking its own broker "what is my manifest" and getting nothing
    // back means something upstream never registered it.
    if (found === undefined) throw fail('internal', 'no manifest registered for this origin')
    return found
  }

  async function grants (origin: string): Promise<readonly Grant[]> {
    return ledger.grantsFor(canonical(origin))
  }

  /** D-0007's other half of the settings surface -- see `Broker.app.pickedPaths`'s own doc. */
  async function pickedPathsFor (origin: string): Promise<readonly PickedPath[]> {
    return pickedPaths.listFor(canonical(origin))
  }

  /**
   * SYNCHRONOUS, unlike every other `app.*` method -- `main.ts`'s tab
   * construction (`src/main/tabs.ts`) runs in the SAME process as this
   * broker, with no IPC round trip to await, and needs an answer before
   * `WebContentsView` construction so it can hand a fixed, preload-readable
   * flag over via `webPreferences.additionalArguments` (the same mechanism
   * `newtab.ts` already uses for its own dashboard-URL check). `confineSync`
   * (`./capabilities/fs.ts`) is the precedent for a synchronous sibling of an
   * already-async method answering the same in-memory ledger state.
   *
   * Reads `registeredManifest`, exactly what the async `manifest` above
   * does before it throws -- "registered" means exactly "has a manifest",
   * fresh or pinned, nothing more (a registered app may still hold zero grants).
   * Never throws: an invalid origin string is simply "not registered",
   * because the caller here is UI plumbing deciding whether to route
   * `fetch()`, not a capability check standing between an app and a
   * resource -- a wrong answer costs a preload's own async fallback path,
   * never a security boundary.
   */
  function registeredOriginsSync (): readonly string[] {
    return [...new Set([...ledger.registeredOrigins(), ...pinnedManifests.keys()])]
  }

  /** Display only -- see Broker.app.persistedAppsSync and A137. No canonicalisation
   * needed or wanted: these origins come back from storage having already been
   * checked to re-hash to their own directory, and nothing here authorises. */
  function persistedAppsSync (): readonly PersistedApp[] {
    return ledger.persistedApps()
  }

  function isRegisteredSync (origin: string): boolean {
    const key = isolationKeyFromUrl(origin)
    if (key === null) return false
    return registeredManifest(key) !== undefined
  }

  function hasGrantsSync (origin: string): boolean {
    const key = isolationKeyFromUrl(origin)
    if (key === null) return false
    return ledger.grantsFor(key).length > 0
  }

  function grantedPatternsSync (origin: string, capability: CapabilityKind): readonly Pattern[] | undefined {
    const key = isolationKeyFromUrl(origin)
    return key === null ? undefined : ledger.currentGrant(key, capability)?.patterns
  }

  const heldSync = (origin: string, capability: CapabilityKind): boolean => grantedPatternsSync(origin, capability) !== undefined

  function declaresSync (origin: string, capability: CapabilityKind): boolean {
    const key = isolationKeyFromUrl(origin)
    if (key === null) return false
    const manifest = registeredManifest(key)
    // Not registered yet: the disk keeps no manifest, so an app on record is left to its grant, never asked as a website.
    return heldSync(origin, capability) || (manifest === undefined ? ledger.hasPersistedRecord(key) : patternSetFromCapabilities(manifest.capabilities)[capability] !== undefined)
  }

  /** A200: `Broker.app.socketAllowanceSync`, ./socket-usage.ts's `socketAllowanceOf`. */
  function socketAllowanceSync (origin: string): number {
    return socketAllowanceOf(ledger, pinnedManifests, origin)
  }

  /**
   * Re-throws the version-floor write failure (the one thing
   * `GrantLedger.registerApp` throws) rather than swallowing it, but as an
   * OrivonError: `canonical` above already rejects with one, and one method
   * must not reject with two shapes. NOT `mapIoError` -- the floor already
   * rose in memory, so 'denied'/'limit' would misreport a broker fault as
   * the registration being refused. Fresh message, errno kept as
   * `platformCode`, for `mapIoError`'s own path-leak reason.
   *
   * `ledger.hydrateGrantsOnFirstRegistration` runs BEFORE the try/catch,
   * deliberately -- it is what `ledger.registerApp` itself calls internally
   * for the same first-registration branch (grant-ledger.ts), so calling it
   * again here first, then letting `ledger.registerApp` find the flag
   * already set, costs nothing and is what lets this method see the
   * `SupersededGrant`s a hydration pass replaced (A168) independent of
   * whether the floor write below throws. UNCONDITIONAL cascade, same
   * ordering `revokePersisted`/`grant`/`revoke` below already use: a
   * version-floor write failure must never be the reason a
   * hydration-superseded grant's handles are left running.
   */
  async function registerApp (origin: string, appManifest: Manifest): Promise<void> {
    const key = canonical(origin)
    const superseded = ledger.hydrateGrantsOnFirstRegistration(key, appManifest)
    let persistError: unknown
    try {
      ledger.registerApp(key, appManifest)
    } catch (error) {
      persistError = error
    }
    for (const { grantId } of superseded) await handleTable.revoke(key, grantId)
    if (superseded.length > 0) grantsChanged.emit(key)
    if (persistError !== undefined) {
      throw fail('internal', 'the version floor could not be persisted', undefined, errnoOf(persistError))
    }
  }

  /**
   * A158's early-hydration seam -- see `Broker.app.hydrateFromPinnedManifest`'s
   * own doc for the caller contract. No try/catch around the ledger call,
   * unlike `registerApp` above: `GrantLedger.hydrateFromPinnedManifest`
   * performs no write of its own (it only reads persisted grants, the same
   * as `hydrateGrants` already does unguarded inside `registerApp`'s own
   * hydration branch), so there is no write failure here to translate.
   *
   * Cascades whatever `SupersededGrant`s this hydration pass reports through
   * `handleTable.revoke`, same as `registerApp` above (A168) -- ordinarily
   * empty here, since nothing has usually granted this origin anything yet
   * this session, but this seam can run twice for the same origin
   * (idempotent) and a defensive caller order is cheaper than a special case.
   *
   * Also registers `manifest` as this origin's manifest (`pinnedManifests`
   * above) until `registerApp` runs, without touching the version floor.
   */
  async function hydrateFromPinnedManifest (origin: string, manifest: Manifest): Promise<void> {
    const key = canonical(origin)
    const superseded = ledger.hydrateFromPinnedManifest(key, manifest)
    pinnedManifests.set(key, manifest)
    for (const { grantId } of superseded) await handleTable.revoke(key, grantId)
    if (superseded.length > 0) grantsChanged.emit(key)
  }

  async function versionFloorFor (origin: string): Promise<string> {
    return ledger.versionFloorFor(canonical(origin))
  }

  async function rollbackAcknowledgedVersionFor (origin: string): Promise<string | undefined> {
    return ledger.rollbackAcknowledgedVersionFor(canonical(origin))
  }

  /**
   * Same shape as `registerApp`'s own rethrow above, and for the same
   * reason: `canonical` already rejects with an OrivonError, so this method
   * must not reject with a second, raw shape when `GrantLedger.
   * acknowledgeRollback`'s write fails. The version has already been raised
   * in memory by the time this can throw -- see that method's own doc -- so
   * 'internal' reports a broker fault, never a denial of the acknowledgement
   * itself.
   */
  async function acknowledgeRollback (origin: string, version: string): Promise<void> {
    const key = canonical(origin)
    try {
      ledger.acknowledgeRollback(key, version)
    } catch (error) {
      throw fail('internal', 'the rollback acknowledgement could not be persisted', undefined, errnoOf(error))
    }
  }

  // The advisory decline-tracking surface (A145) -- see
  // ./capabilities/declined-consent.ts's own header for why these three are
  // genuinely never-rejecting, unlike every other method in this file that
  // calls `canonical()` unguarded.
  const { declinedCapabilitiesFor, recordDeclinedConsent, clearDeclinedConsent } = createDeclinedConsentEntryPoints(ledger, canonical)

  /**
   * `GrantLedger.grant` (A23) can throw when persisting the new grant set
   * fails, AFTER its in-memory mutation has already landed (that method's own
   * doc). The handle-table bookkeeping below -- clearing this id's tombstone,
   * revoking whatever this grant replaced -- must run REGARDLESS of that
   * persistence outcome: it is what keeps `HandleTable` in step with the
   * ledger's own in-memory truth, and a disk failure must never be the reason
   * a superseded grant's handles are left running past the ledger's own
   * decision to drop them (see the interface doc on `grant`). So the write is
   * attempted, its outcome remembered, the handle-table work always
   * performed, and only THEN, if the write failed, is the OrivonError thrown
   * -- same rethrow shape `registerApp`/`acknowledgeRollback` use, just
   * deferred past this method's own required side effects.
   */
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
    // open socket indefinitely. `revoke` above has always done this; this method
    // shipped without it and an adversarial review of the PR caught it.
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
   * observe a pick whose handle is already going away. UNCONDITIONAL,
   * exactly as `revokePersisted`: a write the disk refuses must never leave
   * the pick's handles open, so its error is thrown only after them.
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
    // The pick is gone from memory either way, which is what a settings page reads.
    if (removed || persistError !== undefined) grantsChanged.emit(key)
    if (persistError !== undefined) {
      throw fail('internal', 'the revocation could not be persisted', undefined, errnoOf(persistError))
    }
    return removed
  }

  async function grant (origin: string, capability: CapabilityKind, patterns: readonly Pattern[]): Promise<Grant> {
    const key = canonical(origin)
    // Captured BEFORE the call below: GrantLedger.grant's own Map.set already
    // drops this from the ledger, so this is the only chance to learn it.
    const replaced = ledger.currentGrant(key, capability)
    let persistError: unknown
    try {
      ledger.grant(key, capability, patterns, deps.now())
    } catch (error) {
      persistError = error
    }
    // Re-read rather than trust the (possibly-thrown-away) return value: the
    // mutation above lands unconditionally even when the try/catch caught a
    // persistence failure, so the ledger's own map is the source of truth.
    const record = ledger.currentGrant(key, capability)
    if (record === undefined) throw fail('internal', 'the grant did not take effect')
    // Clears a stale revoked-tombstone under THIS id. A freshly minted id
    // makes this a no-op today, but the handle table is correct either way,
    // and open-questions.md A21 says the ledger must call it regardless of
    // how GrantId reuse across a revoke-then-re-grant is eventually decided.
    handleTable.grantIssued(key, record.id)
    // The superseded grant's handles, before returning, or they stay live
    // forever (see the interface doc on `grant`). Only those the new
    // patterns no longer cover are revoked: widening a grant must not reset
    // connections it still authorises.
    if (replaced !== undefined) {
      const coversAll = !widensAuthority({ [capability]: record.patterns }, { [capability]: replaced.patterns })
      await handleTable.replaceGrant(key, replaced.id, record.id, record.patterns, coversAll)
    }
    // Same "in-memory is what a live page reads" reasoning as
    // revokePersisted above: emitted before the throw below, since the grant
    // already took effect in `ledger` regardless of whether it persisted.
    grantsChanged.emit(key)
    if (persistError !== undefined) throw fail('internal', 'the grant could not be persisted', undefined, errnoOf(persistError))
    return record
  }

  /**
   * Same deferred-throw shape as `grant` above, for the same reason:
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

  async function dropRerouted (): Promise<void> {
    await handleTable.dropRerouted()
  }

  const forgetOrigin = createForgetOrigin({ canonical, grants, revokePersisted, pickedPaths: pickedPathsFor, revokeUserSelectedPath, handleTable, ledger, forgetUsage, grantsChanged })
  return {
    app: { manifest, grants, isRegisteredSync, hasGrantsSync, heldSync, declaresSync, grantedPatternsSync, registeredOriginsSync, persistedAppsSync, hydrateFromPinnedManifest, pickedPaths: pickedPathsFor, socketAllowanceSync, socketUsageSync: (origin) => socketUsageOf(handleTable, origin, socketAllowanceSync(origin)), reachBypassesProxy: createReachProxyCheck(deps), ownsLoopbackPort: (port) => deps.ownLoopbackPort?.(port) === true, tlsListenersSync: (origin) => listeners.secureOf(origin) },
    net,
    id,
    web,
    embed,
    secrets,
    trust,
    fs,
    registerApp,
    forgetOrigin,
    versionFloorFor,
    rollbackAcknowledgedVersionFor,
    acknowledgeRollback,
    declinedCapabilitiesFor,
    recordDeclinedConsent,
    clearDeclinedConsent,
    grant,
    revoke,
    revokePersisted,
    revokeUserSelectedPath,
    onGrantsChanged: grantsChanged.onChange,
    dropOrigin,
    dropRerouted
  }
}
