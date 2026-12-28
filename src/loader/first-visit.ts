// The reads a first visit to a published app is made of (ADR-0074, ADR-0075): the manifest alone, so the
// person is asked before any file is downloaded; the tree the site declares, read beside the question; the
// serving of the origin from the verifier before its pin; and, in the background, the whole bundle held in
// staging until the caller decides whether to install it. Nothing here pins or registers: that is
// `Loader.installFetched`, which the caller runs once it has judged the files.

import type { Manifest } from '../contracts/index.js'
import type { BundleTree } from '../broker/policy/bundle-hash.js'
import { MAX_ASSET_BYTES } from '../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../broker/policy/canonical-path.js'
import { originFromUrl } from '../broker/policy/origin.js'
import { contentCid } from '../broker/policy/pin.js'
import type { ContentAddress } from '../broker/policy/pin.js'
import { MAX_DDOC_BYTES, fetchDdocDeclaration } from './ddoc-declaration.js'
import type { DdocDeclaration } from './ddoc-declaration.js'
import { fetchBundle } from './fetch/bundle.js'
import type { LibrarySource } from './library-modules.js'
import type { Fetch } from './fetch/budget.js'
import { BUNDLE_TIMEOUT_MS, ByteBudget, UNANSWERED_BUNDLE_BYTES } from './fetch/budget.js'
import type { FetchBundleRejected } from './fetch/budget.js'
import { ensurePublicUnicastOrigin } from './fetch/install-origin.js'
import { retryBackoffFor, retryTransient } from './fetch/retry.js'
import type { StagedAsset } from './fetch/bundle.js'
import { PRIORITY_BACKGROUND, PRIORITY_HEADER, pinnedToContent } from './fetch/content-root.js'
import { fetchManifestAtRoot } from './fetch/manifest-at-root.js'
import type { ManifestAtRoot } from './fetch/manifest-at-root.js'
import type { CreateLoaderOptions } from './index.js'
import { clearStagingOf } from './cache/storage.js'
import { leafOf } from './leaf-hash.js'
import type { LoadRejected } from './load-result.js'
import type { LiveBundle, LiveHooks } from './serve/live-serve.js'
import { servedByVerifier } from './fetch/verifier-origin.js'
import { PageReads } from './fetch/page-reads.js'
import { parsePending, pendingRecord } from './pending-consent.js'
import type { PendingConsent } from './pending-consent.js'

interface InstallOriginRefusal { readonly ok: false, readonly reason: string }

/**
 * Files of a first visit's download asked of the verifier at once, until the app's pages have been served and gone
 * quiet (fetch/page-reads.ts). Chromium keeps six connections to one host for the browser's own requests, among them
 * the reads that serve the app's page, and a large file holds one for as long as it takes: two leave the page four.
 */
export const BESIDE_PAGE_CONCURRENCY = 2

/** `fetch` for a download kept for later beside a page that is loading. Marks only what the verifier serves: no other host is told. */
function behindThePage (fetch: Fetch): Fetch {
  return async (url, pinnedAddresses, signal, headers) => await fetch(url, pinnedAddresses, signal, servedByVerifier(url) ? { ...headers, [PRIORITY_HEADER]: PRIORITY_BACKGROUND } : headers)
}

/** What the manifest of a first visit says. `website`: the content was proven to have none. `unread`: the read failed, which proves nothing. */
export type FirstManifest =
  | {
    readonly kind: 'app'
    readonly canonicalOrigin: string
    readonly manifest: Manifest
    /** The manifest as received, so the bundle fetched later can be checked to carry the same one. */
    readonly bytes: Uint8Array
    /** The root the name led to when the manifest was read, and the root the bundle is then fetched from. */
    readonly content: ContentAddress | undefined
  }
  | { readonly kind: 'website' }
  | { readonly kind: 'unread', readonly reason: string }

export type FirstManifestApp = Extract<FirstManifest, { kind: 'app' }>

