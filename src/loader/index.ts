// The app loader's fetch-and-cache path: createLoader({fetch, storage, now})
// mirrors how src/broker/index.ts builds createBroker -- injected effects,
// no Electron import, unit-testable against stubs. This file is the
// orchestration only; fetching+hashing+entry-checking is fetch/bundle.ts,
// the Manifest.capabilities -> PatternSet mapping is ../broker/policy/manifest-patterns.ts, and
// the storage seam is storage.ts. See src/loader/README.md.
//
// THE SEVEN OUTCOMES: `installed` (TOFU, a `silent` decideUpdate() verdict,
// or an ALREADY-ACKNOWLEDGED rollback -- all three mean "ready to run,
// nothing new to ask the user"), `needs-reconsent`, `needs-capability-
// prompt`, `needs-rollback-choice`, `rejected`, `up-to-date` (checked
// too recently to check again), and `update-available` (a moved name at an installed app: only
// the new manifest was fetched, see name-update.ts). Showing UI for the three prompts, or
// wiring the broker's grant prompt, is explicitly out of scope here
// (src/loader/README.md) -- this function returns the verdict and stops.
//
// CRITERION 4: decideUpdate() is called with `context.grantedPatterns` --
// what the grant ledger actually holds -- NEVER `manifest.capabilities`.
// This codebase has a filed history of exactly that mistake (A18, A27).
// `context` is supplied by the caller because the grant ledger lives in
// src/broker/, which this file does not read; see LoadContext below.

import type { CapabilityKind, Manifest } from '../contracts/index.js'
import type { BundleTree } from '../broker/policy/bundle-hash.js'
import type { Resolver } from '../broker/policy/connect.js'
import { contentCid, parsePinRecord } from '../broker/policy/pin.js'
import type { ContentAddress, ContentRead, PinRecord } from '../broker/policy/pin.js'
import type { PatternSet } from '../broker/policy/update.js'
import { fetchBundle } from './fetch/bundle.js'
import { librariesForKept } from './library-modules.js'
import type { LibrarySource } from './library-modules.js'
import type { Fetch, StagedAsset } from './fetch/bundle.js'
import { installAndNotify } from './cache/install.js'
import { parseDdocDeclaration } from './ddoc-declaration.js'
import type { DdocDeclaration } from './ddoc-declaration.js'
import { clearStagingOf } from './cache/storage.js'
import type { LoaderStorage } from './cache/storage.js'
import { originFromUrl } from '../broker/policy/origin.js'
import { checkRecord, checkedRecently, loadCheckRecord, pinnedManifestLeaf, saveCheckRecord, validatorsForPin } from './fetch/update-check.js'
import type { LoadInstalled, LoadRejected, LoadResult } from './load-result.js'
import { pinnedToRoot } from './fetch/content-root.js'
import { rememberingManifestReader } from './fetch/manifest-at-root.js'
import { createNameUpdates } from './name-update.js'
import { createFirstVisit } from './first-visit.js'
import type { FirstVisitApi } from './first-visit.js'
import type { LiveBundle } from './serve/live-serve.js'
import type { AppUpdateApi } from './name-update.js'
import { readQuietOffers, writeQuietOffer } from './update-offer.js'
import { decideAndRoute, pinnedManifest } from './update-route.js'

export type { Fetch, FetchResponse } from './fetch/bundle.js'
export type { FirstBundle, FirstDeclaration, FirstManifest, FirstManifestApp } from './first-visit.js'
export type { PendingConsent } from './pending-consent.js'
export type { IntegrationsChanged, IntegrationWidening, LoadInstalled, LoadNeedsCapabilityPrompt, LoadNeedsReconsent, LoadNeedsRollbackChoice, LoadRejected, LoadResult, LoadUpToDate, LoadUpdateAvailable } from './load-result.js'
export type { LoaderStorage } from './cache/storage.js'
export { appRootDirectoryName } from './cache/storage.js'

