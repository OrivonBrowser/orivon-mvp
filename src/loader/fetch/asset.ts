// One declared asset, fetched straight into its fetch's staging area and
// hashed from there -- never held whole in memory -- plus the bounded pool
// fetch/bundle.ts runs every asset through. Split out of fetch/bundle.ts
// (Rule 2): that file owns the bundle, this one owns a single leaf.

import { createHash } from 'node:crypto'
import type { Hash } from 'node:crypto'
import { canonicalAssetPath } from '../../broker/policy/canonical-path.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { fetchWithBudget, rejected, tooLargeRejected } from './budget.js'
import type { ByteBudget, Fetch, FetchBundleRejected } from './budget.js'
import { inputOrder, mapBounded } from './bounded.js'
import type { WiderLanes } from './bounded.js'
import { retryTransient } from './retry.js'
import { leafOf } from '../leaf-hash.js'
import type { LoaderStorage, StagingWriter } from '../cache/storage.js'

/** Assets fetched at once, sharing one byte budget and one deadline. AI-recommended: a browser's own per-host connection limit is six. */
export const FETCH_CONCURRENCY = 4

/**
 * One leaf of a fetched bundle, waiting in its fetch's staging area:
 * `staged` names its bytes to `LoaderStorage.readStaged`/`commitStaged`.
 * The bytes themselves are never carried in memory.
 */
export interface StagedAsset {
  readonly path: string
  readonly byteLength: number
  readonly leaf: string
  readonly staged: string
}

/** Everything every asset fetch of one bundle shares. */
export interface AssetFetchContext {
  readonly fetchFn: Fetch
  readonly canonicalOrigin: string
  /** The fetch's own staging area (`LoaderStorage.beginStaging`). */
  readonly area: string
  readonly pinnedAddresses: readonly string[]
  readonly storage: LoaderStorage
  readonly budget: ByteBudget
  readonly assetCap: number
  readonly bundleSignal: AbortSignal
  /** Pauses between attempts at one asset. */
  readonly retryBackoffMs: readonly number[]
  /** The library modules of this bundle the computer may already hold: staged from the held copy when it is, fetched when it is not. */
  readonly shared?: SharedModules
}

/** The declared SHA-256 of each library module in a bundle, by canonical path, and where a held copy of one is. */
export interface SharedModules {
  readonly hashes: ReadonlyMap<string, string>
  /** The file of the copy held for this hash, or undefined when none is. */
  readonly pathOf: (sha256: string) => string | undefined
}

/**
 * `new URL(path, base)`, guarded: the constructor throws on a malformed
 * `path`, and nothing here may let that escape -- every rejection must come
 * back as a result. Exported for fetch/bundle.ts's own use (Rule 3).
 */
export function resolveUrl (path: string, base: string): string | null {
  try {
    return new URL(path, base).href
  } catch {
    return null
  }
}

/**
 * Resolves the app's entry point (or any declared path) to the canonical path bundleTree()'s
 * output must be checked against -- exact-string against `tree.assets`, never a second, looser
 * notion of "matches". Guarded via resolveUrl: validateEntry's own encoding walks `entry` one
 * segment at a time, a different algorithm from resolving the whole string here, so a string
 * that survives one is not proven to survive the other.
 */
export function entryCanonicalPath (canonicalOrigin: string, entry: string): string | null {
  const resolved = resolveUrl(entry, `${canonicalOrigin}/`)
  return resolved === null ? null : canonicalAssetPath(resolved)
}

/**
 * Streams `bytes` (already in hand, e.g. the manifest) into a staged file
 * and returns it as a StagedAsset -- the one place a leaf digest is paired
 * with a staged file, whichever way its bytes arrived.
 */
export async function stageBytes (storage: LoaderStorage, origin: string, area: string, path: string, bytes: Uint8Array): Promise<StagedAsset> {
  const writer = await storage.openStaged(origin, area)
  await writer.write(bytes)
  await writer.close()
  return { path, byteLength: bytes.length, leaf: await leafOf(path, bytes.length, [bytes]), staged: writer.id }
}

/** Extensions no host may legitimately answer with an HTML document. */
const NEVER_HTML = /\.(?:m?js|cjs|css|wasm|json)$/i

