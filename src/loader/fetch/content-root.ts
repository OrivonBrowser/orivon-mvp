// One bundle, one root: every request of a load from a content-addressed
// origin names the root CID the load began with, and the server refuses a
// request once the name points elsewhere. Without it, a name updated while a
// bundle downloads would pin files from two releases under one hash.

import type { Fetch } from './budget.js'
import { contentCid } from '../../broker/policy/pin.js'
import type { ContentAddress } from '../../broker/policy/pin.js'

/** The request header the verifier's loopback server checks against the root it is serving. */
export const CONTENT_ROOT_HEADER = 'x-orivon-content-root'

/**
 * Sent beside `CONTENT_ROOT_HEADER` for content its reader follows to a version of its own (a feed, whose root stays the same while the content moves): the server answers 409 unless the mount it
 * serves stands at that version, so that every file of one download is from the one update that was judged.
 */
export const CONTENT_VERSION_HEADER = 'x-orivon-content-version'

/** Set by the verifier on an answer that proves the content is not what its name or address names (`unverifiable`), and on no other: a gateway's outage reads as `unavailable`. */
export const FAILURE_HEADER = 'x-orivon-failure'

/** `FAILURE_HEADER`'s value on the verifier's page for a site it holds back from a source it cannot check until the person has answered: an app shows that page as it came. */
export const HELD_FAILURE = 'held'

/**
 * Set by the verifier on every answer that serves a file: how the files of the document were served (`checked`, `unchecked-https` or `unchecked-http`,
 * as `../../protocols/resolution/loaded-under.ts` reads a load). The shell takes the main frame's answer as the word of the document that tab shows, and not the
 * mount the site holds by the time a page asks, and a later answer for the same origin that says `unchecked-http` as proof that document ran an unchecked file.
 * It is the verifier's own word, never copied from a source's answer.
 */
export const LOADED_UNDER_HEADER = 'x-orivon-loaded-under'

/** The one word of `LOADED_UNDER_HEADER` that says the bytes were checked against hashes the name gave; anything else, an absent word included, is a file nothing checked. */
export const LOADED_CHECKED = 'checked'

/**
 * Set by the verifier, beside a `LOADED_UNDER_HEADER` of `checked`, when the only check of the bytes is the word of the installed reader that served them (`ServedFrom.checkedBy`):
 * the reader's row, percent-encoded. A read by address (`orivon.fetch`) takes it to ask the Web3 Score providers how well that reader is rated before it tells a page the bytes were
 * checked. Absent when Orivon hashed the bytes itself. Like the other marks, it is the verifier's own word, believed only for a host the front decided `content`. It is sent only on an answer
 * to a read the main process made for a page (`FETCH_READ_HEADER`): a page's own request is never told which reader the person installed and placed first.
 */
export const CHECKED_BY_HEADER = 'x-orivon-checked-by'

/**
 * Set to `1` by the shell's request stamp, and by nothing else, on a read the main process makes for a page (`orivon.fetch`, the request that carried `FETCH_PARTITION_HEADER` with
 * the run's secret). The server drops a value a request arrived with at the front (every mark is removed from a request that is not stamped as such), so only the stamp can set it.
 */
export const FETCH_READ_HEADER = 'x-orivon-fetch-read'

/**
 * The header a browser puts, as `script`, on its request for a service worker's script. The verifier's server refuses such a request for a mount
 * nothing checked, since a worker outlives the load that registered it. A host the shell serves is read by the shell's handler and not by the
 * browser, so the handler names the header itself (`../serve/live-serve.ts`).
 */
export const SERVICE_WORKER_HEADER = 'service-worker'

/** Set by the loader on its request for a page the person asked to open (a navigation of a tab's main frame, as the shell saw it start), which the verifier cannot tell from a file the page asked for. */
export const NAVIGATION_HEADER = 'x-orivon-navigation'

/**
 * The value the loader sets `NAVIGATION_HEADER` to. It is made at random in each run and known only to the shell, which
 * trades it for `1` on its way to the verifier and strips every other value, so a page or worker that sets the header
 * itself is never read as a page load.
 */
export const NAVIGATION_SECRET = globalThis.crypto.randomUUID()

/**
 * Set by the main process on a read it makes for a page (`orivon.fetch`), to `<FETCH_SECRET> <partition>`: the origin of the page's top-level frame, which the
 * shell stamps as `PARTITION_HEADER` on the request, filing the read under the cache a subresource of that page gets and treating it as a read the person did not
 * start. Only a request with no frame that carries the secret is believed, and the mark is removed before the request leaves.
 */
export const FETCH_PARTITION_HEADER = 'x-orivon-fetch-partition'

/**
 * The secret `FETCH_PARTITION_HEADER` must carry. It is made at random in each run and known only to the shell: a service worker's request has no frame
 * either, so without it a worker could name any site's partition and time what that site had opened.
 */
export const FETCH_SECRET = globalThis.crypto.randomUUID()