export interface CreateLoaderOptions {
  readonly fetch: Fetch
  readonly storage: LoaderStorage
  /** Clock, read once per install/refetch (`PinRecord.pinnedAt`). Injected so a test can freeze it -- matches createBroker's own `now`. */
  readonly now: () => number
  /**
   * T12/A46: resolves the install origin's hostname before
   * fetchBundle.ts's first network request -- see that file's own
   * `ensurePublicUnicastOrigin` for why this belongs there, not here. Same
   * `Resolver` shape `policy/connect.ts` already defines; no second type for
   * one idea (Rule 3). The real implementation wired in
   * (`electron/resolve.ts`'s `electronResolveHost`) is deliberately NOT the
   * broker's own node:dns-based one -- see that file's header for why the
   * loader needs Chromium's own resolver instead.
   */
  readonly resolve: Resolver
  /**
   * Called after a bundle is actually persisted (TOFU, `silent`, or
   * `rollback-notice` -- every path that reaches `installOrReject` below),
   * never on `rejected` or a still-pending prompt outcome. `electron-
   * serve.ts`'s `registerServingFor` is the real implementation this closes
   * over (`subsystem.ts`) -- ADR-0007's serving mechanism, so an app already
   * works from cache within the SAME run it was installed in, not only
   * after a restart (`electron/restore.ts`'s own `restorePinnedServing`
   * covers that second case). A failure here is logged and does not fail
   * the install it followed -- the same "one thing going wrong here must
   * not undo a bundle that is genuinely, correctly on disk" stance
   * `installOrReject` itself already takes for storage failures.
   */
  readonly onInstalled?: (origin: string) => Promise<void>
  /**
   * Serves an origin from the verifier before its files are pinned (`serveLive` below): electron/serve.ts's
   * `serveLiveFor`. Absent in a run with no shell, where `serveLive` answers that nothing was set up.
   */
  readonly serveLive?: (bundle: LiveBundle) => Promise<void>
  /** Takes what `serveLive` set up away again (`endLive` below): electron/serve.ts's `endLiveFor`. */
  readonly endLive?: (origin: string) => Promise<void>
  /**
   * When set, `load()` answers `'up-to-date'` without fetching anything for an origin whose last completed check
   * (any outcome but `'rejected'`) was less than this many milliseconds ago, a record kept in `storage` so it
   * survives a restart; and a later check asks for the manifest conditionally, answering `'up-to-date'` on a 304
   * without downloading the bundle. Unset means every call checks in full.
   */
  readonly updateCheckIntervalMs?: number
  /**
   * The content address an origin's bundle is served from, for an origin
   * fetched from IPFS (a `.eth` name), and undefined for every other. Looked
   * up once per load: every request of that load is then pinned to its
   * root, and the pin records it; `latest` asks the name itself, never what is kept for page loads. Throws when it cannot be verified.
   */
  readonly contentAddress?: (origin: string, latest?: boolean) => Promise<ContentRead | undefined>
  /** Whether `origin`'s update checks are paused (an installed app whose traffic is routed): `load()` then answers `'up-to-date'` without asking anyone. A first visit is unaffected. */
  readonly updatesPaused?: (origin: string) => boolean
  /**
   * The shared copies of library modules (`library-modules.ts`): a module a kept site declares is linked to the held copy when it
   * is pinned and is not asked of the site again when its files are downloaded. Absent in a private session, which holds none.
   */
  readonly libraries?: LibrarySource
}

/**
 * The interval `subsystem.ts` passes as `updateCheckIntervalMs`: an app is
 * checked for an update at most once an hour, restarts included.
 * AI-recommended; the owner confirms the number.
 */
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60_000

/**
 * What decideUpdate() needs that this file cannot derive on its own,
 * because it lives in the grant ledger (src/broker/), which this file does
 * not read -- see this file's header. Ignored entirely on a fresh install:
 * TOFU (ADR-0005) has no existing grant or floor to check against.
 */