/**
 * True when a script, style, wasm or JSON asset came back as an HTML page:
 * an SPA host answers a missing file with `200` and its `index.html`, which
 * would otherwise be pinned under the script's name and fail at run time
 * with an opaque syntax error. Judged on `Content-Type`, and on the body's
 * first bytes for a host that sends none.
 */
function servedAsHtml (path: string, contentType: string | null, head: Uint8Array | undefined): boolean {
  if (!NEVER_HTML.test(path)) return false
  if (contentType !== null && contentType.split(';')[0]?.trim().toLowerCase() === 'text/html') return true
  const start = new TextDecoder().decode(head ?? new Uint8Array(0)).replace(/^\uFEFF/, '').trimStart().toLowerCase()
  return start.startsWith('<!doctype html') || start.startsWith('<html')
}

/**
 * Fetches one declared asset into staging. The origin check runs BEFORE any
 * request: `new URL(assetPath, base)` honours an absolute or
 * protocol-relative path ("https://attacker.example/x"), so without it a
 * crafted entry would trigger a real outbound request first. The canonical
 * path is the REQUESTED url's, never `response.url` (A141: real Electron's
 * net.fetch reports it as '' on every response) -- safe only because a
 * `Fetch` must never deliver a response from another origin (fetch/budget.ts,
 * `Fetch`'s own doc).
 */
export async function fetchAssetToStaging (ctx: AssetFetchContext, assetPath: string): Promise<StagedAsset | FetchBundleRejected> {
  return await retryTransient(async () => await fetchAssetOnce(ctx, assetPath), ctx.retryBackoffMs, ctx.bundleSignal)
}

async function fetchAssetOnce (ctx: AssetFetchContext, assetPath: string): Promise<StagedAsset | FetchBundleRejected> {
  const assetUrl = resolveUrl(assetPath, `${ctx.canonicalOrigin}/`)
  if (assetUrl === null) return rejected(`asset path is not a valid URL: ${assetPath}`)
  const requestedOrigin = originFromUrl(assetUrl)
  if (requestedOrigin !== ctx.canonicalOrigin) {
    return rejected(`asset ${assetPath} resolves to a different origin (${requestedOrigin ?? 'invalid'}) than the app's (${ctx.canonicalOrigin})`)
  }
  const canonicalPath = canonicalAssetPath(assetUrl)
  if (canonicalPath === null) return rejected(`asset ${assetPath} resolved to a URL with no canonical path: ${assetUrl}`)
  const held = await stageHeldModule(ctx, canonicalPath)
  if (held !== undefined) return held

  let writer
  try {
    writer = await ctx.storage.openStaged(ctx.canonicalOrigin, ctx.area)
  } catch (error) {
    console.error('[loader] could not open a staging file', ctx.canonicalOrigin, error)
    return rejected(`asset ${assetPath} could not be written to local storage`)
  }
  const staged = await stageAsset(ctx, assetPath, assetUrl, canonicalPath, writer)
  if ('ok' in staged) await discard(ctx, writer.id)
  return staged
}

/** Removes a staged file that is not kept: its bytes are back in the budget, so they may not stay on the disk. */
async function discard (ctx: AssetFetchContext, staged: string): Promise<void> {
  await ctx.storage.discardStaged(ctx.canonicalOrigin, staged).catch((error: unknown) => {
    console.error('[loader] could not remove an abandoned staged file', ctx.canonicalOrigin, error)
  })
}

async function stageAsset (ctx: AssetFetchContext, assetPath: string, assetUrl: string, canonicalPath: string, writer: StagingWriter): Promise<StagedAsset | FetchBundleRejected> {
  const label = `asset ${assetPath}`
  let head: Uint8Array | undefined
  const fetched = await fetchWithBudget(ctx.fetchFn, assetUrl, ctx.pinnedAddresses, ctx.assetCap, ctx.budget, label, ctx.bundleSignal,
    async (chunk) => { head ??= chunk.slice(0, 64); await writer.write(chunk) })
  try {
    await writer.close()
  } catch (error) {
    console.error('[loader] could not close a staging file', ctx.canonicalOrigin, error)
    if (!('ok' in fetched)) return rejected(`${label} could not be written to local storage`)
  }
  if ('ok' in fetched) return fetched
  if (servedAsHtml(canonicalPath, fetched.response.headers?.get('content-type') ?? null, head)) {
    return rejected(`${label} came back as an HTML page, not the file it names -- the host answers a missing file with its index page; declare only files it really serves`)
  }

  const stream = await ctx.storage.readStaged(ctx.canonicalOrigin, writer.id)
  if (stream === undefined) return rejected(`${label} could not be read back from local storage`)
  try {
    return { path: canonicalPath, byteLength: fetched.byteLength, leaf: await leafOf(canonicalPath, fetched.byteLength, stream.chunks), staged: writer.id }
  } catch (error) {
    console.error('[loader] could not hash a staged asset', ctx.canonicalOrigin, error)
    return rejected(`${label} could not be read back from local storage`)
  }
}

