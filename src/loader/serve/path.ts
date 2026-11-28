// Which pinned asset, if any, a same-origin request answers to -- the
// path-to-asset half of serve.ts, split out (Rule 2) and exported for
// direct, Electron-free unit testing. See README.md's Design notes for the
// root, subdirectory-entry, folder-index and history-fallback rules.

import { canonicalAssetPath } from '../../broker/policy/canonical-path.js'
import { isPinnedPath } from '../../broker/policy/pin.js'
import type { PinRecord } from '../../broker/policy/pin.js'

/**
 * A request answered by sending the page to another address on the origin.
 * `destinationFile` is the pinned file that address answers with, when that
 * is not `redirectTo` itself (a folder's address answers with its
 * index.html, and an address with a query answers with the file without it):
 * the redirect carries that file's type and policy.
 */
export interface ResolvedRedirect {
  readonly ok: true
  readonly redirectTo: string
  readonly destinationFile?: string
}

/** Everything a request needs decided before a byte is read off disk. */
export type ResolvedRequest =
  | { readonly ok: true, readonly canonicalPath: string, readonly retainedLeaf?: string }
  | ResolvedRedirect
  | { readonly ok: false, readonly reason: string }

/**
 * Is this a document navigation (a tab, a frame, a reload) rather than a
 * subresource or `fetch()`? `protocol.handle` hands over a Request whose
 * `mode` is always 'cors' and whose `destination` is always '', with no
 * `Sec-Fetch-*` headers (measured, Electron 44); what does tell them apart
 * is Chromium's own navigation headers: `Upgrade-Insecure-Requests: 1` and
 * an `Accept` naming `text/html`, which subresource requests do not send.
 * `Sec-Fetch-Mode` wins whenever a later Electron does supply it. A page can
 * forge both headers on its own `fetch()`, which only gets it the entry
 * document -- a pinned asset it could fetch directly anyway.
 */
export function isNavigationRequest (request: Request): boolean {
  const mode = request.headers.get('sec-fetch-mode')
  if (mode !== null) return mode === 'navigate'
  return request.headers.get('upgrade-insecure-requests') === '1' && (request.headers.get('accept') ?? '').includes('text/html')
}

/** `/settings`, `/user/42/` -- a route, not a file: its last segment has no `.`. */
function looksLikeRoute (pathname: string): boolean {
  const last = pathname.slice(pathname.lastIndexOf('/') + 1)
  return !last.includes('.')
}

/**
 * The pinned `index.html` of the folder a request names, with or without the closing slash, or undefined when none is
 * pinned. A path with a closing slash is no canonical asset path (`canonicalAssetPath` refuses an empty segment), so
 * the file's path is made from the request as written and validated as any asset's is: a dot segment, an encoded
 * one, an empty segment or a path beyond the limits names no folder.
 */
function pinnedFolderIndex (pin: Pick<PinRecord, 'assets'>, requestUrl: string): string | undefined {
  const written = requestUrl.split(/[?#]/)[0] as string
  const index = canonicalAssetPath(`${written}${written.endsWith('/') ? '' : '/'}index.html`)
  return index !== null && isPinnedPath(pin, index) ? index : undefined
}

/**
 * Every path must be an EXACT pinned canonical path -- ADR-0007's fail-closed
 * rule, "a same-origin request whose path is not in the pinned set is
 * denied, not fetched" -- with three exceptions, each answered with a pinned
 * file and never with anything unpinned:
 *
 * - `/` maps to `manifest.entry`. An entry in a subdirectory is REDIRECTED
 *   to (query kept) rather than served at `/`, so the document's relative
 *   URLs resolve against its own directory.
 * - A folder maps to its own pinned `index.html`, the one index document this
 *   copy knows, for every kind of request, as a first visit answers a folder
 *   whose index document is `index.html`: `/about/` answers with
 *   `/about/index.html`, and `/about` is redirected to `/about/` (query
 *   kept) so the page's relative URLs resolve against its folder. Tried
 *   after the exact path and the retained files, before the history
 *   fallback; a folder with no pinned `index.html` is not one, whatever
 *   else it pins.
 * - A NAVIGATION to an unpinned route (no file extension) serves the entry,
 *   the history fallback every SPA host provides: a reload of a client-side
 *   route must not 404. A subresource or `fetch()` for the same path is
 *   still denied.
 *
 * `retained` (path -> leaf) are a previous pin's files this process served
 * before an update: still answered, as `retainedLeaf`, which the caller must
 * check the bytes against before serving them.
 */
export function resolveRequestPath (
  entryPath: string | null,
  pin: Pick<PinRecord, 'assets'>,
  requestUrl: string,
  navigation = false,
  retained?: ReadonlyMap<string, string>
): ResolvedRequest {
  const url = new URL(requestUrl)
  const entryPinned = entryPath !== null && isPinnedPath(pin, entryPath)

  if (url.pathname === '/') {
    if (!entryPinned) return { ok: false, reason: 'entry point is not part of the pinned bundle' }
    if (entryPath.lastIndexOf('/') <= 0) return { ok: true, canonicalPath: entryPath }
    return url.search === '' ? { ok: true, redirectTo: entryPath } : { ok: true, redirectTo: `${entryPath}${url.search}`, destinationFile: entryPath }
  }

  const canonicalPath = canonicalAssetPath(requestUrl)
  if (canonicalPath !== null && isPinnedPath(pin, canonicalPath)) return { ok: true, canonicalPath }
  const retainedLeaf = canonicalPath === null ? undefined : retained?.get(canonicalPath)
  if (canonicalPath !== null && retainedLeaf !== undefined) return { ok: true, canonicalPath, retainedLeaf }
  const index = pinnedFolderIndex(pin, requestUrl)
  if (index !== undefined) {
    return url.pathname.endsWith('/') ? { ok: true, canonicalPath: index } : { ok: true, redirectTo: `${index.slice(0, -'index.html'.length)}${url.search}`, destinationFile: index }
  }
  if (navigation && entryPinned && looksLikeRoute(url.pathname)) return { ok: true, canonicalPath: entryPath }
  return { ok: false, reason: canonicalPath === null ? 'not a valid canonical asset path' : 'not in the pinned asset set' }
}
