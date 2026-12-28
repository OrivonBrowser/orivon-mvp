// How many live tab documents, across every window, currently sit at each
// origin -- split out of tab-view.ts (code-guidelines.md Rule 2) once wiring
// this pushed that file past its line budget. See tab-view.ts's own header
// and README.md's Design notes for how wireView() calls into this.
import type { WebContents } from 'electron'
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import type { Broker } from '../../broker/broker-contracts.js'

/**
 * Global, not per `TabManager`, because two windows' tabs on the same
 * origin share one broker origin table (handle-contracts.md's Session
 * teardown section: closing one must not take the other's handles). Backed
 * by maps rather than one WeakMap-of-counts because a WebContents needs
 * to look up and release the origin it PREVIOUSLY counted toward, not
 * re-derive it from a URL that may already have changed or a WebContents
 * that may already be destroyed.
 *
 * Two counts: every document of the origin holds its session (handles), and
 * only a tab's holds its visit. A widget left on a new tab keeps its sockets
 * open without keeping an "Only this time" answer given in a tab alive.
 */
const liveDocumentsByOrigin = new Map<string, number>()
const tabDocumentsByOrigin = new Map<string, number>()
const countedByWebContents = new WeakMap<WebContents, { readonly origin: string, readonly inTab: boolean }>()

/** Whether a tab holds a document of `origin` in any window now: false from the moment the last one is released, before the broker is told the visit ended. */
export function hasOpenDocument (origin: string): boolean {
  return (tabDocumentsByOrigin.get(origin) ?? 0) > 0
}

function add (counts: Map<string, number>, origin: string, by: 1 | -1): number {
  const next = (counts.get(origin) ?? 0) + by
  if (next > 0) counts.set(origin, next)
  else counts.delete(origin)
  return next
}

function acquireOriginDocument (wc: WebContents, origin: string | null, inTab: boolean): void {
  if (origin === null) return
  countedByWebContents.set(wc, { origin, inTab })
  add(liveDocumentsByOrigin, origin, 1)
  if (inTab) add(tabDocumentsByOrigin, origin, 1)
}

/** Drops this WebContents' count against whatever origin it last counted
 * toward, and asks the broker to tear the origin's session down once NONE
 * remain -- never on every release, or two tabs of one origin would have
 * the first tab's close kill the second tab's handles. The visit ends with
 * the last tab document, or with the last document when no tab holds one. */
export function releaseOriginDocument (wc: WebContents, broker: Broker | undefined): void {
  const counted = countedByWebContents.get(wc)
  if (counted === undefined) return
  countedByWebContents.delete(wc)
  const { origin, inTab } = counted
  const inTabs = inTab ? add(tabDocumentsByOrigin, origin, -1) : (tabDocumentsByOrigin.get(origin) ?? 0)
  const remaining = add(liveDocumentsByOrigin, origin, -1)
  if (remaining <= 0) {
    broker?.dropOrigin(origin).catch((error: unknown) => {
      console.error('[orivon] session teardown failed for', origin, error)
    })
  }
  if (inTabs <= 0 && (inTab || remaining <= 0)) {
    broker?.endVisit(origin).catch((error: unknown) => {
      console.error('[orivon] ending the visit failed for', origin, error)
    })
  }
}

/**
 * Called on every committed navigation this WebContents makes, shown or
 * parked -- a parked view's own return to `about:blank` (tab-parking.ts's
 * retireView) is a committed navigation too, and is exactly the "navigated
 * to another origin" case handle-contracts.md's Session teardown section
 * names. Origin derivation, not the wired-in `did-navigate` handler's own
 * `shown()` gate, decides whether anything happens: a background tab that
 * navigates still changes which origin's document count it holds.
 */
export function trackDocumentOrigin (wc: WebContents, navigatedUrl: string, broker: Broker | undefined, inTab = true): void {
  const next = isolationKeyFromUrl(navigatedUrl)
  if (next === (countedByWebContents.get(wc)?.origin ?? null)) return
  releaseOriginDocument(wc, broker)
  acquireOriginDocument(wc, next, inTab)
}