async function * hashing (chunks: AsyncIterable<Uint8Array>, hash: Hash): AsyncGenerator<Uint8Array> {
  for await (const chunk of chunks) {
    hash.update(chunk)
    yield chunk
  }
}

/**
 * A declared library module the computer holds, staged as a link to the held copy instead of being asked of the site.
 * It counts against the bundle's size as a downloaded file does, and nothing is staged once the fetch has ended.
 * Its bytes are read back from the staged file and must hash to the hash the manifest declares, in the one pass that
 * also gives its leaf; anything else (no copy, a copy that is not those bytes, a storage that cannot link) is
 * `undefined`, and the module is fetched as any other file.
 */
async function stageHeldModule (ctx: AssetFetchContext, canonicalPath: string): Promise<StagedAsset | FetchBundleRejected | undefined> {
  const declared = ctx.shared?.hashes.get(canonicalPath)
  const from = declared === undefined ? undefined : ctx.shared?.pathOf(declared)
  if (declared === undefined || from === undefined || ctx.storage.stageCopy === undefined || ctx.bundleSignal.aborted) return undefined
  let taken = 0
  let staged: string | undefined
  let kept = false
  try {
    const copy = await ctx.storage.stageCopy(ctx.canonicalOrigin, ctx.area, from)
    staged = copy.id
    const stream = await ctx.storage.readStaged(ctx.canonicalOrigin, copy.id)
    if (stream === undefined || stream.byteLength > ctx.assetCap) return undefined
    // Before it is read: a bundle with no room left for it reads nothing of it.
    if (!ctx.budget.take(stream.byteLength)) return tooLargeRejected(`asset ${canonicalPath} does not fit in the bundle's remaining byte budget (MAX_BUNDLE_BYTES)`)
    taken = stream.byteLength
    const digest = createHash('sha256')
    const leaf = await leafOf(canonicalPath, stream.byteLength, hashing(stream.chunks, digest))
    if (digest.digest('hex') === declared) {
      kept = true
      return { path: canonicalPath, byteLength: stream.byteLength, leaf, staged: copy.id }
    }
    ctx.budget.give(taken)
    return undefined
  } catch (error) {
    ctx.budget.give(taken)
    console.warn('[loader] a held library module could not be staged; it is fetched instead', ctx.canonicalOrigin, error)
    return undefined
  } finally {
    if (staged !== undefined && !kept) await discard(ctx, staged)
  }
}

/**
 * Runs `work` over `items`, at most `limit` at once (`more.lanes` above it
 * once `more.when` settles), each starting in the
 * order `nextIndex` names them (input order when absent). Stops starting new
 * items after the first rejection, calls `onFailure` once so the caller can
 * abort what is still in flight, and returns that first rejection. The
 * results are in input order whatever the order of starting.
 */
export async function forEachBounded<T, R> (
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R | FetchBundleRejected>,
  onFailure: () => void,
  nextIndex: () => number | undefined = inputOrder(items.length),
  more?: WiderLanes
): Promise<R[] | FetchBundleRejected> {
  let failure: FetchBundleRejected | undefined
  const results = await mapBounded<T, R>(items, limit, async (item, index) => {
    const outcome = await work(item, index)
    if (typeof outcome === 'object' && outcome !== null && 'ok' in outcome && outcome.ok === false) {
      if (failure === undefined) {
        failure = outcome
        onFailure()
      }
      return undefined as R
    }
    return outcome as R
  }, () => failure === undefined ? nextIndex() : undefined, more)
  return failure ?? results
}
