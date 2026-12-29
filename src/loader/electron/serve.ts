// The Electron half of ADR-0007's serving mechanism -- everything in
// serve.ts is plain TypeScript against a stub LoaderStorage; this file is
// the thin layer that actually calls `session.fromPartition(...).protocol
// .handle(scheme, handler)`, mirroring electron/fetch.ts/electron-resolve.ts's
// own split (dynamic `import('electron')`, so this module stays importable
// outside a real Electron process).
//
// TWO CALLERS: restore.ts's restorePinnedServing(), which subsystem.ts's afterWindow calls once,
// in the start's tail, for every pin listPinned() finds on disk -- this is
// what makes "offline first-run keeps working for pre-cached apps"
// (README.md) true across a restart, with no dependency on the consent-flow
// UI that does not exist yet (build step 4's other lanes) -- and an install,
// which calls registerServingFor() for the one freshly-installed origin,
// immediately, in the same run.
//
// A158 (docs/open-questions.md): serving an origin hydrates its persisted grants from its pinned manifest, which is proven a leaf of
// the hash-pinned bundle first, BEFORE registering anything that could answer a real request -- so a restored app's FIRST served
// document, and its first real capability call, already see the grants a person actually consented to, not an empty ledger waiting
// on a page load that has not happened yet.
//
// What is proven when: an install verifies the whole tree before it serves (`registerServingFor`); a start proves the pin and the
// manifest, and the rest of the tree is verified before the origin's first answer (`deferred-verification.ts`).

import type { Session } from 'electron'
import { partitionFor } from '../../broker/grants/origin-hash.js'
import type { Broker } from '../../broker/broker-contracts.js'
import { checkConnectSecure } from '../../broker/policy/connect-secure.js'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { createPinCoverageTracker } from '../serve/pin-coverage.js'
import type { PinCoverageSnapshot } from '../serve/pin-coverage.js'
import { createAppRequestHandler, fetchThirdParty, resolveVerifiedBundle } from '../serve/serve.js'
import { createLiveRequestHandler } from '../serve/live-serve.js'
import { pageLoads } from '../serve/page-loads.js'
import { watchPageLoads } from './page-load-marks.js'
import type { LiveBundle } from '../serve/live-serve.js'
import { fetchFromVerifier } from './fetch.js'
import { noteUncheckedAnswer } from './unchecked-answers.js'
import { isOriginPinnedSync, isOriginServedFromCacheSync, notifyAppSessionServed, prepareAppSessionOrStop, registerAppOrigin, retireAppOrigin } from './app-partitions.js'

export { afterAppSessionServes, beforeAppSessionServes, forEachAppSession, onAppOriginRetired, prepareAppSession, isOriginPinnedSync, isOriginServedFromCacheSync, registerAppOrigin, retireAppOrigin } from './app-partitions.js'
export { verifyDeferredTrees } from './deferred-verification.js'
import { saveCheckRecord } from '../fetch/update-check.js'
import type { AppRequestHandler, AuthoriseReach, BeforeFirstAnswer, ReachDial, VerifiedBundleResult } from '../serve/serve.js'
import type { LibrarySource } from '../serve/library-route.js'
import { cspHeaderValue } from '../serve/csp.js'
import type { CspOptions } from '../serve/csp.js'
import { nodeReachDial } from '../reach/reach.js'
import { reachFoundNameOf, reachIntegrationHost, reachIntegrationOf, reachRouteOf } from './reach-route.js'
import type { CallWay } from '../../broker/route/provider.js'
import { clearFullCheckMark, forgetDeferredVerification } from './deferred-verification.js'
import { createRedirectChains } from '../reach/redirects.js'
import { createReachSlotPool } from '../reach/slots.js'
import type { ReachSlotPool } from '../reach/slots.js'
import type { LoaderStorage } from '../cache/storage.js'
import type { PinRecord } from '../../broker/policy/pin.js'

/**
 * One pin-coverage tracker per origin currently being served, keyed the same
 * way `partitionFor` keys a session -- one canonical origin. Replaced, not
 * merged, on every `registerServingFor` call: a reinstall within this run
 * starts a fresh session's counts rather than carrying the old ones forward,
 * matching `registerAppOrigin`'s own idempotent re-registration (this file's
 * own doc, above). Never persisted -- gone on restart, along with every
 * other in-process count this codebase keeps for the trust indicator.
 */
const coverageTrackers = new Map<string, ReturnType<typeof createPinCoverageTracker>>()

