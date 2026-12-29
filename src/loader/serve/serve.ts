// Serving a pinned bundle back out -- ADR-0007's other half. install()
// (index.ts) writes bytes that, before this file, nothing ever read again;
// this is the read path, built to become the `handler` argument of
// `session.fromPartition(...).protocol.handle(scheme, handler)`
// (electron/serve.ts wires the Electron half; this file has no `electron`
// import and is unit-testable against a stub LoaderStorage, matching every
// other file in this directory -- see README.md).
//
// SELF-SUFFICIENT FROM `storage` + `origin` ALONE -- no `Manifest` argument.
// The manifest is already a pinned leaf (bundle-hash.ts: "the manifest is a
// leaf like any other asset", hashed at MANIFEST_PATH), so re-reading and
// re-parsing it here is not an extra fetch or a second source of truth, and
// it means ONE function serves both "an app was just installed this run"
// and "restore serving for an app installed in a PRIOR run" identically --
// electron/restore.ts's restorePinnedServing calls this with nothing but a
// pin parsed from disk.
//
// THREE FAIL-CLOSED RULES, EACH WITH ITS OWN TEST BELOW: (1) no valid,
// verified pin -> deny everything; (2) a request whose own origin is not
// THIS app's origin -> deny, never proxied to the real network (see the
// deny branch's own comment for why); (3) a same-origin path not in the
// pinned set -> deny. See README.md's Design notes for when the pinned tree
// is verified, and for `verifiedManifestFor` below, the one exception to
// "no Manifest argument" above (an OUTPUT, not an input).

import { parsePinRecord } from '../../broker/policy/pin.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import { MANIFEST_PATH } from '../../broker/policy/canonical-path.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { mapTlsError } from '../../broker/io-errors.js'
import { checkConnectSecure } from '../../broker/policy/connect-secure.js'
import type { ConnectSecureDecision } from '../../broker/policy/connect-secure.js'
import type { Manifest, Pattern } from '../../contracts/index.js'
import { entryCanonicalPath } from '../fetch/bundle.js'
import { parseManifest } from '../manifest/manifest.js'
import type { PinCoverageOutcome } from './pin-coverage.js'
import { buildResponse, openServable, policyHeaders, redirectResponse } from './asset.js'
import { contentTypeFor } from './content-type.js'
import { reachRedirectHeaders, reloadAfterChain } from './reach-redirect.js'
import type { OwnRedirectHeaders } from './reach-redirect.js'
import type { CspOptions } from './csp.js'
import type { RetainedVerdicts } from './asset.js'
import { isCorsPreflight, preflightResponse, withReachCors } from '../reach/cors.js'
import { guardReachResponse } from '../reach/guard.js'
import type { ReleaseReachSlot, ReserveReachSlot } from '../reach/guard.js'
import { createRedirectChains, MAX_REACH_REDIRECTS, redirectTarget } from '../reach/redirects.js'
import type { RedirectChains } from '../reach/redirects.js'
import { pinHoldsItsBundleHash, readManifestAgainstPin, verifyPinnedTree } from './verify.js'
import { linkPinnedModules } from '../cache/library-link.js'
import { createLibraryRoutes } from './library-route.js'
import type { LibrarySource } from './library-route.js'
import { isNavigationRequest, resolveRequestPath } from './path.js'
import { refusal } from './refusal.js'
import type { LoaderStorage } from '../cache/storage.js'

export type AppRequestHandler = (request: Request) => Promise<Response>

/**
 * Supplies this handler's origin's LIVE granted `tcp.connect` patterns,
 * called once per request rather than once at handler-build time -- a
 * revoke or a fresh grant (broker/grant-ledger.ts) is then reflected on the
 * very next request through this SAME registered handler, with no
 * re-registration needed. `undefined` (every existing test, dev-serve.ts,
 * and any future caller with no broker to ask) answers the safe default: a
 * CSP naming only `'self'`, never a wider guess. See README.md's Design
 * notes for the one thing even a live per-request read cannot fix: a
 * document already loaded keeps the CSP its own navigation response
 * carried, until the next load.
 */
export type GrantedConnectPatterns = () => Promise<readonly Pattern[]>

