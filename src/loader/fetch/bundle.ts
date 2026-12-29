// Fetches a manifest and its declared assets, and turns them into a hashed,
// entry-checked BundleTree: (fetch, hintedUrl) in, a validated bundle out.
// The asset list is never supplied by a caller -- it is read off the
// manifest itself (manifest.entry unioned with manifest.assets, ADR-0011)
// once this file has fetched and parsed it, since the passive discovery
// trigger this exists for (README.md) never has anything but hintedUrl to
// start from. Every byte goes to the fetch's own staging area as it arrives
// and is hashed from there (fetch/asset.ts): nothing is held whole in
// memory. The site's own published hash tree (ddoc-declaration.ts) is
// fetched too and handed on beside the computed tree, never compared here:
// it decides nothing about whether the bundle loads. TOFU vs.
// decideUpdate() branching and persistence are index.ts's job, not this
// file's -- why this file exists on its own: README.md, Design notes.

import type { Manifest } from '../../contracts/index.js'
import { MAX_ASSET_BYTES, bundleTreeFromLeaves } from '../../broker/policy/bundle-hash.js'
import type { BundleTree } from '../../broker/policy/bundle-hash.js'
import { MANIFEST_PATH, MAX_BUNDLE_ENTRIES } from '../../broker/policy/canonical-path.js'
import type { Resolver } from '../../broker/policy/connect.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { ensurePublicUnicastOrigin } from './install-origin.js'
import type { InstallOriginResult } from './install-origin.js'
import { isOrivonErrorLike } from '../../broker/errors.js'
import { MAX_MANIFEST_BYTES, describeValue, parseManifest } from '../manifest/manifest.js'
import { BUNDLE_TIMEOUT_MS, ByteBudget, LEAST_BYTES_PER_SECOND, NOT_MODIFIED, fetchWithBudget, joinChunks, raceAbort, rejected, tooLargeRejected } from './budget.js'
import type { Fetch, FetchBundleRejected } from './budget.js'
import { retryBackoffFor, retryTransient } from './retry.js'
import { ReadOrder, collectForScan } from './read-order.js'
import { FETCH_CONCURRENCY, entryCanonicalPath, fetchAssetToStaging, forEachBounded, stageBytes } from './asset.js'
import type { SharedModules, StagedAsset } from './asset.js'
import { fetchDdocDeclaration } from '../ddoc-declaration.js'
import { libraryModules } from '../library-modules.js'
import type { LibrarySource } from '../library-modules.js'
import type { DdocDeclaration } from '../ddoc-declaration.js'
import type { LoaderStorage } from '../cache/storage.js'
import { conditionalHeaders, validatorsFrom } from './update-check.js'
import type { ManifestValidators } from './update-check.js'

export type { Fetch, FetchResponse } from './budget.js'
export type { StagedAsset } from './asset.js'
export { entryCanonicalPath } from './asset.js'
export { BUNDLE_TIMEOUT_MS, FETCH_IDLE_TIMEOUT_MS, VERIFIER_IDLE_TIMEOUT_MS } from './budget.js'

export interface FetchBundleOk {
  readonly ok: true
  readonly canonicalOrigin: string
  readonly manifest: Manifest
  readonly tree: BundleTree
  /** Every leaf, manifest included, waiting in the fetch's staging area -- see StagedAsset. */
  readonly entries: readonly StagedAsset[]
  /** The manifest response's validators, for the next check to be conditional on. */
  readonly validators?: ManifestValidators
  /** What the site publishes at DDOC_PATH, `undefined` when it publishes nothing readable. Never checked against `tree` here. */
  readonly declaration: DdocDeclaration | undefined
}

/**
 * The host answered a conditional manifest request with 304: nothing was
 * downloaded. `ok: false`, so a caller that does not look for
 * `notModified` treats it as a failed fetch, never as a bundle.
 */
export interface FetchBundleNotModified {
  readonly ok: false
  readonly notModified: true
  readonly reason: string
}

export type { FetchBundleRejected } from './budget.js'
export type FetchBundleResult = FetchBundleOk | FetchBundleRejected | FetchBundleNotModified

/** The byte caps one fetch enforces, beside the room the disk has. */
export interface FetchLimits {
  /** Injectable only so a test can exercise it without tens of MiB of fixture. */
  readonly assetBytes: number
  /** The most the whole bundle may take; absent, what the disk has room for. */
  readonly bundleBytes?: number
  /** Aborts when the person says yes to the app: `bundleBytes` no longer holds from then on, for a download already running too. */
  readonly answer?: AbortSignal
  /** Pauses between attempts at a file that met a transient fault; `retryBackoffFor`'s when absent. */
  readonly retryBackoffMs?: readonly number[]
  /** The caller must judge the site's declared tree, so one that could not be downloaded fails the fetch instead of reading as "not published" (ADR-0074). */
  readonly strictDeclaration?: boolean
  /** The caller left: aborting it stops the download at once and fails it. */
  readonly signal?: AbortSignal
  /** Assets asked for at once until `until` settles, fewer than the `FETCH_CONCURRENCY` asked for from then on and when absent. */
  readonly atFirst?: { readonly concurrency: number, readonly until: Promise<unknown> }
}