/** `origin`'s pin-coverage counts for the current process run, or `undefined` when nothing has registered serving for it yet -- src/trust/'s consumer end of pin-coverage.ts's "agreed shape" (that module's own header). */
export function pinCoverageFor (origin: string): PinCoverageSnapshot | undefined {
  return coverageTrackers.get(origin)?.snapshot()
}

/**
 * A200 (docs/open-questions.md): one reach-slot pool per origin, for the
 * process's lifetime. Not reset when an origin is re-registered: requests
 * the previous handler started are still real open connections, and each
 * releases into the pool it reserved from.
 */
const reachSlotPools = new Map<string, ReachSlotPool>()

/**
 * The (reserve, release) pair `serve.ts`'s `fetchThirdParty` uses to cap
 * this origin's concurrent third-party reach requests at its
 * manifest-declared socket allowance -- `Broker.app.socketAllowanceSync`,
 * the SAME clamp `net.connect`/`net.connectSecure`/`net.listen` already
 * enforce for a live handle (`GrantLedger.socketAllowance`, never
 * reimplemented here -- code-guidelines.md Rule 3). Shared by the app's own
 * document and every web context it opens, so all of them draw on one count.
 */
function reachSlotsFor (broker: Broker, origin: string): ReachSlotPool {
  let pool = reachSlotPools.get(origin)
  if (pool === undefined) {
    pool = createReachSlotPool(() => broker.app.socketAllowanceSync(origin))
    reachSlotPools.set(origin, pool)
  }
  return pool
}

/**
 * Every file (path -> leaf) each origin's pins have served this process.
 * After an update, a page still running the previous bundle may lazily
 * `import()` one of its old hashed chunks; those files stay on disk until the prune that follows
 * the next start (`restore.ts`'s `pruneRestoredApps`) and stay servable for the rest of this run,
 * checked against the leaf they were pinned with.
 */
const servedAssets = new Map<string, Map<string, string>>()

function rememberServed (origin: string, pin: PinRecord): void {
  const served = servedAssets.get(origin) ?? new Map<string, string>()
  for (const asset of pin.assets) served.set(asset.path, asset.leaf)
  servedAssets.set(origin, served)
}

/** The files earlier pins served that `pin` no longer declares. */
function retainedAssets (origin: string, pin: PinRecord): ReadonlyMap<string, string> {
  const retained = new Map(servedAssets.get(origin))
  for (const asset of pin.assets) retained.delete(asset.path)
  return retained
}

/** Whether this run still answers for a file `pin` no longer declares (an update landed while the app was open): deleting it would turn a lazily loaded chunk of the build a page still runs into a 404. */
export function servesSupersededFiles (origin: string, pin: PinRecord): boolean {
  return retainedAssets(origin, pin).size > 0
}

/** How many times an install served an origin in this run (`registerServingFor`), and at which count it last did, so the restore can tell an install that served an origin after it listed its pins: the pin it holds for that origin may be the older one. */
let installServes = 0
const installServedAt = new Map<string, number>()

/** The count of install servings so far. */
export function installServesSoFar (): number {
  return installServes
}

/** Whether an install served `origin` after the count was `count`. */
export function servedByInstallAfter (origin: string, count: number): boolean {
  return (installServedAt.get(origin) ?? 0) > count
}

/**
 * `origin`'s live grant for `capability`, straight off the broker -- shared
 * by `grantedConnectPatternsFor` (`tcp.connect`, bare sources in
 * `connect-src`) and `secureHeaderPatternsFor` (`https.connect`, the reach
 * sources serve/csp.ts puts in `connect-src`/`img-src`/`font-src`/
 * `media-src`) below, which differ only in which capability they ask for
 * (code-guidelines.md Rule 3: one implementation, not two that happen to
 * look alike). Falls back to `[]` on ANY failure (an unregistered origin, or
 * any other broker fault): the strictest answer is always safe to hand
 * back.
 *
 * READS THE LIVE LEDGER ONLY, WITH NO DISK FALLBACK OF ITS OWN -- and,
 * since A158's fix, needs none: `registerServingFor` (below) hydrates
 * `origin`'s persisted grants from its pinned, hash-verified manifest
 * BEFORE this function's caller can ever be reached by a real request, so
 * `broker.app.grants` is already the true, re-validated answer from the
 * first request onward. A disk-fallback of the shape this function used to
 * need (`persistedAppsSync`, widening a header while the live ledger stayed
 * empty) would now risk the OPPOSITE problem: disk holds the raw, unfiltered
 * persisted grant, while the live ledger holds it narrowed against the
 * pinned manifest (`GrantLedger.hydrateFromPinnedManifest`) -- reading disk
 * instead could show a WIDER pattern set than is actually live.
 */