/**
 * Same shape and the same "read fresh, per request" contract as
 * `GrantedConnectPatterns`, but for the `https.connect` grant -- the
 * capability `fetchThirdParty` (below) actually authorises a third-party
 * request against, never `tcp.connect`.
 *
 * HEADER USE ONLY. This is wired into `connect-src`/`img-src`/`font-src`/
 * `media-src` (serve/csp.ts) so the browser knows a request is even worth
 * attempting; it is NEVER what decides whether one is actually served --
 * see `AuthoriseReach` for that.
 */
export type GrantedSecurePatterns = () => Promise<readonly Pattern[]>

/**
 * The two grant-derived widenings of an app's `img-src` and `media-src`: loopback media for a live
 * `tcp.listen` grant (ADR-0069), the app-file scheme for a live `fs` grant (ADR-0070).
 */
export type GrantedMediaSources = () => Promise<Pick<CspOptions, 'ownListenerMedia' | 'appFiles'>>

/**
 * THE live authorisation gate for a third-party request -- the only thing
 * `fetchThirdParty` ever asks before proxying one to the real network.
 * Deliberately a DIFFERENT type than `GrantedSecurePatterns`: a caller
 * cannot pass the (possibly advisory-widened, header-only) pattern list in
 * by mistake, because this function returns a decision, not patterns. A
 * real implementation (electron/serve.ts) reads the origin's LIVE, hydrated
 * `https.connect` grant and calls `checkConnectSecure` against it -- the
 * SAME function `orivon.net.connectSecure` itself calls (capabilities/net.ts)
 * -- never anything read off disk (A137).
 */
export type AuthoriseReach = (host: string, port: number) => Promise<ConnectSecureDecision>

/**
 * Performs the actual network fetch to a host `AuthoriseReach` has already
 * authorised, and turns whatever comes back into a `Response`. Injected
 * rather than called directly so this file (see its own header) stays free
 * of any real network I/O and unit-testable with a stub -- the real
 * implementation (`reach/reach.ts`'s `nodeReachDial`) is wired in by
 * electron/serve.ts.
 */
export type ReachDial = (request: Request, host: string, port: number, stillAllowed?: () => Promise<void>) => Promise<Response>

/**
 * Reports one request's pin-coverage outcome (pin-coverage.ts), called once
 * per request alongside the response it produced -- same "supply a callback,
 * every existing caller passes `undefined`" shape as the patterns above.
 * `bytes` is read from the `content-length` the response already carries
 * (the served slice for a pinned asset, the peer's own header for a
 * third-party one), never measured by buffering -- see pin-coverage.ts.
 */
export type RecordPinCoverage = (outcome: PinCoverageOutcome, bytes?: number) => void

export { isNavigationRequest, resolveRequestPath } from './path.js'
export type { ResolvedRequest } from './path.js'

const SYSTEM_PROXY_REFUSAL = 'a system proxy is configured; this app is not routed, so Orivon will not reach the host around it'

/** `response`'s own `content-length`, when the peer sent one and it parses as a real size -- `undefined` otherwise (a chunked or compressed response carries none), never a guessed value. */
function contentLengthOf (response: Response): number | undefined {
  const header = response.headers.get('content-length')
  if (header === null) return undefined
  const length = Number(header)
  return Number.isFinite(length) && length >= 0 ? length : undefined
}

/** Per-handler state and identity for `fetchThirdParty`; see its doc. */
export interface ReachOptions {
  readonly appOrigin?: string
  readonly redirects?: RedirectChains
  readonly ownRedirectHeaders?: OwnRedirectHeaders
}

