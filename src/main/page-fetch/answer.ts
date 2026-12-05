// What an `orivon.fetch` read answers, from the head that came back: a `Response`'s parts, or the refusal the head stands for. The verifier writes a page of its own in place of
// content (an error, a held name) and marks it, so the head says which kind; a Web2 server could write the same marks, so they count only for a host the front decided `content`.
// Pure over the head and the decision it is handed.
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { NameDecision } from '../../protocols/name-router.js'
import { CHECKED_BY_HEADER, CONTENT_ROOT_HEADER, LOADED_CHECKED, LOADED_UNDER_HEADER, VERIFIER_PAGE_HEADER } from '../../loader/fetch/content-root.js'
import { MAX_SOURCE_ID } from '../../protocols/verifier-host/protocol.js'

/** The head of the last hop's answer, as the read has it. `url` is the address that answered, as it was requested. */
export interface AnswerHead {
  readonly status: number
  readonly statusText: string
  readonly headers: Headers
  readonly url: string
  readonly redirected: boolean
  readonly method: 'GET' | 'HEAD'
}

export type ReadAnswer =
  | {
    readonly kind: 'response'
    readonly status: number
    readonly statusText: string
    readonly headers: ReadonlyArray<readonly [string, string]>
    /** The address as a page writes it: `ipfs://<name>/x` for one a scheme serves, else the address that answered. */
    readonly url: string
    readonly redirected: boolean
    /** True when the verifier says the bytes were checked. Where `checkedBy` is set it is only the verifier's word: the caller still asks how well that reader is rated (`readerWordCounts`). */
    readonly checked: boolean
    /** The row of the installed reader whose word is the only check of the bytes, when the verifier named one beside a `checked` answer. */
    readonly checkedBy?: string
    /** False for a HEAD read, for status 204, 205 and 304, and for an answer with nothing to read. */
    readonly hasBody: boolean
  }
  | { readonly kind: 'refused', readonly code: 'invalid' | 'unavailable', readonly platformCode?: string }

/** The header names a page never receives: the browser's own marks and the cookies a server sets. */
function isWithheld (name: string): boolean {
  return name.startsWith('x-orivon-') || name === 'set-cookie' || name === 'set-cookie2'
}

/** The verifier's page kind for a refusal's `platformCode`: a word of lowercase letters and hyphens, as every kind is. */
const PAGE_KIND = /^[a-z][a-z-]{0,31}$/

const NO_BODY_STATUSES: ReadonlySet<number> = new Set([204, 205, 304])

/** The reader the verifier named: its row, `undefined` when it named none, `null` when what it sent is no row, which no answer is checked under. */
function readerOf (headers: Headers): string | undefined | null {
  const value = headers.get(CHECKED_BY_HEADER)
  if (value === null) return undefined
  try {
    const row = decodeURIComponent(value)
    return row.length > 0 && row.length <= MAX_SOURCE_ID ? row : null
  } catch {
    return null
  }
}

/**
 * `head` as the read answers it. `decision` is what the front recorded for the host that answered (`decisionOnSession`): the verifier's marks count only under `content`. `shownAt` is how a page
 * writes the address of an answer (`schemeAddressOf`, which says nothing for a name under a top-level domain, already in a page's terms).
 */
export function readAnswer (head: AnswerHead, decision: NameDecision | undefined, shownAt: (url: string) => string | undefined = (url) => BUILTIN_ADDRESSES.schemeAddressOf(url)): ReadAnswer {
  const trusted = decision === 'content'
  const page = trusted ? head.headers.get(VERIFIER_PAGE_HEADER) : null
  const foundContent = trusted && head.headers.has(CONTENT_ROOT_HEADER)
  if (page === 'invalid-name') return { kind: 'refused', code: 'invalid' }
  // A path the found content does not hold is an answer. The same page without the root says the name has no content, which is no answer.
  if (page === 'not-found' && !foundContent) return { kind: 'refused', code: 'unavailable', platformCode: 'not-found' }
  if (page !== null && page !== 'not-found') return { kind: 'refused', code: 'unavailable', ...(PAGE_KIND.test(page) ? { platformCode: page } : {}) }
  const reader = trusted ? readerOf(head.headers) : undefined
  // The verifier's 404 for a path the found content lacks says how that content was loaded, as the answers that serve its files do: it is checked only as they are.
  const checked = trusted && reader !== null && head.headers.get(LOADED_UNDER_HEADER) === LOADED_CHECKED
  return {
    kind: 'response',
    status: head.status,
    statusText: head.statusText,
    headers: [...head.headers].filter(([name]) => !isWithheld(name.toLowerCase())),
    url: shownAt(head.url) ?? head.url,
    redirected: head.redirected,
    checked,
    ...(checked && typeof reader === 'string' ? { checkedBy: reader } : {}),
    hasBody: page === null && head.method === 'GET' && !NO_BODY_STATUSES.has(head.status)
  }
}