const DEFAULT_LIMITS: FetchLimits = { assetBytes: MAX_ASSET_BYTES }

/** Fetches the manifest into memory (it is bounded by MAX_MANIFEST_BYTES) and stages it like any other leaf. */
async function fetchManifest (
  fetchFn: Fetch,
  canonicalOrigin: string,
  pinnedAddresses: readonly string[],
  storage: LoaderStorage,
  area: string,
  budget: ByteBudget,
  bundleSignal: AbortSignal,
  validators: ManifestValidators | undefined,
  retryBackoffMs: readonly number[]
): Promise<{ readonly manifest: Manifest, readonly staged: StagedAsset, readonly validators: ManifestValidators | undefined } | FetchBundleRejected | FetchBundleNotModified> {
  // Always exactly `<origin>${MANIFEST_PATH}` (capability-api.md "How a URL
  // becomes an app"), never a path component of `hintedUrl`: bundleTree()
  // rejects any bundle with no leaf at that literal path anyway.
  const manifestUrl = `${canonicalOrigin}${MANIFEST_PATH}`
  let chunks: Uint8Array[] = []
  const fetched = await retryTransient(async () => {
    chunks = []
    return await fetchWithBudget(fetchFn, manifestUrl, pinnedAddresses, MAX_MANIFEST_BYTES, budget, 'manifest', bundleSignal,
      async (chunk) => { chunks.push(chunk) }, validators === undefined ? undefined : conditionalHeaders(validators))
  }, retryBackoffMs, bundleSignal)
  if ('ok' in fetched) return fetched
  if (validators !== undefined && fetched.response.status === NOT_MODIFIED) {
    return { ok: false, notModified: true, reason: `the manifest for ${canonicalOrigin} is unchanged since the last check` }
  }

  const bytes = joinChunks(chunks, fetched.byteLength)

  const parsed = parseManifest(new TextDecoder('utf-8', { fatal: false }).decode(bytes))
  if (!parsed.ok) return rejected(parsed.reason)
  warnIgnoredFields(canonicalOrigin, parsed.ignoredFields)
  for (const note of parsed.ignoredIntegrations) console.warn(`[loader] ${canonicalOrigin}'s manifest: ${note}`)
  try {
    const staged = await stageBytes(storage, canonicalOrigin, area, MANIFEST_PATH, bytes)
    return { manifest: parsed.manifest, staged, validators: validatorsFrom(fetched.response) }
  } catch (error) {
    console.error('[loader] could not stage the manifest', canonicalOrigin, error)
    return rejected(`the manifest for ${canonicalOrigin} could not be written to local storage`)
  }
}

/** The library modules `manifest` declares, for the fetch to stage from `libraries`; nothing when no copies are offered or none is declared. */
function sharedModulesOf (canonicalOrigin: string, manifest: Manifest, libraries: LibrarySource | undefined): { readonly shared?: SharedModules } {
  if (libraries === undefined) return {}
  const hashes = new Map([...libraryModules(canonicalOrigin, manifest)].map(([path, ref]) => [path, ref.sha256]))
  return hashes.size === 0 ? {} : { shared: { hashes, pathOf: libraries.pathOf } }
}

const MAX_NAMED_IGNORED_FIELDS = 20

function warnIgnoredFields (canonicalOrigin: string, ignored: readonly string[]): void {
  if (ignored.length === 0) return
  const named = ignored.slice(0, MAX_NAMED_IGNORED_FIELDS).map(describeValue).join(', ')
  const more = ignored.length > MAX_NAMED_IGNORED_FIELDS ? `, and ${String(ignored.length - MAX_NAMED_IGNORED_FIELDS)} more` : ''
  console.warn(`[loader] ${canonicalOrigin}'s manifest has top-level field(s) this version of Orivon does not recognise; ignored: ${named}${more}`)
}

/**
 * `hintedUrl` is all a passive discovery trigger ever has -- the asset list
 * is read off the manifest itself, once it is fetched below, never supplied
 * by a caller. See README.md, Design notes.
 *
 * Stages into a staging area of its own, so another fetch of the same origin
 * running meanwhile neither sees nor deletes these files. On success the staged
 * entries are the caller's (index.ts installs or discards them, either way
 * ending the area with `clearStagingOf`); on any rejection the area is cleared
 * here.
 *
 * `validators` (update-check.ts) makes the manifest request conditional; a
 * 304 then ends the fetch as `notModified`, before any asset is requested.
 *
 * `libraries`: the shared copies a declared library module is staged from, instead
 * of being asked of the site, when one is held. Passed only for a site already kept
 * or answered yes (library-modules.ts's `librariesForKept`).
 */