/**
 * Set by the verifier, to the kind of page, on every page it writes itself in place of a site's content (an error page, the page that says a scheme opens only from
 * a site, the answer to a link that asks for a source), and on nothing else: a site's answer never carries it, whatever the integration serving it says.
 * A reader that is not a tab tells such a page from the site's own by it.
 */
export const VERIFIER_PAGE_HEADER = 'x-orivon-verifier-page'

/** The failure a request fails with when the file it named is not the file the app's declared tree says it is (`EXPECT_LEAF_HEADER`). */
export const DDOC_MISMATCH = 'ddoc-mismatch'

/**
 * The leaf (`sha256:<hex>`) the app's declared tree gives the file this request names. The verifier buffers that
 * one file, hashes it with the loader's own leaf function and sends none of it unless the two agree.
 */
export const EXPECT_LEAF_HEADER = 'x-orivon-expect-leaf'

/**
 * The top-level page origin a request to the verifier belongs to. The
 * verifier keeps one cache per value, so no site can time what another
 * opened. Only the shell sets it, from a page's frame; the loader's own
 * requests need none, since the verifier gives a request no page started
 * the name's own partition, the one its tab uses.
 */
export const PARTITION_HEADER = 'x-orivon-partition'

/**
 * Set by the main process on a read it makes of a host the verifier serves, for its own purposes (`own-read.ts`): the
 * value is a secret chosen at random for the run, and a request that carries it is answered by the verifier and never handed to the
 * shell's handler for that host, which may be the very code making the read.
 */
export const OWN_READ_HEADER = 'x-orivon-own-read'
/** Set by the shell on every request a session makes to the verifier: the proof (`browser-proof.ts`) that the browser made it. */
export const BROWSER_PROOF_HEADER = 'x-orivon-proof'

/**
 * Set to `1`, beside `OWN_READ_HEADER`, on a read the main process makes for no tab (a score provider's file read for an install or a list, about no website): the lookups the verifier's
 * mount makes for it are no page's, so the report does not count them. The question that decides a name nobody has decided yet comes before the read, is shared with pages and carries no
 * mark, so the lookup of a first read is still counted. Honoured only on a request that carries the run's own-read secret and names no page's partition, and set only by `asOwnRead` for a
 * read about no origin: a page that sends it is not believed, and a server that is not the verifier's never receives it (`withoutVerifierMarks`).
 */
export const BACKGROUND_READ_HEADER = 'x-orivon-background-read'

/**
 * Set to `1`, beside `OWN_READ_HEADER`, on a file of an app served live, which the shell's handler reads because a page of the app asked it (`../electron/fetch.ts`'s `fetchFromVerifier`).
 * The request has no frame, so the stamp takes the read for that page's by this mark, and names the page's partition on it only while the browser has a load of that very site in flight
 * (`../../main/verifier/partition-stamp.ts`): the files of one load then share one mount and the site's own space. Believed only beside the run's own-read secret, and removed before the
 * request leaves.
 */
export const APP_PAGE_READ_HEADER = 'x-orivon-app-page-read'

/**
 * Set to `1` by the verifier's server, and by nothing else, on every response the shell answered for a request it relayed: the
 * shell's own headers never carry it (the server drops a copy the shell wrote, and an upstream's headers are never copied to a
 * response), so a document that has it was answered by the shell's handler and by no gateway or network page.
 */
export const SHELL_ANSWERED_HEADER = 'x-orivon-shell-answered'

/**
 * Set to the row the person chose for the site a request names (the origin of its own URL, whichever page it came from), and
 * stripped from every request that has none: a page cannot choose its own source, only the shell's stamp does.
 */
export const LOAD_FROM_HEADER = 'x-orivon-load-from'

/** Set to `1` on a request of a site the person asked to cross-check, and stripped from every other. */
export const CROSS_CHECK_HEADER = 'x-orivon-cross-check'

/**
 * Set to `PRIORITY_BACKGROUND` on a read that is only keeping a copy for later: the verifier then lets the reads a page
 * waits on go to its sources first. Honoured only on a read of the shell's own (`OWN_READ_HEADER`), never on a page's.
 */
export const PRIORITY_HEADER = 'x-orivon-priority'
export const PRIORITY_BACKGROUND = 'background'

export function pinnedToRoot (fetch: Fetch, cid: string | undefined, version?: string): Fetch {
  if (cid === undefined) return fetch
  const pinned = { [CONTENT_ROOT_HEADER]: cid, ...(version === undefined ? {} : { [CONTENT_VERSION_HEADER]: version }) }
  return async (url, pinnedAddresses, signal, headers) => await fetch(url, pinnedAddresses, signal, { ...headers, ...pinned })
}

/** `pinnedToRoot` for the content a name leads to: its root, and its version where it is followed to one. */
export function pinnedToContent (fetch: Fetch, content: ContentAddress | undefined): Fetch {
  return pinnedToRoot(fetch, contentCid(content), content?.followed === true ? content.version : undefined)
}