async function liveGrantedPatternsFor (broker: Broker, origin: string, capability: CapabilityKind): Promise<readonly Pattern[]> {
  try {
    const grants = await broker.app.grants(origin)
    return grants.find((grant) => grant.capability === capability)?.patterns ?? []
  } catch {
    return []
  }
}

/**
 * Whether `origin` holds a live `tcp.listen` grant of either scope -- the one fact that opens its
 * `img-src` and `media-src` to the loopback ports its own listeners hold (ADR-0069). Shared with
 * main/sessions/own-listener-media-gate.ts, so the header and the gate that narrows it read the same
 * ledger. Falls back to false, the strictest answer.
 */
export async function holdsListenGrant (broker: Broker, origin: string): Promise<boolean> {
  try {
    const grants = await broker.app.grants(origin)
    return grants.some((grant) => grant.capability === 'tcp.listen.local' || grant.capability === 'tcp.listen.network')
  } catch {
    return false
  }
}

/** Whether `origin` holds a live `fs` grant, which opens its `img-src` and `media-src` to the app-file scheme (ADR-0070). Shared with main/sessions/app-files-by-url.ts for the same reason as `holdsListenGrant`. */
export async function holdsFsGrant (broker: Broker, origin: string): Promise<boolean> {
  try {
    const grants = await broker.app.grants(origin)
    return grants.some((grant) => grant.capability === 'fs')
  } catch {
    return false
  }
}

/** `connect-src`'s source -- `tcp.connect` is the ONLY thing standing
 * between an app's page and a live `WebSocket` connection (`docs/
 * open-questions.md` A42), so this must never be wider than what is truly
 * granted; see `liveGrantedPatternsFor`'s own doc for why reading the live
 * ledger is now always correct here, not merely safe. */
async function grantedConnectPatternsFor (broker: Broker, origin: string): Promise<readonly Pattern[]> {
  return await liveGrantedPatternsFor(broker, origin, 'tcp.connect')
}

/** The reach directives' source -- `https.connect`, a SEPARATE grant from
 * `tcp.connect` above. `fetchThirdParty`/`authoriseReachFor` (serve.ts)
 * independently live-check every `https:` request regardless of what this
 * header claims. */
async function secureHeaderPatternsFor (broker: Broker, origin: string): Promise<readonly Pattern[]> {
  return await liveGrantedPatternsFor(broker, origin, 'https.connect')
}

/** The widenings of `origin`'s `img-src` and `media-src` its live grants call for, read fresh per response. */
async function liveMediaSources (broker: Broker, origin: string): Promise<Pick<CspOptions, 'ownListenerMedia' | 'appFiles'>> {
  const [ownListenerMedia, appFiles] = await Promise.all([holdsListenGrant(broker, origin), holdsFsGrant(broker, origin)])
  return { ownListenerMedia, appFiles }
}

/**
 * The CSP a served response carries, from `origin`'s live grants -- shared with src/main/install/granted-origin-csp.ts, so an origin granted without installing runs under the same policy an installed one does.
 * `options.ownListenerMedia` and `options.appFiles` are requests, not facts: the loopback sources are emitted only when the ledger also shows a listen grant, the app-file scheme only when it shows an `fs` grant, and both only for the callers whose documents the request gates attribute.
 */
export async function liveCspHeaderFor (broker: Broker, origin: string, options: CspOptions = {}): Promise<string> {
  const live = await liveMediaSources(broker, origin)
  const ownListenerMedia = options.ownListenerMedia === true && live.ownListenerMedia === true
  const appFiles = options.appFiles === true && live.appFiles === true
  return cspHeaderValue(await grantedConnectPatternsFor(broker, origin), await secureHeaderPatternsFor(broker, origin), { ...options, ownListenerMedia, appFiles })
}

/** The dial of `origin`'s third-party reach: through its route when it has one, a host on the integration path only through the opener of its route, and a name under a found domain only when that route is the domain's carrier. It never lands on a port of this computer that is held against `origin` (`ownsLoopbackPort`). */
function reachDialFor (broker: Broker | undefined, origin: string, way?: CallWay): ReachDial {
  const owns = broker?.app.ownsLoopbackPort
  return nodeReachDial({ ownPort: owns === undefined ? undefined : (port) => owns(port, origin), routeProvider: reachRouteOf(origin, way), integrationHost: reachIntegrationHost, integrationRoute: reachIntegrationOf(origin, way), foundName: reachFoundNameOf(origin, way) })
}

