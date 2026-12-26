// One same-origin asset, streamed off disk into a Response -- split out of
// serve.ts (Rule 2). A request costs the bytes it sends: a Range request
// reads only its slice, and no asset is ever held whole in memory. See
// README.md's Design notes for the retained-file check and why its verdict
// is kept per file identity.

import type { Pattern } from '../../contracts/index.js'
import { leafOf } from '../leaf-hash.js'
import { contentTypeFor } from './content-type.js'
import { cspHeaderValue, ISOLATION_HEADERS } from './csp.js'
import type { CspOptions } from './csp.js'
import type { ResolvedRedirect } from './path.js'
import { parseRange } from './range.js'
import type { LoaderStorage, OpenedAsset } from '../cache/storage.js'

/** Per-handler memo of retained-file checks: canonical path -> the file identity and pinned leaf checked, and the verdict. */
export type RetainedVerdicts = Map<string, { readonly key: string, readonly intact: Promise<boolean> }>

/**
 * A file checked and ready to serve. No handle is held: the body reopens it
 * for each read and fails if its identity changed meanwhile, so a response
 * that is never read to its end keeps nothing open.
 */
export interface ServableFile {
  readonly canonicalPath: string
  readonly byteLength: number
  readonly identity: string
  reopen(): Promise<OpenedAsset | undefined>
}

export type Servable =
  | { readonly ok: true, readonly file: ServableFile }
  | { readonly ok: false, readonly reason: string }

/**
 * A retained file is hashed once per identity; a rewrite changes its
 * identity and is checked again. The verdict is a shared promise, so
 * concurrent first requests hash it once between them.
 */
async function isRetainedIntact (asset: OpenedAsset, canonicalPath: string, leaf: string, verdicts: RetainedVerdicts): Promise<boolean> {
  const key = `${asset.identity}|${leaf}`
  const cached = verdicts.get(canonicalPath)
  if (cached?.key === key) return await cached.intact
  const intact = leafOf(canonicalPath, asset.byteLength, asset.read(0, asset.byteLength - 1))
    .then((found) => found === leaf, () => false)
  verdicts.set(canonicalPath, { key, intact })
  return await intact
}

/**
 * Checks `canonicalPath` can be served. A pinned path is trusted as the
 * handler's whole-tree check left it; `retainedLeaf`, set for a previous
 * version's file, must still match before a byte is served.
 */
export async function openServable (
  storage: LoaderStorage,
  origin: string,
  canonicalPath: string,
  retainedLeaf: string | undefined,
  verdicts: RetainedVerdicts
): Promise<Servable> {
  const asset = await storage.openAsset(origin, canonicalPath)
  if (asset === undefined) {
    // The handler's whole-tree check read every pinned asset when it was
    // built, so the file was removed during this run.
    return { ok: false, reason: 'cached asset became unavailable after this app was loaded' }
  }
  try {
    if (retainedLeaf !== undefined && !await isRetainedIntact(asset, canonicalPath, retainedLeaf, verdicts)) {
      return { ok: false, reason: 'a previous version\'s file no longer matches what was pinned' }
    }
  } finally {
    await asset.close()
  }
  const { byteLength, identity } = asset
  return { ok: true, file: { canonicalPath, byteLength, identity, reopen: async () => await storage.openAsset(origin, canonicalPath) } }
}

/** The first chunk of `from`..`end`, the file opened for this one read and closed again. */
async function readOneChunk (file: ServableFile, from: number, end: number): Promise<Uint8Array> {
  const asset = await file.reopen()
  try {
    if (asset?.identity !== file.identity) throw new Error(`${file.canonicalPath} changed on disk after its response was built`)
    const chunks = asset.read(from, end)[Symbol.asyncIterator]()
    const next = await chunks.next()
    await chunks.return?.()
    if (next.done === true) throw new Error(`${file.canonicalPath} is shorter than its response says`)
    return next.value
  } finally {
    await asset?.close()
  }
}

/**
 * Bytes `start`..`end` of `file` as a body. No file is held open between reads: a page decides how many responses it
 * leaves unread, and each one holding a descriptor would use up those of the whole browser.
 */
