// The headers of a response made from a row's answer: what the answer carried that the core let through (`protocol-answer.ts`), under the core's own, which
// it can never replace. The one the two share is the content security policy: the answer's is sent beside the core's, and a browser enforces both.
// The validator of such a page is the core's too, and names the row that served it (README.md's Design notes).

import { createHash, randomBytes } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import { CONTENT_ROOT_HEADER, CONTENT_VERSION_HEADER } from '../../../loader/fetch/content-root.js'
import type { GatheredFile, MountedSite } from '../../resolution/providers.js'
import { followedVersion } from '../../resolution/records.js'
import { shownHost } from './shown-host.js'

/** The version of followed content a request names, or undefined for one that names none. */
export function versionAsked (headers: IncomingHttpHeaders): string | undefined {
  const asked = headers[CONTENT_VERSION_HEADER]
  return typeof asked === 'string' ? asked : undefined
}

/** Why a request pinned to a root, and for followed content to a version, is not answered by a mount that names `root`; undefined when it is. */
export function movedRefusal (host: string, headers: IncomingHttpHeaders, root: string | undefined, site: Pick<MountedSite, 'root' | 'version'>): string | undefined {
  const expected = headers[CONTENT_ROOT_HEADER]
  if (typeof expected === 'string' && expected !== root) return root === undefined ? `${shownHost(host)} now loads from a source that names no content root, not ${expected}` : `${shownHost(host)} now points to ${root}, not ${expected}`
  // A feed's root stays the same across its updates, so the version is asked too.
  const version = versionAsked(headers)
  return version === undefined || version === followedVersion(site.root, site.version) ? undefined : `${shownHost(host)} now loads another version of its content than ${version}`
}

/** `core`, with the headers `file` carries added where `core` sets none of that name, and its policy joined to the core's. */
export function withAnswerHeaders (core: Readonly<Record<string, string>>, file: Pick<GatheredFile, 'headers'>): Record<string, string> {
  const answered = file.headers
  if (answered === undefined) return { ...core }
  const merged: Record<string, string> = { ...answered, ...core }
  const policy = answered['content-security-policy']
  const own = core['content-security-policy']
  if (policy !== undefined) merged['content-security-policy'] = own === undefined ? policy : `${own}, ${policy}`
  return merged
}

/** What a site's own 404 page says beside its body: which root has no such path, as the verifier's page for a missing path does. `loader/fetch/manifest-at-root.ts` takes it as proof that the content has no manifest. */
export function missingUnder (root: string | undefined, status: number): Record<string, string> {
  return root !== undefined && status === 404 ? { [CONTENT_ROOT_HEADER]: root } : {}
}

/** What names one mount in the tag of a page its row served and named no version for: a token drawn when the mount is first tagged, that no other mount of this process or of an earlier run has. */
const mountTokens = new WeakMap<object, string>()
const mountTokenOf = (site: object): string => {
  let token = mountTokens.get(site)
  if (token === undefined) {
    token = randomBytes(12).toString('base64url')
    mountTokens.set(site, token)
  }
  return token
}

/**
 * The entity tag of a page whose mount names `root`; `row` is the handle of the integration's row that served it, absent for a page no row served. A row's root is text it chose and may stay
 * the same while its content moves (a feed), so the tag also says which state the mount read: the `version` the row named, or, when it named none, the mount itself. A browser that holds
 * the page of one mount is then answered 304 only by a request of a mount that read the same version, and a row that names no version costs a fetch of its pages after each mount, never a page
 * taken from an earlier one. A version and a mount's token take different separators (`@` and `#`).
 */
export function entityTagOf (root: string, row: string | undefined, site: Pick<MountedSite, 'version'>): string {
  if (row === undefined) return `"${root}"`
  return `"${row}/${root}${site.version === undefined ? `#${mountTokenOf(site)}` : `@${site.version}`}"`
}

/**
 * The root a tag names for the page of `site` when no claim or integration reading it names a row (`servedBy` undefined): a page whose bytes rest on an installed source's word (a reader's check, or
 * none) names that source too, since two sources of one record report the same root and what one sent must never be validated under the other. The page reads its own tag, so the source is named
 * by a hash made with the root, never by its id: which integrations the person has is not the page's to know.
 */
export function taggedRootOf (root: string, servedBy: string | undefined, site: Pick<MountedSite, 'servedFrom'>, installed: Readonly<Record<string, unknown>>): string {
  const served = site.servedFrom
  const onItsWord = served !== undefined && (served.checkedBy !== undefined || served.checks === 'unchecked')
  if (servedBy !== undefined || !onItsWord || served.source === undefined || !Object.hasOwn(installed, served.source)) return root
  return `${createHash('sha256').update(`${served.source}\n${root}`).digest('hex').slice(0, 12)}/${root}`
}

/**
 * The headers of the 304 that answers a revalidation. The core's policy goes on it only for a page no row served: a row's answer may have narrowed it, the
 * 304 is answered without asking the row, and a browser replaces the stored policy with the one a 304 carries, so a 304 of a row's page says none.
 */
export function notModifiedHeaders (etag: string, corePolicy: string, servedByRow: boolean, loadedUnder: Readonly<Record<string, string>>): Record<string, string> {
  return { etag, 'cache-control': 'no-cache', ...(servedByRow ? {} : { 'content-security-policy': corePolicy }), ...loadedUnder }
}
