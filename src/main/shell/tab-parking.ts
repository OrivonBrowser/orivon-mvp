// Reusing a tab's view across a navigation that changes which session it
// must run in: an app tab leaving for another origin parks its view on
// about:blank instead of closing it, so returning to the app does not pay
// for a fresh renderer and a fresh capability re-check. A concern of its
// own -- park, retire, take back, or repartition outright -- separate from
// tab-view.ts's own "how one tab's WebContentsView is constructed and
// wired" (see that directory's README, `## Design notes`, for why the two
// stay apart).
import { originFromUrl } from '../../broker/policy/origin.js'
import { INTERNAL_PARTITION } from '../pages/internal-pages.js'
import { isLocalPartition } from '../local-files/partition.js'
import type { TabRecord } from './tab-types.js'
import type { NavigationReferrer } from './navigation-referrer.js'
import { applyTabSignals } from './tab-signals.js'
import { carryHistory, listOf } from './tab-history.js'
import { EMPTY_OUTER, keepBehind, leaveView } from './tab-outer-history.js'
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

/** The identity a view parks under, so a tab returning to it can find it
 * again. A cache-served app keeps its own partition string, unique per app
 * already. A registered app with NO partition of its own (ADR-0044: held
 * grants, delivered from the network) still needs a key that is unique to
 * IT and not to every other app sharing the default session -- its own
 * origin -- or the first such app to retire in this tab would hand its
 * parked view to whichever different app returns first. Neither an
 * unregistered page nor a partition-less view with no derivable origin has
 * anything worth keeping past a navigation away. */
function parkKeyFor (partition: string | undefined, isAppTab: boolean, origin: string | null): string | undefined {
  // A local file's view is closed, never parked: the shared session holds every unrecorded file, so a parked view would carry one file's history to the next.
  if (isLocalPartition(partition)) return undefined
  if (partition !== undefined) return partition
  return isAppTab && origin !== null ? `app:${origin}` : undefined
}

/** An app's view is parked on about:blank for the tab's return; any other
 * view is closed, an internal page's included: it is one per window and is
 * opened again from the shell, not returned to. */
function retireView (record: TabRecord, view: WebContentsView, partition: string | undefined): void {
  record.host.devtools?.closeFor(view.webContents)
  const key = parkKeyFor(partition, appTabViews.has(view), appTabOrigins.get(view) ?? null)
  const page = pageOf(view)
  if (key === undefined || partition === INTERNAL_PARTITION || page === undefined) {
    closeView(view)
    return
  }
  record.parkedViews.set(key, view)
  void page.loadURL('about:blank')
}

/** The view this tab parked for `target`, if it can serve it. Its app-tab
 * flag was fixed when it was built, so one that no longer matches its
 * origin's registration is closed, and the tab gets the fresh view it would
 * have had anyway. */
function takeParkedView (record: TabRecord, partition: string | undefined, appTabArgs: string[] | undefined, target: string): WebContentsView | undefined {
  const key = parkKeyFor(partition, appTabArgs !== undefined, originFromUrl(target))
  if (key === undefined) return undefined
  const view = record.parkedViews.get(key)
  if (view === undefined) return undefined
  record.parkedViews.delete(key)
  if (pageOf(view) !== undefined && appTabViews.has(view) === (appTabArgs !== undefined)) return view
  closeView(view)
  return undefined
}

/** Closes the views a tab parked for the apps it left: the tab is going. */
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
 * A view leaving an app's partition is parked rather than closed, and a tab
 * coming back to that app gets it again, with the app's sessionStorage. A
 * swap within one session (the app-tab flag flipping on a newly registered
 * origin, an opener being cut) carries the back and forward list over with
 * `NavigationHistory.restore`. Any other swap moves the pages of the view
 * being left into the tab's outer history (tab-outer-history.ts), where the
 * Back button still reaches them; a returning parked view is left holding
 * only the page it returns to (tab-history.ts's `settleOuterHistory`).
 *
 * `referrer`, when the caller stopped a page's own navigation to make the move,
 * is the document address and policy Chromium applies to `target` (pre-partition.ts);
 * a view that carries the old list and loads `target` after it sends it too, and one that loads nothing has none to send. */
export function repartitionView (
  id: string,
  record: TabRecord,
  target: string,
  nextPartition: string | undefined,
  step = false,
  referrer?: NavigationReferrer
): void {
  const { host } = record
  // A navigation that commits as the window closes must not make a view nobody will close.
  if (host.isClosing()) return
  const oldView = record.view
  const oldPartition = record.partition
  const wasShown = host.isShown(id)

  // A step through the tab's own history is the only way into the new-tab page's view; an address that merely matches stays an ordinary page.
  const dashboard = step && target === host.dashboardUrl
  const appTabArgs = dashboard ? undefined : appTabArgsFor(target, host.broker)
  const parked = dashboard ? undefined : takeParkedView(record, nextPartition, appTabArgs, target)
  const newView = parked ?? (dashboard ? makeDashboardView(target) : makeTabView(host.preloadPath, nextPartition, appTabArgs, { target }))
  record.view = newView
  record.partition = nextPartition
  record.isDashboardTab = dashboard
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
  retireView(record, oldView, oldPartition)

  if (wasShown) host.attachView(id, newView)

  if (!carried) {
    if (referrer === undefined) void newView.webContents.loadURL(target)
    else void newView.webContents.loadURL(target, { httpReferrer: referrer })
  }
}