/**
 * Answers a request whose own origin differs from this handler's app origin
 * -- reached here only because `protocol.handle` intercepts the WHOLE
 * scheme for this partition, not merely the app's own host (A143). Granted,
 * not declared: authorised against the app's LIVE `https.connect` grant via
 * `authoriseReach`, never against anything the manifest merely asked for
 * and never against anything read off disk.
 *
 * PLAIN `http:` STAYS DENIED, DELIBERATELY, NOT AS A GAP. `checkConnectSecure`
 * binds identity through the TLS handshake itself -- there is no equivalent
 * binding for a plain connection, which would need `checkConnect`'s own
 * resolve-then-check discipline instead. `reachDial`'s transport has no way
 * to pin a request's underlying connection to an address already checked
 * (the same limitation `electron/fetch.ts`'s own A66 already names for a
 * different caller, confirmed against Electron's own API surface) -- so
 * authorising a plain request here would check one address and could
 * legitimately connect to another moments later (T12, DNS rebinding). That
 * gap is accepted elsewhere in this codebase for a single, narrow,
 * address-literal-constrained install-time fetch; it is not accepted here,
 * for a general surface any page content can point at a fresh hostname of
 * its choosing. AI recommendation, not an owner decision.
 *
 * ANY OTHER FAILURE -- no live grant for this host, no `reachDial`/
 * `authoriseReach` wired in at all (dev-serve.ts's own no-broker case), or
 * `reachDial` itself throwing (a real connection failure) -- answers the same
 * `refusal` shape as every other refusal in this file. Nothing here
 * distinguishes "not granted" from "granted but unreachable" to the page.
 *
 * What a granted request gets, in order (README.md's Design notes, "The
 * third-party reach path"): a redirect-hop cap (`options.redirects`); a
 * synthetic answer to a CORS preflight; a socket-allowance slot, waited for
 * in a bounded queue and re-authorised after the wait (A200); a 3xx handed
 * back bodiless for the page's loader to follow through this handler; and a
 * body guarded against a mid-stream revoke (A199, ../reach/guard.js).
 * `options.appOrigin` adds CORS response headers for that origin.
 */
export async function fetchThirdParty (
  request: Request,
  authoriseReach: AuthoriseReach | undefined,
  reachDial: ReachDial | undefined,
  recordCoverage: RecordPinCoverage | undefined,
  reserveReachSlot: ReserveReachSlot | undefined,
  releaseReachSlot: ReleaseReachSlot | undefined,
  options: ReachOptions = {}
): Promise<Response> {
  if (authoriseReach === undefined || reachDial === undefined) {
    recordCoverage?.('denied')
    return refusal('cross-origin request inside this app\'s own partition is not served')
  }

  const url = new URL(request.url)
  if (url.protocol !== 'https:') {
    recordCoverage?.('denied')
    return refusal('only a granted https host may be reached from inside this app\'s own partition')
  }
  const port = url.port === '' ? 443 : Number(url.port)
  const { appOrigin, redirects } = options
  const cors = (response: Response): Response => appOrigin === undefined ? response : withReachCors(response, appOrigin)

  const depth = redirects?.depthOf(request.url) ?? 0
  if (depth > MAX_REACH_REDIRECTS) {
    redirects?.forget(request.url)
    recordCoverage?.('denied')
    // A network error, what a browser's own redirect cap produces.
    return Response.error()
  }

  const decision = await authoriseReach(url.hostname, port)
  if (!decision.allowed) {
    recordCoverage?.('denied')
    return refusal(decision.reason === 'system-proxy' ? SYSTEM_PROXY_REFUSAL : 'this host is not granted to this app')
  }
  if (appOrigin !== undefined && isCorsPreflight(request)) return preflightResponse(request, appOrigin)

  // A200: checked AFTER authorisation, never before -- a request this
  // origin was never granted must not consume a slot, or a queue position.
  const reserved = reserveReachSlot?.(request.signal) ?? true
  if (!(await reserved)) {
    recordCoverage?.('denied')
    return refusal('no concurrent-connection slot came free for this app in time')
  }
  let released = false
  const release = (): void => {
    if (released) return
    released = true
    releaseReachSlot?.()
  }
  // A grant revoked while this request waited in the queue must not dial.
  if (reserved instanceof Promise) {
    const again = await authoriseReach(url.hostname, port)
    if (!again.allowed) {
      release()
      recordCoverage?.('denied')
      return refusal(again.reason === 'system-proxy' ? SYSTEM_PROXY_REFUSAL : 'this host is not granted to this app')
    }
  }

  let response: Response
  try {
    response = await reachDial(request, decision.host, port, async () => {
      if (!(await authoriseReach(url.hostname, port)).allowed) throw new Error('this host is no longer granted to this app')
    })
  } catch (error) {
    release()
    recordCoverage?.('denied')
    // Node's own text names resolved addresses, certificate names and the proxy, none of which the grant covers: it stays in the log.
    console.warn(`[loader] ${appOrigin ?? 'an app'} could not reach ${url.host}:`, error)
    const { message, platformCode } = mapTlsError(error)
    return refusal(`reaching the granted host failed: ${message}${platformCode === undefined ? '' : ` (${platformCode})`}`)
  }

  const target = redirectTarget(response, request.url)
  if (target !== undefined) {
    // Bodiless, so the slot and the upstream connection are freed now rather
    // than whenever the loader gets round to the redirect's body.
    void response.body?.cancel().catch(() => {})
    release()
    redirects?.record(target, depth + 1)
    recordCoverage?.('third-party', 0)
    const headers = appOrigin === undefined ? response.headers : await reachRedirectHeaders(response, request, target, appOrigin, options.ownRedirectHeaders)
    return cors(new Response(null, { status: response.status, statusText: response.statusText, headers }))
  }
  redirects?.forget(request.url)
  recordCoverage?.('third-party', contentLengthOf(response))
  return cors(guardReachResponse(response, url.hostname, port, authoriseReach, release))
}

