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
// wiring is ./transport/ipc-subsystem.ts; if this file ever needs `electron`, it has
// crossed into that layer's job.
//
// THE FIRST JOB: hold the grant ledger per origin and consult IT, never the
// manifest, when checking a capability -- open-questions.md A18 decided the
// narrowing from "declared" to "granted" has to happen somewhere, and this
// is the only layer with both the manifest and the grant ledger in hand.
// See README.md's Design notes for this file's split history and the next seam.

import { createTeardown } from './assemble-teardown.js'
import type { PersistedApp } from './grants/ledger-storage.js'
import { HandleTable } from './handles/handles.js'
import { errnoOf, fail } from './errors.js'
import { GrantLedger } from './grants/grant-ledger.js'
import { CodeGrantLedger } from './grants/code-grant-ledger.js'
import { createGrantsChangeEmitter, forwardCodeGrantChanges } from './grants/grant-events.js'
import { socketAllowanceOf, socketUsageOf } from './socket-usage.js'
import { parsePrincipal, principalKey } from './policy/principal.js'
import { createReachProxyCheck } from './capabilities/reach-proxy.js'
import { widensAuthority } from './policy/update.js'
import { patternSetFromCapabilities } from './policy/manifest-patterns.js'
import { createListenerRegistry } from './capabilities/listener-registry.js'
import { createNetCapability } from './capabilities/net.js'
import { createIntegrationWays } from './system-proxy/integration-ways.js'
import { bindCheckOf, listenedByOthers } from './capabilities/net-bind-grant.js'
import { createIdCapability } from './capabilities/id.js'
import { createWebCapability } from './capabilities/web.js'
import { createEmbedCapability } from './capabilities/embed.js'
import { createSecretsCapability } from './capabilities/secrets.js'
import { createTrustCapability } from './capabilities/trust.js'
import { createBareCapability } from './capabilities/bare.js'
import { createFetchCapability } from './capabilities/fetch.js'
import { createUseCapability } from './capabilities/use.js'
import { MeterLedger } from './grants/meter-ledger.js'
import { createFsCapability } from './capabilities/fs.js'
import { createPickGuardCheck, createUserSelectedCapability } from './capabilities/user-selected.js'
import { createDeclinedConsentEntryPoints } from './capabilities/declined-consent.js'
import { PickedPathLedger } from './grants/picked-path-ledger.js'
import type { PickedPath } from './grants/picked-path-ledger.js'
import { LIMITS } from '../contracts/index.js'
import type {
  CapabilityKind,
  Grant,
  Manifest,
  Pattern
} from '../contracts/index.js'
import type { Broker, CreateBrokerOptions } from './broker-contracts.js'