export type FirstBundle =
  | {
    readonly ok: true
    readonly canonicalOrigin: string
    readonly manifest: Manifest
    readonly tree: BundleTree
    readonly entries: readonly StagedAsset[]
    /** What the site publishes as its own hash tree, or `undefined` when it publishes nothing readable. */
    readonly declaration: DdocDeclaration | undefined
    readonly content: ContentAddress | undefined
    /** Ends the bundle's staging area when it is not going to be installed. */
    readonly discard: () => Promise<void>
  }
  /**
   * `transient`: the download failed in a way that may pass (a gateway's 502, a dropped connection, a manifest that
   * moved meanwhile) after its attempts. `tooLarge`: a file or the bundle is over a cap. `integrity`: the verifier
   * proved the content is not what its address names. `moved`: the verifier answered that the name now leads to another root than the one asked for. Any other failure is simply a download that did not finish.
   */
  | { readonly ok: false, readonly reason: string, readonly transient?: true, readonly tooLarge?: true, readonly integrity?: true, readonly moved?: true }

/**
 * What a site's declared tree (`/.well-known/orivon-ddoc.json`) gives a first visit to check files against.
 * `none`: the site publishes nothing readable, so its files are let in on Orivon's own checks alone. `mismatch`:
 * the tree gives the manifest the person was asked about another leaf, or none. `failed`: it could not be read,
 * which is no leave to skip the check (`integrity`: the verifier proved the content is not what its address names).
 */
export type FirstDeclaration =
  | { readonly kind: 'declared', readonly declaration: DdocDeclaration }
  | { readonly kind: 'none' }
  | { readonly kind: 'mismatch', readonly differing: readonly string[] }
  | { readonly kind: 'failed', readonly reason: string, readonly integrity?: true }

export interface FirstVisitApi {
  /**
   * The tree the site declares for the app `read` described, read from the same root and with the same retries a
   * download gets, and compared with the manifest bytes already in hand. Reads that file and no other. Never throws.
   */
  readDeclaration(read: FirstManifestApp, signal?: AbortSignal): Promise<FirstDeclaration>
  /**
   * Has the origin's own partition answer for it from the verifier, so a tab opened on it before its files are
   * pinned runs as the app, every file checked against `declaration` as it is served. `false`: this run has no
   * way to (nothing was set up). `onBadData` is called once, when a file turns out not to be what was declared.
   */
  serveLive(read: FirstManifestApp, declaration: DdocDeclaration | undefined, hooks: LiveHooks): Promise<boolean>
  /** Ends what `serveLive` set up for an origin whose files turned out bad, or whose name moved, and forgets its consent record; a no-op for one served from its pin. */
  endLive(origin: string): Promise<void>
  /** Keeps, across a restart, that the person allowed this manifest at this root with this declared tree, until the pin lands or the app is taken away. */
  rememberConsent(read: FirstManifestApp, declaration: DdocDeclaration | undefined): Promise<void>
  /** The consents whose pin has not landed, ready to be served live again; a record whose pin exists, or that cannot be read, is dropped. */
  pendingConsents(): Promise<readonly PendingConsent[]>
  /**
   * The manifest of the app at `hintedUrl`'s origin and nothing else of its files. Never throws. `boundMs`
   * stops waiting for an answer after that long and reads as `unread`; the read itself goes on and keeps what
   * it learns (a verified absence is remembered per root).
   */
  readManifest(hintedUrl: string, boundMs?: number): Promise<FirstManifest>
  /**
   * Downloads every file of the app `read` described, from the same root, into staging. Nothing is
   * pinned, registered or served. Fails when a file cannot be downloaded, and when the manifest it
   * received is not the one `read` holds. `answered`: the person has said yes already, and a library module
   * declared there that this computer holds is then not asked of the site (before the answer the site is asked
   * for every file, so it cannot tell what is held).
   */
  fetchForInstall(read: FirstManifestApp, hintedUrl: string, signal?: AbortSignal, answer?: AbortSignal): Promise<FirstBundle>
}

/** `read`, or an `unread` once `ms` have passed; the read is left running. */
async function withinBound (read: Promise<ManifestAtRoot>, ms: number): Promise<ManifestAtRoot> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<ManifestAtRoot>((resolve) => { timer = setTimeout(() => { resolve({ kind: 'unread', reason: `the manifest was not read within ${String(ms / 1000)} s` }) }, ms) })
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}

type ContentOf = (origin: string | null) => Promise<ContentAddress | undefined | LoadRejected>