function bodyOf (file: ServableFile, start: number, end: number): ReadableStream<Uint8Array> {
  let from = start
  return new ReadableStream<Uint8Array>({
    async pull (controller) {
      try {
        if (from <= end) {
          const chunk = await readOneChunk(file, from, end)
          from += chunk.byteLength
          controller.enqueue(chunk)
        }
        if (from > end) controller.close()
      } catch (error) {
        controller.error(error)
      }
    }
  }, { highWaterMark: 0 }) // the default of 1 would pull, and so read the file, before anyone reads
}

/**
 * The answer to a request the app's own loader redirects (`/` to an entry in a subdirectory, a folder to its slash
 * form). It carries the headers the destination's own response would, from the same `policyHeaders` and
 * `contentTypeFor` of the file the destination answers with: on a session with any
 * web-request listener, which is every session of the product, Electron hands the page the redirect's headers
 * together with the destination's body, and the destination's own are dropped. Without them the document would run
 * with no served CSP, no nosniff and no isolation.
 */
export function redirectResponse (
  { redirectTo, destinationFile = redirectTo }: ResolvedRedirect,
  connectPatterns: readonly Pattern[],
  securePatterns: readonly Pattern[],
  crossOriginIsolated = false,
  liveCsp: Pick<CspOptions, 'ownListenerMedia' | 'appFiles'> = {}
): Response {
  const headers = { 'content-type': contentTypeFor(destinationFile), ...policyHeaders(connectPatterns, securePatterns, crossOriginIsolated, liveCsp), location: redirectTo }
  return new Response(null, { status: 302, headers })
}

/** The headers every served app response carries, whether its bytes come off disk or from the verifier: nosniff, the CSP the live grants call for and, for an app that asked for it, isolation. */
export function policyHeaders (
  connectPatterns: readonly Pattern[],
  securePatterns: readonly Pattern[],
  crossOriginIsolated = false,
  liveCsp: Pick<CspOptions, 'ownListenerMedia' | 'appFiles'> = {}
): Record<string, string> {
  const policy: Record<string, string> = {
    'content-security-policy': cspHeaderValue(connectPatterns, securePatterns, liveCsp),
    'x-content-type-options': 'nosniff'
  }
  if (crossOriginIsolated) Object.assign(policy, ISOLATION_HEADERS)
  return policy
}

/**
 * Turns `file` into the actual `Response`, honouring a `Range` request. A
 * HEAD request gets the headers alone.
 *
 * CSP LIVES HERE, NOT IN `onHeadersReceived` -- A110 (docs/open-questions.md)
 * confirmed that listener never fires for a `protocol.handle`-served
 * response in this Electron version. The caller supplies fresh patterns on
 * every call rather than caching them across requests. Set on every served
 * asset, not only the entry document: a worker script served through this
 * same handler inherits its OWN response's CSP, never the document's.
 */
export function buildResponse (
  file: ServableFile,
  request: Request,
  connectPatterns: readonly Pattern[],
  securePatterns: readonly Pattern[],
  crossOriginIsolated = false,
  liveCsp: Pick<CspOptions, 'ownListenerMedia' | 'appFiles'> = {}
): Response {
  // nosniff on every pinned response -- content-type is derived from the
  // PATH's own extension (contentTypeFor), never sniffed from bytes in this
  // handler either way, but a browser that DOES sniff would otherwise let a
  // pinned asset the manifest never declared as a script (an upload, an
  // image with a polyglot payload) execute as one if it is ever reached
  // through a context that runs what it loads.
  const policy = policyHeaders(connectPatterns, securePatterns, crossOriginIsolated, liveCsp)
  const total = file.byteLength
  const range = parseRange(request.headers.get('range'), total)

  if (range.kind === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { 'content-range': `bytes */${total}`, 'accept-ranges': 'bytes', ...policy } })
  }

  const { start, end } = range.kind === 'none' ? { start: 0, end: total - 1 } : range.range
  const body = request.method === 'HEAD' ? null : bodyOf(file, start, end)
  const headers: Record<string, string> = {
    'content-type': contentTypeFor(file.canonicalPath),
    'content-length': String(end - start + 1),
    'accept-ranges': 'bytes',
    ...policy
  }
  if (range.kind === 'none') return new Response(body, { status: 200, headers })
  return new Response(body, { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${total}` } })
}
