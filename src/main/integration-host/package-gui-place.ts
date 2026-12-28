// Where the page of a package is drawn: the place the package page reports for its body, which is in the page's own pixels, moved to the window and cut to the tab's content area. The page
// only suggests the place, so a report that is not four finite numbers is refused and one that reaches past the area is cut: a package's page is never drawn over the browser's own
// controls, nor over the header the package page draws above it. No Electron.
import { PANEL_MIN_SIDE } from './panel-rect.js'
import type { PanelRect } from './panel-rect.js'

/** No page is wider or taller than this; a report of more is a page that is not telling the truth. */
const MAX_SIDE = 20_000

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SIDE

/** The place a page reported, `{ x, y, width, height }` and nothing else, or undefined. */
export function reportedRect (value: unknown): PanelRect | undefined {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 4) return undefined
  const { x, y, width, height } = value as Record<string, unknown>
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return undefined
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
}

/**
 * The window pixels of `rect` for a page of `zoom` whose area, the tab's view, is `area`: scaled, moved to the area's corner and cut to the area. Null when what is left is too small
 * to be a page, or `zoom` is not a size.
 */
export function placeInArea (rect: PanelRect, area: PanelRect, zoom: number): PanelRect | null {
  if (!Number.isFinite(zoom) || zoom <= 0) return null
  const left = Math.max(Math.round(area.x + rect.x * zoom), area.x)
  const top = Math.max(Math.round(area.y + rect.y * zoom), area.y)
  const right = Math.min(Math.round(area.x + (rect.x + rect.width) * zoom), area.x + area.width)
  const bottom = Math.min(Math.round(area.y + (rect.y + rect.height) * zoom), area.y + area.height)
  return right - left < PANEL_MIN_SIDE || bottom - top < PANEL_MIN_SIDE ? null : { x: left, y: top, width: right - left, height: bottom - top }
}