export function createFirstVisit (
  options: CreateLoaderOptions,
  contentOf: ContentOf,
  manifestAt: (origin: string, cid: string) => Promise<ManifestAtRoot>
): FirstVisitApi {
  async function readManifest (hintedUrl: string, boundMs?: number): Promise<FirstManifest> {
    const origin = originFromUrl(hintedUrl)
    if (origin === null) return { kind: 'unread', reason: `not a valid app origin: ${hintedUrl}` }
    const content = await contentOf(origin)
    if (content !== undefined && 'outcome' in content) return { kind: 'unread', reason: content.reason }
    const asked = content === undefined
      ? fetchManifestAtRoot(options.fetch, options.resolve, origin, undefined)
      : manifestAt(origin, contentCid(content))
    const read = boundMs === undefined ? await asked : await withinBound(asked, boundMs)
    if (read.kind !== 'app') return read
    return { kind: 'app', canonicalOrigin: origin, manifest: read.manifest, bytes: read.bytes, content }
  }

  /** By origin, from the first download or serving of it until it stops being served. */
  const pageReads = new Map<string, PageReads>()
  function pageReadsOf (origin: string): PageReads {
    let reads = pageReads.get(origin)
    if (reads === undefined) pageReads.set(origin, reads = new PageReads())
    return reads
  }
  /** The origins served live to a page that is loading them, until they stop being served: a download of one of them has a page to stand behind. */
  const servedToPage = new Set<string>()

  async function fetchForInstall (read: FirstManifestApp, hintedUrl: string, signal?: AbortSignal, answer?: AbortSignal): Promise<FirstBundle> {
    const origin = read.canonicalOrigin
    // Nothing is asked until the page it stands behind has asked for its first file: a read of the download that starts first holds a connection the page's own files then wait for.
    // Only an origin that is served to a page has one; a download of any other (a site's first look, an ordinary host) starts at once.
    if (servedToPage.has(origin)) await pageReadsOf(origin).began(signal)
    const besidePage = servedByVerifier(origin) ? { atFirst: { concurrency: BESIDE_PAGE_CONCURRENCY, until: pageReadsOf(origin).quiet } } : {}
    const limits = { assetBytes: MAX_ASSET_BYTES, bundleBytes: UNANSWERED_BUNDLE_BYTES, strictDeclaration: true, ...besidePage, ...(answer === undefined ? {} : { answer }), ...(signal === undefined ? {} : { signal }) }
    const libraries: LibrarySource | undefined = answer?.aborted === true ? options.libraries : undefined
    const fetched = await fetchBundle(behindThePage(pinnedToContent(options.fetch, read.content)), hintedUrl, options.resolve, options.storage, limits, undefined, libraries)
    if (!fetched.ok) {
      const kind: Partial<Pick<FetchBundleRejected, 'transient' | 'tooLarge' | 'integrity' | 'status'>> = 'notModified' in fetched ? {} : fetched
      const moved = servedByVerifier(read.canonicalOrigin) && kind.status === 409
      return { ok: false, reason: fetched.reason, ...(kind.transient === true ? { transient: true as const } : {}), ...(kind.tooLarge === true ? { tooLarge: true as const } : {}), ...(kind.integrity === true ? { integrity: true as const } : {}), ...(moved ? { moved: true as const } : {}) }
    }
    const discard = async (): Promise<void> => {
      await clearStagingOf(options.storage, fetched.canonicalOrigin, fetched.entries).catch((error: unknown) => {
        console.error('[loader] could not clear a discarded bundle\'s staging area', fetched.canonicalOrigin, error)
      })
    }
    const shown = await leafOf(MANIFEST_PATH, read.bytes.length, [read.bytes])
    if (fetched.tree.assets.find((asset) => asset.path === MANIFEST_PATH)?.leaf !== shown) {
      await discard()
      return { ok: false, reason: `${fetched.canonicalOrigin}'s manifest changed while the app was being downloaded`, transient: true }
    }
    return { ok: true, canonicalOrigin: fetched.canonicalOrigin, manifest: fetched.manifest, tree: fetched.tree, entries: fetched.entries, declaration: fetched.declaration, content: read.content, discard }
  }

  async function readDeclaration (read: FirstManifestApp, signal?: AbortSignal): Promise<FirstDeclaration> {
    const origin = read.canonicalOrigin
    const guard = await ensurePublicUnicastOrigin(origin, options.resolve).catch((error: unknown): InstallOriginRefusal => ({ ok: false, reason: error instanceof Error ? error.message : String(error) }))
    if (!guard.ok) return { kind: 'failed', reason: guard.reason }
    const controller = new AbortController()
    const forwardLeft = (): void => { controller.abort() }
    if (signal?.aborted === true) controller.abort()
    signal?.addEventListener('abort', forwardLeft, { once: true })
    const timer = setTimeout(() => { controller.abort() }, BUNDLE_TIMEOUT_MS)
    try {
      const fetchFn = pinnedToContent(options.fetch, read.content)
      const fetched = await retryTransient(async () => await fetchDdocDeclaration(fetchFn, origin, guard.addresses, new ByteBudget(MAX_DDOC_BYTES), controller.signal, true), retryBackoffFor(origin), controller.signal)
      if (fetched !== undefined && 'ok' in fetched) return { kind: 'failed', reason: fetched.reason, ...(fetched.integrity === true ? { integrity: true as const } : {}) }
      if (fetched === undefined) return { kind: 'none' }
      const shown = await leafOf(MANIFEST_PATH, read.bytes.length, [read.bytes])
      if (fetched.leaves.find((entry) => entry.path === MANIFEST_PATH)?.leaf !== shown) return { kind: 'mismatch', differing: [MANIFEST_PATH] }
      return { kind: 'declared', declaration: fetched }
    } catch (error) {
      return { kind: 'failed', reason: error instanceof Error ? error.message : String(error) }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forwardLeft)
    }
  }

  async function serveLive (read: FirstManifestApp, declaration: DdocDeclaration | undefined, hooks: LiveHooks): Promise<boolean> {
    if (options.serveLive === undefined) return false
    const origin = read.canonicalOrigin
    let fetchNetwork: LiveBundle['fetchNetwork']
    if (!servedByVerifier(origin)) {
      // An ordinary host is reached from main as every install reaches it, through the same guard and the same fetch.
      let guard: Promise<Awaited<ReturnType<typeof ensurePublicUnicastOrigin>>> | undefined
      fetchNetwork = async (url, init) => {
        // Only a passing check is kept: a name that could not be looked up is looked up again at the next request.
        const asking = guard ??= ensurePublicUnicastOrigin(origin, options.resolve)
        const forget = (): void => { if (guard === asking) guard = undefined }
        const checked = await asking.catch((error: unknown) => { forget(); throw error })
        if (!checked.ok) { forget(); throw new Error(checked.reason) }
        return await options.fetch(url, checked.addresses, init.signal, init.headers)
      }
    }
    // Marked before the handler is in place, so a download that starts while it is being set up already waits for the page.
    if (fetchNetwork === undefined) servedToPage.add(origin)
    try {
      await options.serveLive({ origin, manifest: read.manifest, declaration, content: contentCid(read.content), ...(fetchNetwork === undefined ? { pageReads: pageReadsOf(origin) } : { fetchNetwork }), ...hooks })
    } catch (error) {
      servedToPage.delete(origin)
      throw error
    }
    return true
  }

  async function endLive (origin: string): Promise<void> {
    // The pages are over: a download held for their first read starts, and one held to two files is let go.
    pageReads.get(origin)?.over()
    pageReads.delete(origin)
    servedToPage.delete(origin)
    await options.storage.writePending(origin, undefined).catch((error: unknown) => { console.error('[loader] could not forget a consent record', origin, error) })
    await options.endLive?.(origin)
  }

  async function rememberConsent (read: FirstManifestApp, declaration: DdocDeclaration | undefined): Promise<void> {
    await options.storage.writePending(read.canonicalOrigin, pendingRecord(read, declaration, options.now()))
  }

  async function pendingConsents (): Promise<readonly PendingConsent[]> {
    const found: PendingConsent[] = []
    for (const origin of await options.storage.listPendingOrigins()) {
      const consent = parsePending(await options.storage.readPending(origin))
      if (consent === undefined || (await options.storage.readPin(origin)) !== undefined) {
        // A pin beside it means the install finished and the record outlived it; no pin and no record that reads is no consent.
        await options.storage.writePending(origin, undefined).catch(() => {})
        continue
      }
      found.push(consent)
    }
    return found
  }

  return { readManifest, fetchForInstall, readDeclaration, serveLive, endLive, rememberConsent, pendingConsents }
}
