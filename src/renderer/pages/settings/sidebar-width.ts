// The arithmetic of the sidebar's width: the limits, what a key asks for, and what is kept between visits. No DOM,
// so a unit test reaches all of it; sidebar-resize.ts is the separator that uses it.

export const DEFAULT_WIDTH = 272
export const MIN_WIDTH = 200
export const MAX_WIDTH = 480
/** The content column keeps at least this much of the window, so a wide sidebar never leaves it unusable. */
export const MIN_CONTENT_WIDTH = 420
/** What one arrow key moves the edge, and with Shift held. */
export const KEY_STEP = 16
export const KEY_STEP_LARGE = 64

/** The widest the sidebar may be in a window `windowWidth` wide; never under the minimum. */
export function maxWidthFor (windowWidth: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, windowWidth - MIN_CONTENT_WIDTH))
}

/** `width` held between the minimum and what the window allows; a width that is not a number is the default. */
export function clampWidth (width: number, windowWidth: number): number {
  if (!Number.isFinite(width)) return Math.min(DEFAULT_WIDTH, maxWidthFor(windowWidth))
  return Math.min(maxWidthFor(windowWidth), Math.max(MIN_WIDTH, Math.round(width)))
}

/** The width a key on the separator asks for, or null for a key that does nothing. The right arrow widens, as the edge moves right. */
export function widthFromKey (key: string, width: number, windowWidth: number, large: boolean): number | null {
  const step = large ? KEY_STEP_LARGE : KEY_STEP
  switch (key) {
    case 'ArrowRight': return clampWidth(width + step, windowWidth)
    case 'ArrowLeft': return clampWidth(width - step, windowWidth)
    case 'Home': return MIN_WIDTH
    case 'End': return maxWidthFor(windowWidth)
    default: return null
  }
}

/** The part of a storage the width is kept in. */
export interface WidthStore {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

const KEY = 'orivon.settings.sidebarWidth'

/** The width kept from an earlier visit, or null when none is kept, the storage is unavailable or what it holds is not a whole number. */
export function readWidth (store: () => WidthStore | null): number | null {
  try {
    const text = store()?.getItem(KEY) ?? null
    return text !== null && /^\d{1,4}$/.test(text) ? Number(text) : null
  } catch {
    return null
  }
}

/** Keeps `width`; null puts the default back by keeping nothing. A storage that refuses is not an error: the width then lasts until the page is left. */
export function writeWidth (store: () => WidthStore | null, width: number | null): void {
  try {
    const target = store()
    if (width === null) target?.removeItem(KEY)
    else target?.setItem(KEY, String(width))
  } catch {
    // The page works the same without it.
  }
}
