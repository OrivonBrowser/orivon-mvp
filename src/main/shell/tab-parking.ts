// Reusing a tab's view across a navigation that changes which session or
// which kind of view it must run in: a tab leaving an app, or a website in
// the shared session, parks that view on about:blank instead of closing it,
// so returning gives the page its sessionStorage back (and, for an app, does
// not pay for a fresh renderer and a fresh capability re-check). A concern of its
// own -- park, retire, take back, or repartition outright -- separate from
// tab-view.ts's own "how one tab's WebContentsView is constructed and
// wired" (see that directory's README, `## Design notes`, for why the two
// stay apart).
import { originFromUrl } from '../../broker/policy/origin.js'
import { INTERNAL_PARTITION } from '../pages/internal-pages.js'
import { isLocalPartition } from '../local-files/partition.js'
import type { TabRecord } from './tab-types.js'
import type { NavigationReferrer } from './navigation-referrer.js'
import { forgetOpenedByPage } from './opened-by-page.js'
import { applyTabSignals } from './tab-signals.js'
import { endTypedSearchUnless } from './inflight-url.js'
import { carryHistory, listOf } from './tab-history.js'
import { EMPTY_OUTER, keepBehind, leaveView } from './tab-outer-history.js'
import { holdSessionStorage, readSessionStorage, SESSION_STORAGE_CARRY_FLAG, showsOriginOf } from './session-storage-handoff.js'
import { followLastMove, watchNewDocument } from './page-moves.js'
import { loadForPage } from './page-started-load.js'
import type { StorageSnapshot } from './session-storage-snapshot.js'
import { storageMayCrossSwap } from './tab-partition.js'
import { appTabArgsFor, appTabOrigins, appTabViews, dashboardViews, makeDashboardView, makeTabView, wireView } from './tab-view.js'
import type { WebContents, WebContentsView } from 'electron'

/** A view's page, or undefined once it is closed: Electron leaves a closed view's webContents undefined, and other code
 * closes parked pages (an update settling, a block). */
function pageOf (view: WebContentsView): WebContents | undefined {
  const page = view.webContents as WebContents | undefined
  return page === undefined || page.isDestroyed() ? undefined : page
}

function closeView (view: WebContentsView): void {
  pageOf(view)?.close()
}

/** The key a tab parks its website view under: one for the tab, because every website in the shared session already
 * shares one view for as long as no swap lies between them. */
const WEBSITE_PARK_KEY = 'site:'

/** The identity a view parks under, so a tab returning to it can find it
 * again. A cache-served app keeps its own partition string, unique per app
 * already. A registered app with NO partition of its own (ADR-0044: held
 * grants, delivered from the network) still needs a key that is unique to
 * IT and not to every other app sharing the default session -- its own
 * origin -- or the first such app to retire in this tab would hand its
 * parked view to whichever different app returns first. A website in the
 * default session has the one key above, `parksWebsite` saying whether its
 * view is one to keep. An app with no derivable origin has none. */
export function parkKeyFor (partition: string | undefined, isAppTab: boolean, origin: string | null, parksWebsite: boolean): string | undefined {
  // A local file's view is closed, never parked: the shared session holds every unrecorded file, so a parked view would carry one file's history to the next.
  if (isLocalPartition(partition)) return undefined
  if (partition !== undefined) return partition
  if (isAppTab) return origin !== null ? `app:${origin}` : undefined
  return parksWebsite ? WEBSITE_PARK_KEY : undefined
}

/** Whether `contents` still holds a link to the page that opened it. A page that reads it keeps the handle for as long as the
 * view lives, so a view with one is closed, not kept: a tab cuts that link by building a view without it. A failed read counts as a link. */
function hasOpener (contents: WebContents): boolean {
  try {
    return contents.opener !== null && contents.opener !== undefined
  } catch {
    return true
  }
}

/** An app's view, and a website's in the default session, is parked on about:blank for the tab's return; any other
 * view is closed: an internal page's, which is one per window and is opened again from the shell, not returned to; the
 * new-tab page's while it shows that page (`showedNewTab`: a view built for it that has since loaded a website is kept as
 * any website's is); a local file's; and any view that holds a link to its opener, an app's included (./DESIGN.md). A view
 * already parked under the key is closed, so a tab never keeps two. */
export function retireView (record: TabRecord, view: WebContentsView, partition: string | undefined, showedNewTab: boolean): void {
  record.host.devtools?.closeFor(view.webContents)
  const page = pageOf(view)
  const key = page === undefined || hasOpener(page) ? undefined : parkKeyFor(partition, appTabViews.has(view), appTabOrigins.get(view) ?? null, !showedNewTab)
  if (key === undefined || partition === INTERNAL_PARTITION || page === undefined) {
    closeView(view)
    return
  }
  const displaced = record.parkedViews.get(key)
  if (displaced !== undefined && displaced !== view) closeView(displaced)
  record.parkedViews.set(key, view)
  forgetOpenedByPage(page)
  void page.loadURL('about:blank')
}

