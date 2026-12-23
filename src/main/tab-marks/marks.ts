// What app pages have put on their tabs, and what the taskbar and the dock are drawn from it. Pure: no `electron`
// import. A mark belongs to the page that set it, so it is keyed by that page's `webContents` and goes with it.
import type { TabBadge, TabProgress } from '../../broker/transport/tab-surface.js'

export interface TabMark {
  readonly origin: string
  progress?: TabProgress
  /** Order of the last change, across all tabs. */
  progressAt: number
  badge?: TabBadge
  badgeAt: number
}

/** Holds the marks, and only the pages that carry one. */
export class TabMarks<T> {
  private readonly marks = new Map<T, TabMark>()
  private changes = 0

  get (page: T): TabMark | undefined {
    return this.marks.get(page)
  }

  get pages (): readonly T[] {
    return [...this.marks.keys()]
  }

  /** True when what the page shows changed. */
  setProgress (page: T, origin: string, value: TabProgress | null): boolean {
    const mark = this.marks.get(page)
    if (value === null) {
      if (mark?.progress === undefined) return false
      delete mark.progress
      this.drop(page, mark)
      return true
    }
    if (mark?.progress === value) return false
    const next = mark ?? this.add(page, origin)
    next.progress = value
    next.progressAt = ++this.changes
    return true
  }

  /** True when what the page shows changed. */
  setBadge (page: T, origin: string, value: TabBadge | null): boolean {
    const mark = this.marks.get(page)
    if (value === null) {
      if (mark?.badge === undefined) return false
      delete mark.badge
      this.drop(page, mark)
      return true
    }
    if (mark?.badge === value) return false
    const next = mark ?? this.add(page, origin)
    next.badge = value
    next.badgeAt = ++this.changes
    return true
  }

  /** Everything the page had put up. True when it had anything. */
  clear (page: T): boolean {
    return this.marks.delete(page)
  }

  private add (page: T, origin: string): TabMark {
    const mark: TabMark = { origin, progressAt: 0, badgeAt: 0 }
    this.marks.set(page, mark)
    return mark
  }

  private drop (page: T, mark: TabMark): void {
    if (mark.progress === undefined && mark.badge === undefined) this.marks.delete(page)
  }
}

/** The progress one window's taskbar entry shows: the tab's that changed last. */
export function windowProgress (marks: readonly TabMark[]): TabProgress | null {
  let latest: TabMark | undefined
  for (const mark of marks) if (mark.progress !== undefined && (latest === undefined || mark.progressAt > latest.progressAt)) latest = mark
  return latest?.progress ?? null
}

/** The count for the dock: one for each site (its tab that changed last), added up. A site with a dot and no number counts 0; with no number at all, a dot stays a dot. */
export function badgeTotal (marks: readonly TabMark[]): number | 'dot' | null {
  const sites = new Map<string, TabMark>()
  for (const mark of marks) {
    if (mark.badge === undefined) continue
    const held = sites.get(mark.origin)
    if (held === undefined || mark.badgeAt > held.badgeAt) sites.set(mark.origin, mark)
  }
  if (sites.size === 0) return null
  let total = 0
  for (const mark of sites.values()) if (typeof mark.badge === 'number') total += mark.badge
  return total === 0 ? 'dot' : Math.min(total, Number.MAX_SAFE_INTEGER)
}

/** Between two updates of the tab strip and the taskbar, however often a page calls: four a second at most. */
export const UPDATE_GAP_MS = 250

/** Runs `run` at once, then at most once per `UPDATE_GAP_MS` while asked again, and once more for the last ask. */
export function throttle (run: () => void, gapMs: number = UPDATE_GAP_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let again = false
  const fire = (): void => {
    again = false
    timer = setTimeout(() => {
      timer = undefined
      if (again) fire()
    }, gapMs)
    run()
  }
  return () => {
    if (timer === undefined) fire()
    else again = true
  }
}
