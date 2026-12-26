// Whether a site is in use right now: a page of it is open (shown, or in a tab that sleeps), its storage is being copied, or only a worker of it
// still runs. Every source is read when asked, so a test that replaces one sees every use.
import { isolationKeyFromUrl, originFromUrl } from '../../broker/policy/origin.js'

export type SiteBusy = 'open' | 'background' | 'copying' | null

/** The part of a web contents that is read. */
export interface ViewLike {
  isDestroyed: () => boolean
  getURL: () => string
}

/** A view that is not a page the person has open (a hidden document Orivon opened itself) is skipped when this is true. */
export type IgnoredView<V extends ViewLike = ViewLike> = (contents: V) => boolean

/** The part of a running service worker that is read. */
export interface WorkerLike {
  readonly scope: string
}

/** How many of `views` show `origin`, leaving out any an ignored predicate names. */
export function openViewsOf<V extends ViewLike> (origin: string, views: readonly V[], ignored: readonly IgnoredView<V>[]): number {
  return views.filter((view) => !view.isDestroyed() && !ignored.some((skip) => skip(view)) && isolationKeyFromUrl(view.getURL()) === origin).length
}

/**
 * The pages of `views` that run as `origin` and show no web address of their own (a popup at `about:blank`): no count of addresses finds them, and
 * what they can reach outlasts the site's handler. A view the shell parked on a blank page runs as no origin, so it is none of them.
 */
export function blankPagesRunningAs<V extends ViewLike & { readonly mainFrame: { readonly origin: string } }> (origin: string, views: readonly V[], ignored: readonly IgnoredView<V>[]): V[] {
  return views.filter((view) => !view.isDestroyed() && !ignored.some((skip) => skip(view)) && !/^https?:/iu.test(view.getURL()) && view.mainFrame.origin === origin)
}

/** How many of the running workers `running` (a session's `serviceWorkers.getAllRunning()`) belong to `origin`. */
export function runningWorkersOf (origin: string, running: Readonly<Record<number, WorkerLike>>): number {
  return Object.values(running).filter((worker) => originFromUrl(worker.scope) === origin).length
}

export interface SiteBusyDeps<V extends ViewLike = ViewLike> {
  readonly views: () => readonly V[]
  readonly ignoredViews: readonly IgnoredView<V>[]
  /** The addresses of tabs that hold a page but have no live view (a sleeping tab), which load their page again when they wake. */
  readonly sleepingTabUrls: () => readonly string[]
  readonly runningWorkers: (origin: string) => Promise<Readonly<Record<number, WorkerLike>>>
  readonly storageDocumentOpen: (origin: string) => boolean
}

/** What keeps `origin` in use, strongest first: a page, a copy of its storage, a worker; null when nothing does. */
export function createBusy<V extends ViewLike> (deps: SiteBusyDeps<V>): (origin: string) => Promise<SiteBusy> {
  return async (origin) => {
    if (openViewsOf(origin, deps.views(), deps.ignoredViews) > 0) return 'open'
    if (deps.sleepingTabUrls().some((url) => isolationKeyFromUrl(url) === origin)) return 'open'
    if (deps.storageDocumentOpen(origin)) return 'copying'
    return runningWorkersOf(origin, await deps.runningWorkers(origin)) > 0 ? 'background' : null
  }
}
