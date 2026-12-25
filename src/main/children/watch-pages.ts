// Feeds ./page-tracker.ts from every real page the process makes -- the same
// `web-contents-created` + `getType() === 'window'` filter install-history.ts
// and install-zoom.ts already use, which is what makes the host's own
// offscreen WebContentsView (getType() === 'offscreen') invisible to this
// tracker with no special case: it is never a 'window'.

import type { App, WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { PageWay } from '../route/route-state.js'
import type { PageTracker } from './page-tracker.js'

/** What the pages of an origin that leave by `way` are counted under: they share one host, and two ways share none (./child-host.ts). */
export function pagesKey (origin: string, way: PageWay): string {
  return way === 'own' ? origin : `${way} ${origin}`
}

type WayOf = (contents: WebContents, origin: string) => PageWay

/** The key (`pagesKey`) each tracked WebContents last committed, or null before its
 * first document (about:blank) or after it has closed -- so a second
 * `destroyed`/`render-process-gone` for the same contents, or a navigation
 * that does not change origin, is a no-op rather than a double count. */
const committedKey = new WeakMap<WebContents, string | null>()

/**
 * ALWAYS closes the previous document's origin before opening the new one's,
 * even when they are the SAME origin: `did-navigate` fires once per document,
 * a reload included, and a reload must pass through zero for an app's only
 * page (ADR-0046: "reloading the only page ends its children"). Only
 * `did-navigate-in-page`, which this file never listens for, must not.
 */
function commit (contents: WebContents, tracker: PageTracker, url: string, wayOf: WayOf): void {
  const prev = committedKey.get(contents) ?? null
  if (prev !== null) tracker.recordPageClosed(prev)
  const origin = originFromUrl(url)
  const next = origin === null ? null : pagesKey(origin, wayOf(contents, origin))
  committedKey.set(contents, next)
  if (next !== null) tracker.recordPageOpened(next)
}

function release (contents: WebContents, tracker: PageTracker): void {
  const key = committedKey.get(contents) ?? null
  if (key === null) return
  committedKey.set(contents, null)
  tracker.recordPageClosed(key)
}

/** Chromium's code for a load that was cancelled, which leaves the page before it in place. */
const ERR_ABORTED = -3

/**
 * A load that failed before its page showed commits Chromium's error page, which Electron reports with no `did-navigate`:
 * the document before it is gone all the same. A page that showed and then lost its connection also raises `did-fail-load`,
 * with no `did-fail-provisional-load` before it, and stays counted.
 */
function watchFailedLoads (contents: WebContents, tracker: PageTracker): void {
  let failedBeforeShowing: string | undefined
  contents.on('did-fail-provisional-load', (_event, code, _description, url, isMainFrame) => {
    if (isMainFrame) failedBeforeShowing = code === ERR_ABORTED ? undefined : url
  })
  contents.on('did-fail-load', (_event, _code, _description, url, isMainFrame) => {
    if (!isMainFrame) return
    const showedNothing = failedBeforeShowing === url
    failedBeforeShowing = undefined
    if (showedNothing && contents.getURL() === url) release(contents, tracker)
  })
}

/** Wires every 'window' WebContents the process ever makes into `tracker`. */
export function watchPages (app: Pick<App, 'on'>, tracker: PageTracker, wayOf: WayOf = () => 'own'): void {
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'window') return
    // A new document at the same origin the tab already showed (a reload)
    // still runs this: recordPageClosed then recordPageOpened for the SAME
    // origin, so a reload of an app's only page passes through zero and
    // fires onceEmpty -- exactly the "reloading the only page ends its
    // children" rule (ADR-0046).
    contents.on('did-navigate', (_navigateEvent, url) => { commit(contents, tracker, url, wayOf) })
    contents.on('destroyed', () => { release(contents, tracker) })
    contents.on('render-process-gone', () => { release(contents, tracker) })
    watchFailedLoads(contents, tracker)
  })
}