export async function fetchBundle (
  fetchFn: Fetch,
  hintedUrl: string,
  resolveFn: Resolver,
  storage: LoaderStorage,
  limits: FetchLimits = DEFAULT_LIMITS,
  validators?: ManifestValidators,
  libraries?: LibrarySource
): Promise<FetchBundleResult> {
  const canonicalOrigin = originFromUrl(hintedUrl)
  if (canonicalOrigin === null) return rejected(`hintedUrl is not a valid app origin: ${hintedUrl}`)

  // BUNDLE_TIMEOUT_MS's one clock for the WHOLE operation, started BEFORE
  // the install-origin guard's own `await`: `resolveFn` carries no timeout
  // of its own, so a guard call outside this window could hang forever
  // against a stalling nameserver. Also aborted by the first failing asset,
  // so its siblings stop instead of downloading for nothing.
  const bundleController = new AbortController()
  const forwardLeft = (): void => { bundleController.abort() }
  if (limits.signal?.aborted === true) bundleController.abort()
  limits.signal?.addEventListener('abort', forwardLeft, { once: true })
  const budget = new ByteBudget(limits.answer?.aborted === true ? Infinity : limits.bundleBytes ?? Infinity)
  let room = Infinity
  // Whichever is less from here on: the disk's room, or the caller's cap until the answer lifts it.
  const settle = (): void => { budget.allow(Math.min(room, limits.answer?.aborted === true ? Infinity : limits.bundleBytes ?? Infinity)) }
  limits.answer?.addEventListener('abort', settle, { once: true })
  const startedAt = Date.now()
  let bundleTimer: ReturnType<typeof setTimeout>
  // The deadline moves with what has arrived, so it is looked at again each time it is reached.
  const atDeadline = (): void => {
    const left = startedAt + BUNDLE_TIMEOUT_MS + budget.taken / LEAST_BYTES_PER_SECOND * 1000 - Date.now()
    if (left > 0) bundleTimer = setTimeout(atDeadline, left)
    else bundleController.abort()
  }
  bundleTimer = setTimeout(atDeadline, BUNDLE_TIMEOUT_MS)
  try {
    room = await storage.room()
    settle()
    return await fetchStaged(fetchFn, canonicalOrigin, resolveFn, storage, limits, budget, bundleController, validators, libraries)
  } finally {
    clearTimeout(bundleTimer)
    limits.signal?.removeEventListener('abort', forwardLeft)
    limits.answer?.removeEventListener('abort', settle)
  }
}

async function fetchStaged (
  fetchFn: Fetch,
  canonicalOrigin: string,
  resolveFn: Resolver,
  storage: LoaderStorage,
  limits: FetchLimits,
  budget: ByteBudget,
  bundleController: AbortController,
  validators: ManifestValidators | undefined,
  libraries: LibrarySource | undefined
): Promise<FetchBundleResult> {
  // T12/A46, install-origin.ts -- checked before any network request below.
  // raceAbort gives up waiting once the deadline fires; it cannot force an
  // uncooperative `resolveFn` to stop (its own doc, A52).
  let originResult: InstallOriginResult
  try {
    originResult = await raceAbort(
      ensurePublicUnicastOrigin(canonicalOrigin, resolveFn),
      bundleController.signal,
      () => new Error(`resolving the install origin's host exceeded the bundle's overall deadline of ${String(BUNDLE_TIMEOUT_MS)}ms`)
    )
  } catch (error) {
    return rejected(error instanceof Error ? error.message : String(error))
  }
  if (!originResult.ok) return rejected(originResult.reason)

  let area: string
  try {
    area = await storage.beginStaging(canonicalOrigin)
  } catch (error) {
    console.error('[loader] could not open a staging area', canonicalOrigin, error)
    return rejected(`the bundle for ${canonicalOrigin} could not be written to local storage`)
  }
  // The ONLY resolution this install performs: every fetch from here on gets these
  // SAME validated literals, never a fresh, unguarded re-resolution.
  let result: FetchBundleResult | undefined
  try {
    result = await fetchIntoArea(fetchFn, canonicalOrigin, originResult.addresses, storage, area, limits, budget, bundleController, validators, libraries)
    return result
  } finally {
    if (result === undefined || !result.ok) {
      await storage.clearStaging(canonicalOrigin, area).catch((error: unknown) => {
        console.error('[loader] could not clear a failed fetch\'s staging area', canonicalOrigin, error)
      })
    }
  }
}