/** The view this tab parked for `target`, if it can serve it: its app-tab flag was fixed when it was built, so a view that no longer matches
 * its origin's registration cannot. Nothing is taken. */
function parkedViewFor (record: TabRecord, partition: string | undefined, appTabArgs: string[] | undefined, target: string): { key: string, view: WebContentsView, fits: boolean } | undefined {
  const key = parkKeyFor(partition, appTabArgs !== undefined, originFromUrl(target), true)
  if (key === undefined) return undefined
  const view = record.parkedViews.get(key)
  if (view === undefined) return undefined
  return { key, view, fits: pageOf(view) !== undefined && appTabViews.has(view) === (appTabArgs !== undefined) }
}

/** The view this tab parked for `target`, taken out of the tab's keeping, if it can serve it. One that no longer matches is closed, and the tab gets the fresh view it would
 * have had anyway. */
function takeParkedView (record: TabRecord, partition: string | undefined, appTabArgs: string[] | undefined, target: string): WebContentsView | undefined {
  const found = parkedViewFor(record, partition, appTabArgs, target)
  if (found === undefined) return undefined
  record.parkedViews.delete(found.key)
  if (found.fits) return found.view
  closeView(found.view)
  return undefined
}

/** Closes the views a tab parked for the apps and the website it left: the tab is going. */
export function closeParkedViews (record: TabRecord): void {
  for (const view of record.parkedViews.values()) closeView(view)
  record.parkedViews.clear()
}

/** Swaps the view `record` shows for one in `nextPartition` -- the ONLY way
 * to change a tab's Electron session partition after creation (Electron fixes
 * `webPreferences.partition` at construction; there is no live "reassign
 * session" API). Guarded by `partitionChanged` so it never fires for a
 * same-origin navigation, a rejected/about:blank fallback or the dashboard.
 * Called for a typed target (pre-fetch) and a gateway link, both through
 * load-in-tab.ts, from tab-view.ts's wireView()'s did-navigate handler
 * (a redirect, clicked link, form submission or script navigation -- the
 * target is only known once Chromium has already committed it), and for a
 * Back or Forward past the ends of the view (`step`).
 *
 * A view leaving an app, or a website in the shared session, is parked rather
 * than closed, and a tab coming back to that app, or to any website in the
 * shared session, gets it again, with the page's sessionStorage. A swap within one session (the app-tab flag flipping on a newly registered
 * origin, an opener being cut) carries the back and forward list over with
 * `NavigationHistory.restore`. Any other swap moves the pages of the view
 * being left into the tab's outer history (tab-outer-history.ts), where the
 * Back button still reaches them; a returning parked view is left holding
 * only the page it returns to (tab-history.ts's `settleOuterHistory`).
 *
 * `referrer` is the document address and policy the load of `target` carries: the one Chromium applies to a navigation the
 * caller stopped to make the move (pre-partition.ts), or the one the request of a page that has already committed carried
 * (page-referrer-policy.ts, for the move at `did-navigate`). A view that carries the old list and loads `target` after it sends it
 * too, and one that loads nothing has none to send.
 *
 * `carryStorage`: when the page the tab shows is of `target`'s origin, has no opener, and the swap does not cross a route (`storageMayCrossSwap`), its
 * sessionStorage goes to the new view, which a parked view that returns already holds. Reading it takes a moment of the old page's
 * time, so the swap is made once the page has answered, and not at all when the tab has moved on by then (./DESIGN.md says why).
 * Where the swap loads the page's own address again, what the page writes to it meanwhile is not moving on: the new view opens
 * at the last such address (page-moves.ts).
 *
 * `startedBy` is the page whose navigation the caller stopped to make the move: the load that stands in for it takes the cookies that page's
 * would have (page-started-load.ts). It is given to the swap, which may be made only once the old page has answered. */
