// Where a panel of an integration may sit: a rectangle of whole pixels, inside the window's content, big enough to be a page.
// The one rule every panel host shares, so a placement that is wrong is refused here and not drawn over the chrome. No Electron.

/** Pixels, in the window's content coordinates. */
export interface PanelRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The window's content size. */
export interface ContentSize {
  readonly width: number
  readonly height: number
}

/** The smallest side a panel may have; a sliver is not a page a person can read or press. */
export const PANEL_MIN_SIDE = 64

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value)

/** `rect` when a panel may sit there in a window of `content`, else null. Anything that is not four whole numbers is refused. */
export function validPanelRect (rect: unknown, content: ContentSize): PanelRect | null {
  if (typeof rect !== 'object' || rect === null) return null
  const { x, y, width, height } = rect as Record<string, unknown>
  if (!whole(x) || !whole(y) || !whole(width) || !whole(height)) return null
  if (x < 0 || y < 0 || width < PANEL_MIN_SIDE || height < PANEL_MIN_SIDE) return null
  if (x + width > content.width || y + height > content.height) return null
  return { x, y, width, height }
}
