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
type Committed = WeakMap<WebContents, string | null>

/**
 * ALWAYS closes the previous document's origin before opening the new one's,
 * even when they are the SAME origin: `did-navigate` fires once per document,
 * a reload included, and a reload must pass through zero for an app's only
 * page (ADR-0046: "reloading the only page ends its children"). Only
 * `did-navigate-in-page`, which this file never listens for, must not.
 */
function commit (committedKey: Committed, contents: WebContents, tracker: PageTracker, url: string, wayOf: WayOf): void {
  const prev = committedKey.get(contents) ?? null
  if (prev !== null) tracker.recordPageClosed(prev)
  const origin = originFromUrl(url)
  const next = origin === null ? null : pagesKey(origin, wayOf(contents, origin))
  committedKey.set(contents, next)
  if (next !== null) tracker.recordPageOpened(next)
}

function release (committedKey: Committed, contents: WebContents, tracker: PageTracker): void {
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
function watchFailedLoads (committed: Committed, contents: WebContents, tracker: PageTracker): void {
  let failedBeforeShowing: string | undefined
  contents.on('did-fail-provisional-load', (_event, code, _description, url, isMainFrame) => {
    if (isMainFrame) failedBeforeShowing = code === ERR_ABORTED ? undefined : url
  })
  contents.on('did-fail-load', (_event, _code, _description, url, isMainFrame) => {
    if (!isMainFrame) return
    const showedNothing = failedBeforeShowing === url
    failedBeforeShowing = undefined
    if (showedNothing && contents.getURL() === url) release(committed, contents, tracker)
  })
}

/**
 * Counts `contents`, a page of `origin`, as one that leaves by `way` from now on. What works for a page may leave another way than it was counted
 * under when it committed (an integration's dashboard takes its site's tunnel, ../sessions/page-way.ts), and the end of that work is watched by the way.
 */
export type CountAs = (contents: WebContents, origin: string, way: PageWay) => void

/**
 * Wires every 'window' WebContents the process ever makes into `tracker`, but those `ignored` says are no page of a site (an integration's
 * panel is one: it is a view of the window, and a site's children must not outlive their last tab because of it). `ignored` is asked at
 * each commit and not when the contents is made, because a view is made before its owner can mark it. A page is counted under its origin,
 * or, when `wayOf` is given, apart from the pages of its origin that leave another way (`pagesKey`).
 */
export function watchPages (app: Pick<App, 'on'>, tracker: PageTracker, ignored: (contents: WebContents) => boolean = () => false, wayOf: WayOf = () => 'own'): CountAs {
  const committed: Committed = new WeakMap()
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'window') return
    // A new document at the same origin the tab already showed (a reload)
    // still runs this: recordPageClosed then recordPageOpened for the SAME
    // origin, so a reload of an app's only page passes through zero and
    // fires onceEmpty -- exactly the "reloading the only page ends its
    // children" rule (ADR-0046).
    contents.on('did-navigate', (_navigateEvent, url) => { if (!ignored(contents)) commit(committed, contents, tracker, url, wayOf) })
    contents.on('destroyed', () => { release(committed, contents, tracker) })
    contents.on('render-process-gone', () => { release(committed, contents, tracker) })
    watchFailedLoads(committed, contents, tracker)
  })
  return (contents, origin, way) => {
    const key = committed.get(contents) ?? null
    if (key === null || (key !== origin && !key.endsWith(` ${origin}`))) return
    const next = pagesKey(origin, way)
    if (next === key) return
    // Opened before closed, so that a way another page still has is never seen empty in between.
    tracker.recordPageOpened(next)
    committed.set(contents, next)
    tracker.recordPageClosed(key)
  }
}