export function repartitionView (
  id: string,
  record: TabRecord,
  target: string,
  nextPartition: string | undefined,
  step = false,
  referrer?: NavigationReferrer,
  carryStorage = false,
  startedBy?: string
): void {
  const { host } = record
  // A navigation that commits as the window closes must not make a view nobody will close.
  if (host.isClosing()) return
  const oldView = record.view
  const dashboard = step && target === host.dashboardUrl
  const parkedFits = dashboard ? false : parkedViewFor(record, nextPartition, appTabArgsFor(target, host.broker), target)?.fits === true
  const mayFollow = carryStorage && !step && !dashboard && storageMayCrossSwap(target, record.partition, nextPartition, record.tunnelChoice)
  const shownAt = oldView.webContents.isDestroyed() ? '' : oldView.webContents.getURL()
  /** The swap, to `address`: the page's own address as it is now, or the one asked for. */
  const swap = (address: string, storage: StorageSnapshot | undefined): void => {
    swapView(id, record, address, nextPartition, step, referrer, storage, startedBy)
    const newView = record.view
    if (mayFollow && shownAt === target && newView !== oldView && !oldView.webContents.isDestroyed()) {
      followLastMove(oldView.webContents, newView.webContents, address, referrer, () => record.view === newView)
    }
  }
  // A page that still has an opener runs its scripts, with that opener, for as long as the swap waits: a swap made to cut it must not wait.
  const hasOpener = !oldView.webContents.isDestroyed() && oldView.webContents.opener !== null && oldView.webContents.opener !== undefined
  if (!mayFollow || parkedFits || hasOpener || !showsOriginOf(oldView.webContents, target)) {
    swap(target, undefined)
    return
  }
  const document = watchNewDocument(oldView.webContents)
  void readSessionStorage(oldView.webContents, target).then((snapshot) => {
    document.stop()
    // Still where the move began: another swap, a page that went on, a closed view or tab make it moot.
    if (record.view !== oldView || oldView.webContents.isDestroyed() || host.isClosing()) return
    const now = oldView.webContents.getURL()
    // Another site's address is one on its way in, which the tab names before it commits: a page writes only its own origin's in place.
    if (now !== shownAt && (document.replaced() || originFromUrl(now) !== originFromUrl(shownAt))) return
    swap(target === shownAt ? now : target, snapshot)
  }).catch((error: unknown) => { console.error('[shell] a view swap that waited for the page\'s sessionStorage failed:', error) })
}

function swapView (
  id: string,
  record: TabRecord,
  target: string,
  nextPartition: string | undefined,
  step: boolean,
  referrer: NavigationReferrer | undefined,
  storage: StorageSnapshot | undefined,
  startedBy: string | undefined
): void {
  const { host } = record
  if (host.isClosing()) return
  const oldView = record.view
  const oldPartition = record.partition
  const showedNewTab = record.isDashboardTab
  const wasShown = host.isShown(id)

  // A step through the tab's own history is the only way into the new-tab page's view; an address that merely matches stays an ordinary page.
  const dashboard = step && target === host.dashboardUrl
  const appTabArgs = dashboard ? undefined : appTabArgsFor(target, host.broker)
  const parked = dashboard ? undefined : takeParkedView(record, nextPartition, appTabArgs, target)
  const viewArgs = storage === undefined ? appTabArgs : [...(appTabArgs ?? []), SESSION_STORAGE_CARRY_FLAG]
  const newView = parked ?? (dashboard ? makeDashboardView(target) : makeTabView(host.preloadPath, nextPartition, viewArgs, { target }))
  if (storage !== undefined && parked === undefined) holdSessionStorage(newView.webContents, storage)
  record.view = newView
  record.partition = nextPartition
  // The events of the view being left are ignored from here on, so a typed search it was loading ends here unless this swap is the one that loads it.
  endTypedSearchUnless(record, target)
  record.isDashboardTab = dashboard
  delete record.dashboardUrl
  record.internalPage = null
  if (parked === undefined) wireView(id, record)
  else applyTabSignals(id, record)

  // Same tab, fresh WebContents -- the lifecycle seam's one event tab-
  // view.ts raises directly (tab-lifecycle.ts's own doc says why).
  host.tabLifecycle?.viewReplaced(oldView.webContents, newView.webContents, host.window)

  // The list is read while the old view still holds it. A typed address has
  // not committed yet, so the pages up to the one being left carry and the
  // address loads after them. Same session, so no cookie, storage or
  // partition boundary is crossed.
  const left = oldView.webContents.isDestroyed() ? null : listOf(oldView.webContents)
  // The new-tab page stays out of a carried list, because Back would reach it in a view that cannot show it.
  const heldDashboard = dashboardViews.has(oldView) ? host.dashboardUrl : undefined
  const carried = !step && parked === undefined && oldPartition === nextPartition && left !== null && carryHistory(oldView.webContents, newView.webContents, target, heldDashboard, referrer)
  // Whatever the new view does not hold stays with the tab. A step has already moved the pages it leaves.
  const outer = record.outer ?? EMPTY_OUTER
  const kept = step || left === null ? outer : carried ? keepBehind(outer, left.entries, heldDashboard) : leaveView(outer, left.entries, left.index, left.entries[left.index]?.url === target, host.dashboardUrl)
  record.outer = { back: kept.back, forward: kept.forward, ...(parked !== undefined || kept.trimOnCommit === true ? { trimOnCommit: true } : {}) }

  // Only once the record shows the new view: the old one's handlers then
  // ignore it, so closing it here cannot reach forgetTab().
  retireView(record, oldView, oldPartition, showedNewTab)

  if (wasShown) host.attachView(id, newView)

  if (!carried) {
    if (referrer === undefined) void newView.webContents.loadURL(target)
    else void newView.webContents.loadURL(target, { httpReferrer: referrer })
  }
  if (startedBy !== undefined) loadForPage(newView.webContents, startedBy, target)
}