export function createBroker (deps: CreateBrokerOptions): Broker {
  const handleTable = new HandleTable()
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
  // What each holder has used of a metered group today is kept apart from the grants and goes with them when a holder is forgotten.
  const meter = new MeterLedger({ storage: deps.meterStorage, now: deps.now })
  const codeGrants = new CodeGrantLedger({ storage: deps.codeGrantStorage, now: deps.now, onForget: (principal) => { meter.forget(principal) } })
  forwardCodeGrantChanges(codeGrants, grantsChanged)
  // A restored app's pinned, hash-verified manifest (`hydrateFromPinnedManifest`),
  // standing in until `registerApp` supplies a fresh one. Not written into
  // `ledger`: `GrantLedger.registerApp` would raise the version floor and
  // mark the grants hydrated, and the fresh manifest must still re-validate
  // the restored grants when it arrives. The ledger's manifest always wins.
  const pinnedManifests = new Map<string, Manifest>()
  function registeredManifest (key: string): Manifest | undefined {
    return ledger.manifestFor(key) ?? pinnedManifests.get(key)
  }

  /**
   * The key a grant, a handle table and the data kept for a holder are filed under, through the one definition of it
   * (policy/principal.ts's `principalKey`) -- the same one HandleTable's own `#key()` uses, because this ledger's map is a
   * SEPARATE table keyed on the same string and has to agree with it. `https://app.example:443` and `https://app.example` must
   * land on one grant record, not two with half the capabilities each. A site's key and an integration principal's
   * (`integration:<origin>#<declarationId>`) are the two keys: an extension id and an `internal:` caller never are.
   *
   * Reported as 'internal', matching errors.ts: this is a broker fault -- every caller is expected to have already derived a
   * real origin via `callerKeyFromSenderFrame` (T3), which refuses a frame that spells a principal, or to be main handing over
   * a principal it built -- never an app-visible denial.
   */
  function canonical (origin: string): string {
    const key = principalKey(origin)
    if (key === null) throw fail('internal', 'broker method called with a string that is not an origin or an integration principal')
    return key
  }

  /** The key `use`'s site doors take. An integration's code grants are written through the doors main alone opens (capabilities/use.ts), so a principal is refused here. */
  function siteCanonical (origin: string): string {
    if (parsePrincipal(origin)?.kind === 'integration') throw fail('internal', 'broker method called with a string that is not an origin')
    return canonical(origin)
  }

  // orivon.net's three entry points. Lifted to ./capabilities/net.ts once
  // `listen` pushed this file past Rule 2's 500 lines -- see that file's own
  // header, and README.md's design notes, for why the split lands here.
  const listeners = createListenerRegistry()
  // The UDP sockets each principal holds, kept beside the TCP listeners and apart from them: a port the system lets a TCP listener and a UDP socket share is one in each record.
  const udpSockets = createListenerRegistry()
  // A listener of Orivon's own (a route front, say) may come up on a port a page already listens on: that page's listener is ended when the browser next tells the broker (it does at each change
  // of the integration registry, not when the front opens), and one opened there later is refused. A declaration holds no port for a bind, so an integration installed or updated to declare one ends no listener.
  deps.heldPortsChanged?.(() => { listeners.endWhere((origin, port) => bindCheckOf(deps)?.(port, origin) === true) })
  // One for the broker, whichever host a connection is for: what an integration has open, and the sign-ins to the system's proxy, end together when that proxy moves.
  const ways = deps.systemProxy === undefined ? undefined : createIntegrationWays({ system: deps.systemProxy, resolve: deps.resolve, resolveLookup: deps.resolveLookup })
  const net = createNetCapability({ deps, handleTable, ledger, canonical, listeners, udpSockets, ways, socketAllowance: socketAllowanceSync })
  /**
   * `net` for a host that has its own route and loopback rule: the same grants, handles, allowance and listeners, so nothing but where its connections leave
   * differs. A host on a route has no test stand-in either: a test's server is reached by the route the host is on, never by a direct loopback dial around it.
   */
  const netOn = (on: Pick<CreateBrokerOptions, 'routeFor' | 'loopbackGate' | 'checkResolvedAnswers' | 'ownAddress' | 'answerRefused'>): Broker['net'] => {
    const { testServer: _direct, ...routable } = deps
    const base = on.routeFor === undefined ? deps : { ...routable, routeFor: on.routeFor }
    return createNetCapability({
      deps: { ...base, ...(on.loopbackGate === undefined ? {} : { loopbackGate: on.loopbackGate }), ...(on.checkResolvedAnswers === undefined ? {} : { checkResolvedAnswers: on.checkResolvedAnswers }), ...(on.ownAddress === undefined ? {} : { ownAddress: on.ownAddress }), ...(on.answerRefused === undefined ? {} : { answerRefused: on.answerRefused }) },
      handleTable,
      ledger,
      canonical,
      listeners,
      udpSockets,
      ways,
      socketAllowance: socketAllowanceSync
    })
  }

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
  // `grant` below and ./assemble-teardown.ts's `revoke`/`revokePersisted` already cascade to every other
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
  // orivon.fetch's grant check, the count of reads open at once and the handle that ends a body (./capabilities/fetch.ts).
  const fetch = createFetchCapability({ handleTable, ledger, canonical, limits: LIMITS })
  const use = createUseCapability({ ledger: codeGrants, standards: deps.standards, standardSwitch: deps.standardSwitch, now: deps.now, canonical: siteCanonical, meter })
  const bare = createBareCapability({ handleTable, ledger, canonical, host: () => deps.bareHost?.() })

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
  const fs = { ...createFsCapability({ deps, handleTable, ledger, canonical }), ...createUserSelectedCapability({ deps, handleTable, ledger, pickedPaths, canonical, pickGuardCheck, notifyGrantsChanged: grantsChanged.emit }) }

  async function manifest (origin: string): Promise<Manifest> {
    const found = registeredManifest(canonical(origin))
    // An origin with no registered manifest, as an ordinary tab's is, rejects
    // 'internal' for want of a code of its own: src/contracts/errors.ts marks
    // this case provisional.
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
    // An integration's principal keys the ledger but is never an app of the lists these origins feed.
    return [...new Set([...ledger.registeredOrigins(), ...pinnedManifests.keys()])].filter((key) => parsePrincipal(key)?.kind !== 'integration')
  }

  /** Every site a grant of the browser names: persisted apps, registered origins and the sites that hold a code grant, once each. A code-grant store that cannot be listed leaves out the sites only it holds. */
  function grantedSitesSync (): readonly string[] {
    return [...new Set([...ledger.persistedApps().map((app) => app.origin), ...registeredOriginsSync(), ...codeGrants.sitePrincipals()])]
  }

  /** Display only -- see Broker.app.persistedAppsSync and A137. No canonicalisation
   * needed or wanted: these origins come back from storage having already been
   * checked to re-hash to their own directory, and nothing here authorises. */
  function persistedAppsSync (): readonly PersistedApp[] {
    return ledger.persistedApps()
  }

  function isRegisteredSync (origin: string): boolean {
    const key = principalKey(origin)
    if (key === null) return false
    return registeredManifest(key) !== undefined
  }

  function hasGrantsSync (origin: string): boolean {
    const key = principalKey(origin)
    if (key === null) return false
    return ledger.grantsFor(key).length > 0
  }

  function grantedPatternsSync (origin: string, capability: CapabilityKind): readonly Pattern[] | undefined {
    const key = principalKey(origin)
    return key === null ? undefined : ledger.currentGrant(key, capability)?.patterns
  }

  const heldSync = (origin: string, capability: CapabilityKind): boolean => grantedPatternsSync(origin, capability) !== undefined

  function declaresSync (origin: string, capability: CapabilityKind): boolean {
    const key = principalKey(origin)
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
   * ordering ./assemble-teardown.ts's `revokePersisted`/`revoke` and `grant` below already use: a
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
    // ./assemble-teardown.ts's `revokePersisted`: emitted before the throw below, since the grant
    // already took effect in `ledger` regardless of whether it persisted.
    grantsChanged.emit(key)
    if (persistError !== undefined) throw fail('internal', 'the grant could not be persisted', undefined, errnoOf(persistError))
    return record
  }

  const { revoke, revokePersisted, revokeUserSelectedPath, dropOrigin, dropRerouted, endIntegrationSockets, endVisit, forgetCodeGrants, forgetAllSiteCodeGrants, forgetOrigin } = createTeardown({ canonical, ledger, codeGrants, handleTable, pickedPaths, embed, grantsChanged, grants, pickedPathsFor, forgetPinnedManifest: (key) => { pinnedManifests.delete(key) } })
  return {
    app: { manifest, grants, isRegisteredSync, hasGrantsSync, heldSync, declaresSync, grantedPatternsSync, registeredOriginsSync, grantedSitesSync, persistedAppsSync, hydrateFromPinnedManifest, pickedPaths: pickedPathsFor, socketAllowanceSync, socketUsageSync: (origin) => socketUsageOf(handleTable, origin, socketAllowanceSync(origin)), reachBypassesProxy: createReachProxyCheck(deps), tlsListenersSync: (origin) => listeners.secureOf(origin), integrationListenPortsSync: () => listeners.portsOf((key) => parsePrincipal(key)?.kind === 'integration'), listenPortsSync: (principal) => listeners.portsOf((key) => key === principal), listenedPortsSync: () => listeners.portsOf(() => true), listenedByOthersSync: (principal) => listenedByOthers(listeners, principal), boundByOthersSync: (principal) => listenedByOthers(udpSockets, principal), onListenersChanged: listeners.onChange },
    net,
    netOn,
    id,
    web,
    embed,
    secrets,
    trust,
    bare,
    fetch,
    use,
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
    dropRerouted,
    revokeIntegrations: endIntegrationSockets,
    endVisit,
    forgetCodeGrants,
    forgetAllSiteCodeGrants,
    integrationPrincipalsWithKinds: async () => ledger.integrationPrincipals()
  }
}
