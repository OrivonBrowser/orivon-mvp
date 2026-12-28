// Tells the browser how tall an Account's panel page is, for a page that never says so itself: the preload measures the page's own content and reports it once it has
// stopped changing, and stops for good the first time the page calls `setHeight`, which is then the page's word. The sheet narrows either to the room it has; the
// measure is only what the page lays out, so a page can claim no more than it could by asking.

/** How long the page's size must hold before it is reported, so a page that is still drawing its first words is not reported as empty. */
export const SETTLE_MS = 100
/** The most a report carries: what the browser's answer to a height accepts. */
export const MAX_REPORT_PX = 20_000

export interface HeightWatch {
  /** The page's size may have changed. */
  readonly changed: () => void
  /** The page asked for a height itself: nothing is measured for it from here on. */
  readonly asked: () => void
}

export interface HeightWatchDeps {
  /** The height of the page's content in pixels. */
  readonly measure: () => number
  readonly send: (px: number) => void
  readonly schedule: (run: () => void, ms: number) => unknown
  readonly clear: (handle: unknown) => void
}

/** The watch: reports a whole number of pixels, once per settled change, and never the same one twice in a row. */
export function createHeightWatch (deps: HeightWatchDeps): HeightWatch {
  let timer: unknown
  let waiting = false
  let taken = false
  let last = -1
  const flush = (): void => {
    waiting = false
    if (taken) return
    const measured = deps.measure()
    if (!Number.isFinite(measured) || measured < 0) return
    const px = Math.min(MAX_REPORT_PX, Math.ceil(measured))
    if (px === last) return
    last = px
    deps.send(px)
  }
  return {
    changed: () => {
      if (taken) return
      if (waiting) deps.clear(timer)
      waiting = true
      timer = deps.schedule(flush, SETTLE_MS)
    },
    asked: () => {
      taken = true
      if (waiting) deps.clear(timer)
      waiting = false
    }
  }
}