/**
 * THE live authorisation gate for a third-party request (serve.ts's
 * `AuthoriseReach`). Reads `origin`'s `https.connect` grant fresh, straight
 * off the LIVE ledger (`broker.app.grants`, never disk), and decides with
 * `checkConnectSecure` -- the SAME function `capabilities/net.ts`'s own
 * `connectSecure` calls, so this can never authorise a request
 * `orivon.net.connectSecure` itself would refuse.
 *
 * Reads the same live ledger `liveGrantedPatternsFor` reads for the header
 * above -- the two can no longer disagree the way they once could (A158):
 * `registerServingFor` hydrates this origin's real grants before either one
 * can be asked. An origin whose pin never verified, or that genuinely holds
 * no grant, has an empty live ledger either way; `checkConnectSecure` denies
 * an empty pattern list the same way it denies "never granted", because
 * from here those two cases MUST be indistinguishable (A137).
 *
 * A granted host is still refused while a system proxy applies and the app is not routed: this path dials with
 * Node, which never sees the proxy (T20). The question is the broker's own, the one `orivon.net` asks, except for a host on the
 * integration path, which is asked about at the dial, about the address the name chain gave. A name under a found domain is asked about as
 * a placeholder address (`system-proxy.ts`), and the dial refuses it unless the app's route carries it.
 */
function authoriseReachFor (broker: Broker, origin: string, way?: CallWay): AuthoriseReach {
  return async (host, port) => {
    try {
      const grants = await broker.app.grants(origin)
      const patterns = grants.find((grant) => grant.capability === 'https.connect')?.patterns ?? []
      const decision = checkConnectSecure(patterns, host, port)
      // A host on the integration path is never put to the system's proxy by its name, which a script of the system could resolve: the dial asks about the address the chain gave.
      if (decision.allowed && !reachIntegrationHost(host) && await broker.app.reachBypassesProxy(origin, host, port, way)) return { allowed: false, code: 'denied', reason: 'system-proxy' }
      return decision
    } catch {
      return { allowed: false, code: 'denied', reason: 'not-declared' }
    }
  }
}

/**
 * ADR-0019's whole network path for an isolated context: builds a
 * REACH-ONLY request handler for `opener`'s own `https.connect` grant,
 * reusing `authoriseReachFor`/`reachSlotsFor` UNCHANGED (code-guidelines.md
 * Rule 3) -- so a context's fetch is checked and budgeted on the exact same
 * live grant and concurrent-reach allowance as any other third-party
 * request the opener's own document makes, never a copy of that logic.
 *
 * NO CSP, NO PIN LOOKUP, NO SAME-ORIGIN BRANCH -- unlike
 * `createAppRequestHandler`'s own handler, a context's document has no
 * pinned bundle of its own; every request it makes is, by construction,
 * "third-party" from the opener's point of view (ADR-0019: "every request
 * it makes is authorised against THIS app's own https.connect grant").
 * `src/main/web-context-host.ts` is the one caller -- it wraps this in the
 * CORS headers a context's own origin needs (this file's own job stops at
 * the reach decision, not the response shape a context's fetch() expects).
 *
 * `way` is how the page it works for leaves (`route/provider.ts`'s `CallWay`): every request goes the same way.
 */
export function reachOnlyHandlerFor (broker: Broker, opener: string, way?: CallWay): (request: Request) => Promise<Response> {
  const authoriseReach = authoriseReachFor(broker, opener, way)
  const reachDial = reachDialFor(broker, opener, way)
  const { reserve, release } = reachSlotsFor(broker, opener)
  const options = { redirects: createRedirectChains() }
  return async (request: Request): Promise<Response> =>
    await fetchThirdParty(request, authoriseReach, reachDial, undefined, reserve, release, options)
}

/**
 * Serves `bundle.origin` from the verifier on its own partition, the way a pinned app is served from its pin, so a
 * consented app opens before its files are down (serve/live-serve.ts has the rules). Replaced in place by
 * `registerServingFor` when the pin lands. `broker`, when given, supplies the live grants the headers and the
 * reach gate read, as for a pinned app.
 */