export interface LoadContext {
  /** What the origin actually holds, from the grant ledger -- never the manifest's declared set. */
  readonly grantedPatterns: PatternSet
  /** The highest version ever installed for this origin (T19). `'0.0.0'` for an origin that has never been granted anything, per compareVersions' release-component semantics. */
  readonly versionFloor: string
  /**
   * The SPECIFIC below-floor version this origin's rollback was last
   * acknowledged for (`Broker.rollbackAcknowledgedVersionFor`), or
   * `undefined` if never acknowledged. NOT the boolean `decideUpdate()`
   * itself wants -- this file supplies that boolean itself, at the point it
   * calls `decideUpdate()`, by comparing this value against the manifest's
   * ACTUAL offered version once fetchBundle() has returned it.
   *
   * Deliberately not a precomputed boolean: the caller of `load()` cannot
   * know the offered version in advance (fetching the manifest is this
   * file's own job, not the caller's -- see its header), so it cannot
   * correctly decide "is this acknowledged" itself. Asking it to would force
   * a guess or a second fetch. Handing over the raw acknowledged version
   * and letting THIS file do the comparison once it actually knows what is
   * being offered is the only point where both facts are available at once.
   */
  readonly acknowledgedRollbackVersion: string | undefined
  /**
   * Capability kinds this origin's person has explicitly switched off from
   * the site-info popover (`Broker.declinedCapabilitiesFor`, the same
   * advisory record install-consent declines already use) -- optional so
   * every pre-existing `LoadContext` literal keeps compiling unchanged.
   * `decideAndRoute` below drops a switched-off, not-currently-held kind
   * from what it asks `decideUpdate` to treat as newly requested, so a
   * still-declared but turned-off capability does not reappear as a prompt
   * on the next visit. See `withoutSwitchedOffCapabilities`'s own doc
   * (`../broker/policy/manifest-patterns.js`) for why "not currently held"
   * is the condition, not "declined" alone. Typed with an explicit
   * `| undefined` rather than optional-alone: `Broker.declinedCapabilitiesFor`
   * (this field's real source, `../main/install/app-install.js`) resolves
   * `undefined` for "never declined", and `exactOptionalPropertyTypes`
   * requires that value be a legal one to assign, not merely an omittable key.
   */
  readonly declinedCapabilities?: readonly CapabilityKind[] | undefined
  /**
   * Whether grants for this origin are saved on disk from an earlier run,
   * loaded or not: persisted grants become live only when the origin
   * registers, which a missing pin would otherwise let happen silently.
   */
  readonly hasPersistedGrants?: boolean
}

/** `recheck`: look at the name now, whatever was looked at a moment ago (the open-tab watch is itself the cadence). */
export interface LoadOptions {
  readonly recheck?: true
}

export interface Loader extends AppUpdateApi, FirstVisitApi {
  /**
   * `hintedUrl` names the origin to install -- from a `<link
   * rel="orivon-manifest">` hint already in delivered HTML, the only
   * discovery trigger (src/loader/README.md; never probed automatically).
   * The manifest is always fetched from exactly
   * `<that origin>/.well-known/orivon.json` -- see fetch/bundle.ts's header
   * for why a path component of `hintedUrl` is never used as the manifest
   * location.
   *
   * The app's own file list is never supplied here -- fetch/bundle.ts reads
   * it off the manifest itself (`entry` unioned with `assets`, ADR-0011)
   * once it has fetched and parsed it. A passive discovery trigger never has
   * anything but `hintedUrl` to start from (docs/open-questions.md A45).
   */
  load(hintedUrl: string, context: LoadContext, options?: LoadOptions): Promise<LoadResult>

  /**
   * S4-5: installs a bundle already fetched and validated by a prior
   * `load()` call -- the terminal step for an ACCEPTED `needs-reconsent` or
   * `needs-capability-prompt` outcome (see each one's own doc: approving is
   * terminal there, because `decideUpdate()`'s widening/bundle-change checks
   * already ran to produce them).
   *
   * NEVER RE-FETCHES, and that is the entire reason this method exists
   * rather than a caller just calling `load()` again. The person has
   * already been shown, and approved, exactly `tree`/`entries` -- fetching
   * again before persisting would give the server a second chance to serve
   * DIFFERENT bytes than what was approved, which is a correctness defect,
   * not a missed optimisation.
   */
  installFetched(canonicalOrigin: string, manifest: Manifest, tree: BundleTree, entries: readonly StagedAsset[], declaration: DdocDeclaration | undefined, content: ContentAddress | undefined): Promise<LoadInstalled | LoadRejected>

