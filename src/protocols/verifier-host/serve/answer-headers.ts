// The headers of a response made from a row's answer: what the answer carried that the core let through (`protocol-answer.ts`), under the core's own, which
// it can never replace. The one the two share is the content security policy: the answer's is sent beside the core's, and a browser enforces both.
// The validator of such a page is the core's too, and names the row that served it (README.md's Design notes).

import type { GatheredFile } from '../../resolution/providers.js'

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

/** The entity tag of a page whose mount names `root`; `row` is the handle of the integration's row that served it, absent for a page no row served. */
export function entityTagOf (root: string, row: string | undefined): string {
  return row === undefined ? `"${root}"` : `"${row}/${root}"`
}

/**
 * The headers of the 304 that answers a revalidation. The core's policy goes on it only for a page no row served: a row's answer may have narrowed it, the
 * 304 is answered without asking the row, and a browser replaces the stored policy with the one a 304 carries, so a 304 of a row's page says none.
 */
export function notModifiedHeaders (etag: string, corePolicy: string, servedByRow: boolean, loadedUnder: Readonly<Record<string, string>>): Record<string, string> {
  return { etag, 'cache-control': 'no-cache', ...(servedByRow ? {} : { 'content-security-policy': corePolicy }), ...loadedUnder }
}