async function fetchIntoArea (
  fetchFn: Fetch,
  canonicalOrigin: string,
  pinnedAddresses: readonly string[],
  storage: LoaderStorage,
  area: string,
  limits: FetchLimits,
  budget: ByteBudget,
  bundleController: AbortController,
  validators: ManifestValidators | undefined,
  libraries: LibrarySource | undefined
): Promise<FetchBundleResult> {
  const fetchedManifest = await fetchManifest(fetchFn, canonicalOrigin, pinnedAddresses, storage, area, budget, bundleController.signal, validators, retryBackoffFor(canonicalOrigin, limits.retryBackoffMs))
  if ('ok' in fetchedManifest) return fetchedManifest
  const { manifest } = fetchedManifest

  // ADR-0011: the manifest declares its own files; `entry` is unioned in as
  // a leaf like any other. manifest.ts's MAX_ASSETS already guarantees this
  // fits; kept so a bug there cannot become an oversized fetch loop here.
  const assetPaths = [manifest.entry, ...(manifest.assets ?? [])]
  if (assetPaths.length + 1 > MAX_BUNDLE_ENTRIES) {
    return tooLargeRejected(`bundle would have ${String(assetPaths.length + 1)} entries, more than MAX_BUNDLE_ENTRIES (${String(MAX_BUNDLE_ENTRIES)})`)
  }

  // Before any file: a declaration that cannot be read, once a caller must judge it, ends the fetch before the bundle comes down.
  const fetchedDeclaration = await retryTransient(async () => await fetchDdocDeclaration(fetchFn, canonicalOrigin, pinnedAddresses, budget, bundleController.signal, limits.strictDeclaration === true), retryBackoffFor(canonicalOrigin, limits.retryBackoffMs), bundleController.signal)
  if (fetchedDeclaration !== undefined && 'ok' in fetchedDeclaration) return fetchedDeclaration
  const declaration = fetchedDeclaration

  const context = { fetchFn, canonicalOrigin, area, pinnedAddresses, storage, budget, assetCap: limits.assetBytes, bundleSignal: bundleController.signal, retryBackoffMs: retryBackoffFor(canonicalOrigin, limits.retryBackoffMs), ...sharedModulesOf(canonicalOrigin, manifest, libraries) }
  const order = new ReadOrder(canonicalOrigin, assetPaths)
  const fetchOne = async (path: string, index: number): Promise<StagedAsset | FetchBundleRejected> => {
    const staged = await fetchAssetToStaging(context, path)
    if ('ok' in staged) return staged
    await noteMentionsOf(storage, canonicalOrigin, order, index, staged)
    return staged
  }
  // The entry alone first: what it names decides the order the others are read in (README.md, Design notes).
  order.take()
  const entry = await fetchOne(manifest.entry, 0)
  if ('ok' in entry) {
    bundleController.abort()
    return entry
  }
  const { atFirst } = limits
  const widen = atFirst === undefined ? undefined : { lanes: FETCH_CONCURRENCY - atFirst.concurrency, when: atFirst.until }
  const assets = await forEachBounded(assetPaths, atFirst?.concurrency ?? FETCH_CONCURRENCY, fetchOne, () => { bundleController.abort() }, () => order.take(), widen)
  if (!Array.isArray(assets)) return assets
  assets[0] = entry
  const entries = [fetchedManifest.staged, ...assets]

  let tree: BundleTree
  try {
    tree = await bundleTreeFromLeaves(entries)
  } catch (error) {
    if (isOrivonErrorLike(error)) return rejected(error.message)
    throw error // a bug in this file or bundle-hash.ts, not an untrusted-input outcome -- never swallowed
  }

  const entryPath = entryCanonicalPath(canonicalOrigin, manifest.entry)
  if (entryPath === null || !tree.assets.some((asset) => asset.path === entryPath)) {
    return rejected(`bundle has no leaf at the manifest's declared entry point: ${manifest.entry}`)
  }

  return { ok: true, canonicalOrigin, manifest, tree, entries, declaration, ...(fetchedManifest.validators !== undefined && { validators: fetchedManifest.validators }) }
}

/** Has `order` read the file just staged for the paths it names, if it wants that. A file that cannot be read back for it is only not read for it. */
async function noteMentionsOf (storage: LoaderStorage, canonicalOrigin: string, order: ReadOrder, index: number, staged: StagedAsset): Promise<void> {
  if (!order.reserveScan(index, staged.byteLength)) return
  try {
    const stream = await storage.readStaged(canonicalOrigin, staged.staged)
    if (stream !== undefined) order.noteMentions(index, await collectForScan(stream.chunks))
  } catch (error) {
    console.warn('[loader] could not read a staged file for the files it names', canonicalOrigin, error)
  }
}