/** What `resolveVerifiedBundle` or `resolveBundleAtStart` (below) found, or why it refused: the pin and the manifest read back
 * and parsed, in the ONE place both are derived, shared by `createAppRequestHandler` and `verifiedManifestFor` so neither
 * re-derives it independently (code-guidelines.md Rule 3). */
export type VerifiedBundleResult =
  | { readonly ok: true, readonly pin: PinRecord, readonly manifest: Manifest }
  | { readonly ok: false, readonly reason: string }

const NO_BUNDLE = 'this origin has no valid cached bundle'
const FAILED_VERIFICATION = 'the cached bundle failed re-verification against disk'
const UNREADABLE_MANIFEST = 'the cached manifest could not be read back'

/** The manifest `bytes` parse to, as a resolved bundle of `pin`, or why they do not: a refusal of the parser is told in its own words (they name a manifest path, never a value), as it is for a site read from the network. */
function resolvedFrom (pin: PinRecord, bytes: Uint8Array | undefined): VerifiedBundleResult {
  const manifestResult = bytes === undefined ? null : parseManifest(new TextDecoder().decode(bytes), { pinned: true })
  if (manifestResult === null) return { ok: false, reason: UNREADABLE_MANIFEST }
  if (!manifestResult.ok) return { ok: false, reason: `${UNREADABLE_MANIFEST}: ${manifestResult.reason}` }
  return { ok: true, pin, manifest: manifestResult.manifest }
}

/**
 * `origin`'s pin and manifest once the whole pinned tree has been hashed against disk. Exported so `electron/serve.ts`'s
 * `registerServingFor` runs this ONE verification per origin at an install and hands the SAME result to both
 * `GrantLedger.hydrateFromPinnedManifest` (via `verifiedManifestFor`, kept for its own direct callers/tests) and
 * `createAppRequestHandler`'s own `preResolved` parameter below. `known` is a pin the caller already read and parsed (the restore's
 * list, for an origin it must verify in full); without it the pin is read here.
 */
export async function resolveVerifiedBundle (storage: LoaderStorage, origin: string, known?: PinRecord): Promise<VerifiedBundleResult> {
  const pin = known ?? parsePinRecord(await storage.readPin(origin))
  if (pin === null) return { ok: false, reason: NO_BUNDLE }
  if (!await verifyPinnedTree(storage, origin, pin)) return { ok: false, reason: FAILED_VERIFICATION }
  return resolvedFrom(pin, await storage.readAsset(origin, MANIFEST_PATH))
}

/**
 * `resolveVerifiedBundle` for a start: the pin must produce its own bundle hash and the manifest on disk must be the file the pin
 * names, and no other file is read. That is enough to hydrate the origin's grants and register it, because the manifest is then a
 * leaf of the hash-pinned bundle (A137, A158). The rest of the tree is the caller's to verify, with `verifyOnFirstUse`, before the
 * origin answers anything; a result from here says nothing about those files. `known` is the pin the restore listed (parsed once,
 * by the list); without it the pin is read here.
 */