  /**
   * S4-5: re-runs the update decision against an ALREADY-FETCHED
   * `tree`/`entries` -- no network call -- for a caller driving
   * `needs-rollback-choice` to acceptance (`ADR-0013`,
   * `LoadNeedsRollbackChoice`'s own doc).
   *
   * UNLIKE `needs-reconsent`/`needs-capability-prompt`, approving a
   * rollback is NOT terminal: `decideUpdate()` returns `'rollback-choice'`
   * BEFORE its widening/bundle-change checks run, so this same manifest
   * could also widen capabilities or carry different code than what is
   * pinned. The caller acknowledges the rollback first
   * (`Broker.acknowledgeRollback`), then calls this with `context`'s
   * `acknowledgedRollbackVersion` updated to match `manifest.version` --
   * `decideAndRoute` (this file) then applies EXACTLY the same escalation
   * an ordinary update would, and the result can itself be `'installed'`
   * (with `rollbackNotice: true`), `'needs-reconsent'`, or
   * `'needs-capability-prompt'` -- never `'needs-rollback-choice'` again,
   * since the floor check now passes.
   */
  reconsider(canonicalOrigin: string, manifest: Manifest, tree: BundleTree, entries: readonly StagedAsset[], declaration: DdocDeclaration | undefined, content: ContentAddress | undefined, context: LoadContext): Promise<LoadResult>

  /** Ends the staging area of a fetched result its owner declines to install, so a declined update leaves no bundle on disk. */
  discardFetched(canonicalOrigin: string, entries: readonly StagedAsset[]): Promise<void>

  /**
   * The pin currently on disk for `origin`, or `null` if never pinned or
   * unreadable -- `../main/browsing/site-trust.js`'s own read of what is
   * actually there, with no network call and no side effect, unlike
   * `load()`. Same parse `decideAndRoute` uses internally, exposed
   * read-only.
   */
  pinFor(origin: string): Promise<PinRecord | null>

  /** The hash tree the site published with its pinned bundle, or `undefined` when it published none readable. Same read-only stance as `pinFor`. */
  ddocFor(origin: string): Promise<DdocDeclaration | undefined>
}

