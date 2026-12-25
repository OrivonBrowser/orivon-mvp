// The shell's side of `orivon.app.setProgress`, `openDevTools` and the badge: keeps each tab's marks, redraws the strip,
// and tells the taskbar and the dock. No `electron` import: the installer supplies the windows and the calls.
import type { TabBadge, TabProgress, TabSurfaceHost } from '../../broker/transport/tab-surface.js'
import { badgeTotal, throttle, windowProgress, TabMarks, type TabMark } from './marks.js'

export interface TabSurfaceDeps<T extends object, W extends object> {
  readonly marks: TabMarks<T>
  /** The window whose tab strip holds `page`, or null for a page that is not a tab there now. */
  readonly windowOf: (page: T) => W | null
  /** Draws the tab strip of the window holding `page` again. */
  readonly redraw: (page: T) => void
  /** `null` takes the bar away. */
  readonly setProgressBar: (window: W, value: TabProgress | null) => void
  /** The dock's and the taskbar's count; 0 takes it away. */
  readonly setBadge: (count: number | 'dot', windows: readonly W[]) => void
  readonly allWindows: () => readonly W[]
  /** A private window shows neither. */
  readonly isPrivate: boolean
  /** Whether the person let the site show notifications. */
  readonly notificationsAllowed: (origin: string) => boolean
  /** A click or key press on the page that the browser saw, and uses it up. */
  readonly takeActivation: (page: T) => boolean
  /** Opens the developer tools as F12 does; false where F12 does nothing. */
  readonly openDevTools: (page: T) => Promise<boolean>
}

export interface TabSurface<T> extends TabSurfaceHost {
  /** The page went: its marks go. */
  readonly forget: (page: T) => void
  /** Redraws the taskbar after tabs moved or closed. */
  readonly sync: () => void
}

export function createTabSurface<T extends object, W extends object> (deps: TabSurfaceDeps<T, W>): TabSurface<T> {
  const changed = new Set<T>()
  const shownProgress = new Map<W, TabProgress>()
  let shownBadge: number | 'dot' = 0
  const badgedWindows = new WeakSet<W>()

  function update (): void {
    for (const page of changed) deps.redraw(page)
    changed.clear()
    if (deps.isPrivate) return
    const byWindow = new Map<W, TabMark[]>()
    const badged: TabMark[] = []
    for (const page of deps.marks.pages) {
      const window = deps.windowOf(page)
      const mark = deps.marks.get(page)
      if (window === null || mark === undefined) continue
      byWindow.set(window, [...(byWindow.get(window) ?? []), mark])
      if (mark.badge !== undefined && deps.notificationsAllowed(mark.origin)) badged.push(mark)
    }
    const open = deps.allWindows()
    for (const window of open) {
      const value = windowProgress(byWindow.get(window) ?? [])
      if (value === (shownProgress.get(window) ?? null)) continue
      if (value === null) shownProgress.delete(window)
      else shownProgress.set(window, value)
      deps.setProgressBar(window, value)
    }
    for (const window of shownProgress.keys()) if (!open.includes(window)) shownProgress.delete(window)
    const total = badgeTotal(badged) ?? 0
    // Only on a change, or for a window that opened since (Windows marks each one): an ordinary website's own badge reaches
    // the dock by itself, and is not overwritten while no app has a count.
    const targets = total !== shownBadge ? open : total === 0 ? [] : open.filter((window) => !badgedWindows.has(window))
    if (targets.length === 0 && total === shownBadge) return
    shownBadge = total
    for (const window of targets) badgedWindows.add(window)
    deps.setBadge(total, targets)
  }

  const schedule = throttle(update)

  function touched (page: T): void {
    changed.add(page)
    schedule()
  }

  return {
    setProgress (contents, origin, value) {
      const page = contents as T
      if (deps.windowOf(page) !== null && deps.marks.setProgress(page, origin, value)) touched(page)
    },
    setBadge (contents, origin, value: TabBadge | null) {
      const page = contents as T
      if (deps.windowOf(page) !== null && deps.marks.setBadge(page, origin, value)) touched(page)
    },
    async openDevTools (contents) {
      const page = contents as T
      if (deps.windowOf(page) === null || !deps.takeActivation(page)) return false
      return await deps.openDevTools(page)
    },
    forget (page) {
      if (deps.marks.clear(page)) touched(page)
    },
    sync () {
      if (deps.marks.pages.length > 0 || shownProgress.size > 0 || shownBadge !== 0) schedule()
    }
  }
}