export async function resolveBundleAtStart (storage: LoaderStorage, origin: string, known?: PinRecord): Promise<VerifiedBundleResult> {
  const pin = known ?? parsePinRecord(await storage.readPin(origin))
  if (pin === null) return { ok: false, reason: NO_BUNDLE }
  if (!await pinHoldsItsBundleHash(pin)) return { ok: false, reason: 'the cached pin does not produce its own bundle hash' }
  const manifestBytes = await readManifestAgainstPin(storage, origin, pin)
  if (manifestBytes === undefined) return { ok: false, reason: 'the cached manifest is not the file the pin names' }
  return resolvedFrom(pin, manifestBytes)
}

/**
 * A158's early-hydration seam (`docs/open-questions.md`): `origin`'s
 * manifest, read from its pinned bundle ONLY once `verifyPinnedTree` has
 * confirmed that whole tree still hashes to `pin.bundleHash` -- undefined
 * for anything short of that (no pin, a corrupt one, or one that fails
 * re-verification). Re-verifies the tree independently when called on its
 * own, for the direct callers and tests that want a manifest and nothing
 * else; `electron/serve.ts`'s `registerServingFor` calls `resolveVerifiedBundle`
 * once instead, and reuses its result.
 */
export async function verifiedManifestFor (storage: LoaderStorage, origin: string): Promise<Manifest | undefined> {
  const resolved = await resolveVerifiedBundle(storage, origin)
  return resolved.ok ? resolved.manifest : undefined
}

/**
 * Answers true when the files of the origin's bundle have been verified, false when they failed: asked before any request is
 * answered, until it has said true. A false answer is final for the run (`verifyOnFirstUse` holds it).
 */
export type BeforeFirstAnswer = () => Promise<boolean>

/**
 * Builds the request handler for one app's own origin from the pin and the manifest `resolved` holds, or resolves them itself with
 * `resolveVerifiedBundle`, which hashes the whole pinned tree here, once, before the handler exists.
 *
 * A pin that fails to parse, or a tree that fails verification, is not a thrown error: it produces a handler that denies every
 * request, since a caller registering this against `session.protocol.handle` has no other sensible outcome to hand Electron for a
 * scheme it must now answer for. The same holds for a `beforeFirstAnswer` that says false: every request of the origin, a
 * third-party one included, is denied, because the origin is already registered and must never fall through to the network.
 */