export async function serveLiveFor (bundle: LiveBundle, broker?: Broker): Promise<void> {
  const { origin } = bundle
  const reachSlots = broker === undefined ? undefined : reachSlotsFor(broker, origin)
  await watchPageLoads()
  const handler = createLiveRequestHandler({
    ...bundle,
    fetchVerified: bundle.fetchNetwork === undefined ? fetchFromVerifier : undefined,
    takePageLoad: (url) => pageLoads.take(url),
    onUncheckedAnswer: () => { noteUncheckedAnswer(origin) },
    grantedConnectPatterns: broker === undefined ? undefined : async () => await grantedConnectPatternsFor(broker, origin),
    grantedSecurePatterns: broker === undefined ? undefined : async () => await secureHeaderPatternsFor(broker, origin),
    grantedMediaSources: broker === undefined ? undefined : async () => await liveMediaSources(broker, origin),
    authoriseReach: broker === undefined ? undefined : authoriseReachFor(broker, origin),
    reachDial: reachDialFor(broker, origin),
    reserveReachSlot: reachSlots?.reserve,
    releaseReachSlot: reachSlots?.release
  })
  const { session } = await import('electron')
  const appSession = session.fromPartition(partitionFor(origin))
  await prepareAppSessionOrStop(appSession, origin, 'verifier', () => {
    registerAppOrigin(appSession, origin, handler, 'verifier')
    notifyAppSessionServed(origin, 'verifier')
  })
}

/**
 * Takes a live-served origin off its partition (a block), unless its pin already answers for it. What the app stored in
 * its partition stays: that is the person's data, and a block takes an app's permissions, never its data.
 */
export async function endLiveFor (origin: string): Promise<void> {
  if (isOriginPinnedSync(origin)) return
  const { session } = await import('electron')
  retireAppOrigin(session.fromPartition(partitionFor(origin)), origin)
  coverageTrackers.delete(origin)
}

/**
 * Stops serving `origin` whatever served it, its pin included: the one caller that may do what `endLiveFor` refuses,
 * because it is deleting that pin. Its next tab is built on the shared session and its next visit is a first visit. A
 * partition is fetched only for an origin that has a handler on it, so an origin never served creates nothing.
 */
export async function forgetServingFor (origin: string): Promise<void> {
  coverageTrackers.delete(origin)
  forgetDeferredVerification(origin)
  if (!isOriginServedFromCacheSync(origin)) return
  const { session } = await import('electron')
  retireAppOrigin(session.fromPartition(partitionFor(origin)), origin)
}

/**
 * Serves `origin` from its pin, after verifying the whole pinned tree: the path of an install (`subsystem.ts`'s `onInstalled`
 * hook, immediately after a fresh install or an update completes within the current run) and of the dev-serve hook. A start uses
 * `restorePinnedServing`, which verifies the tree only when the origin carries a mark (`deferred-verification.ts`), and otherwise
 * before the origin answers its first request. A tree that passes clears the origin's mark. `restore` is given by the restore for an
 * origin marked for a full check: the pin it listed, handed on instead of having it read and parsed again, and the count of install
 * servings when it listed it.
 */
export async function registerServingFor (storage: LoaderStorage, origin: string, broker?: Broker, libraries?: LibrarySource, restore?: { readonly pin: PinRecord, readonly listedAt: number }): Promise<void> {
  const resolved = await resolveVerifiedBundle(storage, origin, restore?.pin)
  if (restore !== undefined && servedByInstallAfter(origin, restore.listedAt)) return
  forgetDeferredVerification(origin)
  if (resolved.ok) await clearFullCheckMark(storage, origin)
  await serveResolved(storage, origin, resolved, broker, libraries, undefined, restore?.listedAt)
  // Not for the restore's own call: it is the start's serving, which a later install replaces.
  if (restore === undefined) installServedAt.set(origin, ++installServes)
}

/**
 * Registers `origin`'s handler on its own partition from `resolved`, the one thing every path above needs done identically.
 * `beforeFirstAnswer` is the verification of the rest of the tree, when `resolved` did not include it. `libraries` are the shared
 * copies the app's declared modules are served from when held.
 *
 * `broker`, when given, is threaded straight into the handler as a per-request CSP source
 * (`grantedConnectPatternsFor`/`secureHeaderPatternsFor` above) and as the live gate for a third-party request
 * (`authoriseReachFor`, A143) -- `undefined` (no broker subsystem this run) still serves the app, with no grant-derived source in
 * any directive and third-party reach refused outright: the same safe "nothing granted" answer, not a degraded mode of it.
 * `nodeReachDial()` (A143, `reach/reach.ts`) is wired in unconditionally: it performs no I/O until `fetchThirdParty` calls it,
 * which only happens once `authoriseReachFor` has already said yes.
 *
 * A158's early-hydration seam RUNS FIRST, BEFORE `createAppRequestHandler` and BEFORE `registerAppOrigin` -- order is
 * load-bearing, not incidental: nothing can answer a real request for `origin` until `registerAppOrigin` wires the handler onto
 * the session, so hydrating before that call guarantees every capability check this origin's first document can ever trigger
 * already sees its real, persisted grants, and that the broker already counts the origin as registered (README.md, "A restored
 * app is a registered app from startup") when its first tab is built. The manifest hydrated from is proven a leaf of the pinned
 * bundle, so what is served and what is granted agree from the first request.
 *
 * `listedAt` is given by the restore: an origin an install has served since that count is left as the install made it, asked before
 * anything is written and again just before the handler is registered.
 */