export function createLoader (options: CreateLoaderOptions): Loader {
  /** An origin's content address, or `undefined` for one not served from IPFS; a rejection when it cannot be verified. */
  async function contentOf (origin: string | null, latest = false): Promise<ContentRead | undefined | LoadRejected> {
    if (origin === null || options.contentAddress === undefined) return undefined
    try {
      return await options.contentAddress(origin, latest)
    } catch (error) {
      return { outcome: 'rejected', reason: `${origin}'s content could not be verified: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  const names = createNameUpdates(
    options,
    async (origin) => await contentOf(origin, true),
    async (canonicalOrigin, manifest, tree, entries, declaration, content, context) => await decideAndRoute(options, canonicalOrigin, manifest, tree, entries, declaration, content, context)
  )

  async function load (hintedUrl: string, context: LoadContext, loadOptions?: LoadOptions): Promise<LoadResult> {
    const interval = options.updateCheckIntervalMs
    const origin = originFromUrl(hintedUrl)
    if (origin !== null && options.updatesPaused?.(origin) === true && await pinFor(origin) !== null) return { outcome: 'up-to-date', canonicalOrigin: origin }
    if (origin !== null && options.contentAddress !== undefined) {
      const pin = await pinFor(origin)
      if (pin?.content !== undefined) {
        const named = await names.check(hintedUrl, origin, pin, context, loadOptions?.recheck === true)
        if (named !== undefined) return named
      }
    }
    if (interval === undefined || origin === null) return await checkInFull(hintedUrl, context)

    const previous = await loadCheckRecord(options.storage, origin)
    if (previous !== undefined && checkedRecently(previous.checkedAt, options.now(), interval)) {
      return { outcome: 'up-to-date', canonicalOrigin: origin }
    }
    const content = await contentOf(origin)
    if (content !== undefined && 'outcome' in content) return content
    const validators = await validatorsForPin(options.storage, origin, previous)
    // The name still points at the pinned root: nothing to fetch, so no gateway is asked for anything.
    if (content !== undefined && contentCid((await pinFor(origin))?.content) === contentCid(content)) {
      await saveCheckRecord(options.storage, origin, checkRecord(options.now(), validators, previous?.manifestLeaf))
      return { outcome: 'up-to-date', canonicalOrigin: origin }
    }
    const fetched = await fetchBundle(pinnedToRoot(options.fetch, contentCid(content)), hintedUrl, options.resolve, options.storage, undefined, validators, await librariesForKept(options.libraries, options.storage, origin))
    if ('notModified' in fetched) {
      await saveCheckRecord(options.storage, origin, checkRecord(options.now(), validators, previous?.manifestLeaf))
      return { outcome: 'up-to-date', canonicalOrigin: origin }
    }
    if (!fetched.ok) return { outcome: 'rejected', reason: fetched.reason }
    const result = await decideAndRoute(options, fetched.canonicalOrigin, fetched.manifest, fetched.tree, fetched.entries, fetched.declaration, content, context)
    if (result.outcome === 'installed') {
      await saveCheckRecord(options.storage, origin, checkRecord(options.now(), fetched.validators, await pinnedManifestLeaf(options.storage, origin)))
    } else if (result.outcome !== 'rejected') {
      // Nothing was installed, so the pin, and the validators that describe it, are unchanged.
      await saveCheckRecord(options.storage, origin, checkRecord(options.now(), validators, previous?.manifestLeaf))
    }
    return result
  }

  async function checkInFull (hintedUrl: string, context: LoadContext): Promise<LoadResult> {
    const content = await contentOf(originFromUrl(hintedUrl))
    if (content !== undefined && 'outcome' in content) return content
    const fetched = await fetchBundle(pinnedToRoot(options.fetch, contentCid(content)), hintedUrl, options.resolve, options.storage, undefined, undefined, await librariesForKept(options.libraries, options.storage, originFromUrl(hintedUrl)))
    if (!fetched.ok) return { outcome: 'rejected', reason: fetched.reason }
    return await decideAndRoute(options, fetched.canonicalOrigin, fetched.manifest, fetched.tree, fetched.entries, fetched.declaration, content, context)
  }

  async function discardFetched (canonicalOrigin: string, entries: readonly StagedAsset[]): Promise<void> {
    await clearStagingOf(options.storage, canonicalOrigin, entries).catch((error: unknown) => {
      console.error('[loader] could not clear a declined bundle\'s staging area', canonicalOrigin, error)
    })
  }

  async function reconsider (
    canonicalOrigin: string,
    manifest: Manifest,
    tree: BundleTree,
    entries: readonly StagedAsset[],
    declaration: DdocDeclaration | undefined,
    content: ContentAddress | undefined,
    context: LoadContext
  ): Promise<LoadResult> {
    return await decideAndRoute(options, canonicalOrigin, manifest, tree, entries, declaration, content, context)
  }

  async function installFetched (
    canonicalOrigin: string,
    manifest: Manifest,
    tree: BundleTree,
    entries: readonly StagedAsset[],
    declaration: DdocDeclaration | undefined,
    content: ContentAddress | undefined
  ): Promise<LoadInstalled | LoadRejected> {
    // Every caller is acting on an approved needs-reconsent/needs-capability-
    // prompt outcome, and both exist only once decideAndRoute found a pin for
    // this origin -- so there is always one to read back here (possibly
    // unparseable: `null`, never the TOFU `undefined`).
    const existingPin = parsePinRecord(await options.storage.readPin(canonicalOrigin))
    return await installAndNotify(options, canonicalOrigin, manifest, tree, entries, declaration, content, existingPin)
  }

  async function pinFor (origin: string): Promise<PinRecord | null> {
    return parsePinRecord(await options.storage.readPin(origin))
  }

  async function ddocFor (origin: string): Promise<DdocDeclaration | undefined> {
    return parseDdocDeclaration(await options.storage.readDdoc(origin))
  }

  async function applyUpdate (origin: string, toCid: string, context: LoadContext): Promise<LoadResult> {
    if (options.updatesPaused?.(origin) === true) return { outcome: 'rejected', reason: 'updates are paused while this app is routed' }
    return await names.apply(origin, origin, toCid, context)
  }

  async function manifestFor (origin: string): Promise<Manifest | undefined> {
    return await pinnedManifest(options.storage, origin, await pinFor(origin))
  }

  const manifestAt = rememberingManifestReader(options.fetch, options.resolve)

  return { ...createFirstVisit(options, contentOf, manifestAt), load, reconsider, installFetched, discardFetched, applyUpdate, pinFor, ddocFor, quietOffers: async (origin) => await readQuietOffers(options.storage, origin), keepQuiet: async (origin, offer) => { await writeQuietOffer(options.storage, origin, offer) }, manifestFor, manifestAt }
}