export async function createAppRequestHandler (
  storage: LoaderStorage,
  origin: string,
  grantedConnectPatterns?: GrantedConnectPatterns,
  grantedSecurePatterns?: GrantedSecurePatterns,
  authoriseReach?: AuthoriseReach,
  reachDial?: ReachDial,
  recordCoverage?: RecordPinCoverage,
  reserveReachSlot?: ReserveReachSlot,
  releaseReachSlot?: ReleaseReachSlot,
  retainedAssets?: ReadonlyMap<string, string>,
  /**
   * An already-resolved bundle, from a caller (`registerServingFor`) that already ran `resolveVerifiedBundle` or
   * `resolveBundleAtStart` itself for its OWN reason (early grant hydration, A158) -- passing it here means this function's own
   * whole-tree hash never runs a second time over the same bytes. Every other caller -- every test in this directory,
   * `dev-serve.ts` -- omits it and this resolves the bundle itself; passing it is an optimisation, never a second, unverified
   * path in: an `ok: false` result here still denies every request, the same as if this function had resolved it directly.
   */
  preResolved?: VerifiedBundleResult,
  grantedMediaSources?: GrantedMediaSources,
  /** Given with a `preResolved` that did not hash the whole tree: every request waits for this, and is denied when it says false. */
  beforeFirstAnswer?: BeforeFirstAnswer,
  /** The shared copies of libraries this app's declared modules are served from when held; absent in a private session, so every module is the app's own. */
  libraries?: LibrarySource
): Promise<AppRequestHandler> {
  const resolved = preResolved ?? await resolveVerifiedBundle(storage, origin)
  if (!resolved.ok) {
    return async () => refusal(resolved.reason)
  }
  const { pin, manifest } = resolved
  let treeVerified = beforeFirstAnswer === undefined

  const entryPath = entryCanonicalPath(origin, manifest.entry)
  const ownRedirectHeaders: OwnRedirectHeaders = async (target) => {
    const [connect, secure, media] = await Promise.all([grantedConnectPatterns?.() ?? [], grantedSecurePatterns?.() ?? [], grantedMediaSources?.() ?? {}])
    const to = resolveRequestPath(entryPath, pin, target, true, retainedAssets)
    const path = !to.ok ? '' : 'redirectTo' in to ? to.destinationFile ?? to.redirectTo : to.canonicalPath
    return { 'content-type': contentTypeFor(path), ...policyHeaders(connect, secure, manifest.crossOriginIsolated === true, media) }
  }
  const reachOptions: ReachOptions = { appOrigin: origin, redirects: createRedirectChains(), ownRedirectHeaders }
  const retainedVerdicts: RetainedVerdicts = new Map()
  // A copy already held is linked before any response exists, so no open response has its file replaced under it.
  if (libraries !== undefined) await linkPinnedModules(storage, libraries, origin, manifest)
  const libraryRoutes = libraries === undefined ? undefined : createLibraryRoutes(storage, origin, manifest, libraries)

  return async (request: Request): Promise<Response> => {
    // Before anything else, a request for a third party included: this origin is registered, so a request it is not answered
    // would go on to whatever the network serves, and the pinned files are not yet known to be the ones that were pinned.
    if (!treeVerified) {
      if (beforeFirstAnswer === undefined || !await beforeFirstAnswer()) return refusal(FAILED_VERIFICATION)
      treeVerified = true
    }

    // Every https/http request inside this app's OWN partition passes
    // through here, not only requests to this app's own origin -- Electron's
    // protocol.handle intercepts the whole scheme for the session
    // (confirmed against electron/electron's protocol_registry.cc), and
    // nothing about registering a handler for 'https' scopes it to one
    // host. A page in its own partition fetching a THIRD-PARTY https URL is
    // handled by fetchThirdParty below, on the SAME live-authorisation
    // terms `orivon.net.connectSecure` itself uses -- never proxied on the
    // strength of anything this handler already trusted for its OWN origin
    // (docs/open-questions.md A143).
    if (originFromUrl(request.url) !== origin) {
      return await fetchThirdParty(request, authoriseReach, reachDial, recordCoverage, reserveReachSlot, releaseReachSlot, reachOptions)
    }

    const again = reloadAfterChain(request, reachOptions.redirects)
    if (again !== undefined) return again
    const resolved = resolveRequestPath(entryPath, pin, request.url, isNavigationRequest(request), retainedAssets)
    if (!resolved.ok) {
      recordCoverage?.('denied')
      return refusal(resolved.reason)
    }

    const connectPatterns = grantedConnectPatterns === undefined ? [] : await grantedConnectPatterns()
    const securePatterns = grantedSecurePatterns === undefined ? [] : await grantedSecurePatterns()
    const mediaSources = grantedMediaSources === undefined ? {} : await grantedMediaSources()
    if ('redirectTo' in resolved) return redirectResponse(resolved, connectPatterns, securePatterns, manifest.crossOriginIsolated === true, mediaSources)

    const shared = resolved.retainedLeaf === undefined ? await libraryRoutes?.servable(resolved.canonicalPath) : undefined
    const opened = shared === undefined ? await openServable(storage, origin, resolved.canonicalPath, resolved.retainedLeaf, retainedVerdicts) : { ok: true as const, file: shared }
    const servable = opened.ok && shared === undefined && libraryRoutes !== undefined && resolved.retainedLeaf === undefined ? { ok: true as const, file: libraryRoutes.ownFile(opened.file) } : opened
    if (!servable.ok) {
      recordCoverage?.('denied')
      return refusal(servable.reason)
    }

    const response = buildResponse(servable.file, request, connectPatterns, securePatterns, manifest.crossOriginIsolated === true, mediaSources)
    // A175: record what was actually SENT -- a Range request serves only a
    // slice, and a 416 serves no body at all, a KNOWN zero rather than a size
    // that could not be measured (pin-coverage.ts's `bytesIncomplete`).
    recordCoverage?.('pinned', response.status === 416 ? 0 : contentLengthOf(response))
    return response
  }
}