export async function serveResolved (storage: LoaderStorage, origin: string, resolved: VerifiedBundleResult, broker: Broker | undefined, libraries: LibrarySource | undefined, beforeFirstAnswer?: BeforeFirstAnswer, listedAt?: number): Promise<void> {
  const leftToInstall = (): boolean => {
    if (listedAt === undefined || !servedByInstallAfter(origin, listedAt)) return false
    // The install verified the whole tree, so nothing the restore queued for the older pin is owed.
    forgetDeferredVerification(origin)
    return true
  }
  if (leftToInstall()) return
  const pinnedManifest = resolved.ok ? resolved.manifest : undefined
  // A damaged cache must not wait out the update-check interval, or answer a
  // 304 for a manifest it no longer holds intact: the next visit checks in full,
  // and the mark has it fetch the bundle again even where the name has not moved.
  if (pinnedManifest === undefined) {
    await saveCheckRecord(storage, origin, undefined)
    // Not thrown: an origin that carries authority must still get the handler below that refuses everything.
    await storage.writeFullCheckMark(origin, true).catch((error: unknown) => { console.error('[loader] could not mark the damaged files of', origin, error) })
  }
  // The reason is in the log, and so in a report: a site installed on this computer that no longer loads says why (a manifest this build refuses names the path it refused).
  const why = resolved.ok ? '' : resolved.reason
  if (pinnedManifest === undefined && !carriesLiveAuthority(origin, broker)) {
    // README.md, "When the cached bundle fails verification": serve nothing,
    // so the origin loads as an ordinary website and its hint reinstalls it.
    console.warn(`[loader] ${origin}'s cached bundle is missing or failed verification (${why}); not serving it, so its next visit can reinstall it`)
    return
  }
  if (!resolved.ok) console.warn(`[loader] ${origin}'s cached bundle is missing or failed verification (${why}); it answers nothing`)
  if (broker !== undefined && pinnedManifest !== undefined) await broker.app.hydrateFromPinnedManifest(origin, pinnedManifest)
  const pin = resolved.ok ? resolved.pin : null

  const tracker = createPinCoverageTracker()
  const reachSlots = broker === undefined ? undefined : reachSlotsFor(broker, origin)

  const handler = await createAppRequestHandler(
    storage,
    origin,
    broker === undefined ? undefined : async () => await grantedConnectPatternsFor(broker, origin),
    broker === undefined ? undefined : async () => await secureHeaderPatternsFor(broker, origin),
    broker === undefined ? undefined : authoriseReachFor(broker, origin),
    reachDialFor(broker, origin),
    tracker.record,
    reachSlots?.reserve,
    reachSlots?.release,
    pin === null ? undefined : retainedAssets(origin, pin),
    resolved,
    broker === undefined ? undefined : async () => await liveMediaSources(broker, origin),
    beforeFirstAnswer,
    libraries
  )
  const { session } = await import('electron')
  const appSession = session.fromPartition(partitionFor(origin))
  await prepareAppSessionOrStop(appSession, origin, 'pin', () => {
    coverageTrackers.set(origin, tracker)
    registerAppOrigin(appSession, origin, handler)
    if (pin !== null) rememberServed(origin, pin)
    notifyAppSessionServed(origin, 'pin')
  }, { build: pin?.bundleHash, left: leftToInstall })
}

/**
 * Whether `origin`'s partition already carries authority this session -- it
 * is being served from cache, or holds a live grant. Such an origin whose
 * bundle then fails verification keeps a handler that denies everything:
 * its partition must never fall through to whatever the network serves.
 */
function carriesLiveAuthority (origin: string, broker: Broker | undefined): boolean {
  return isOriginServedFromCacheSync(origin) || broker?.app.hasGrantsSync(origin) === true
}
