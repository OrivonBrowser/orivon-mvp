// Where a widget shows inside a page: the rectangle the page asks for, kept inside the page's own area, and the handles of the
// placements a page holds. Pure, so the arithmetic and the limits run under plain vitest; the views are `widget-host.ts`'s.
import type { AddedWidget } from './widget-entries.js'

/** A position and a size in CSS pixels from the page's top left corner, or in window pixels once placed. */
export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** What a page may hold at once. */
export const MAX_PLACEMENTS = 8
/** The largest a rectangle may be or be placed from the corner: nothing real is wider than a very large screen. */
const MAX_EXTENT = 16_384

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** The rectangle a page asked for, or null when a number is missing, not finite, out of range or the size is not positive. */
export function readRect (x: unknown, y: unknown, width: unknown, height: unknown): Rect | null {
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return null
  if (width < 1 || height < 1 || width > MAX_EXTENT || height > MAX_EXTENT || Math.abs(x) > MAX_EXTENT * 4 || Math.abs(y) > MAX_EXTENT * 4) return null
  return { x, y, width, height }
}

/** Whether the rectangle is at least as large as the widget says it needs. */
export function meetsMinimum (rect: Rect, widget: Pick<AddedWidget['widget'], 'minWidth' | 'minHeight'>): boolean {
  return rect.width >= (widget.minWidth ?? 0) && rect.height >= (widget.minHeight ?? 0)
}

/** The least of a widget that shows when a page cuts it at the edge of its area: under this much, in window pixels, is a sliver of another site's page, and nothing the person could be asked to read or press. */
export const MIN_SHOWN_PX = 48

/**
 * Whether the part of a widget that `shown` is (window pixels) is enough of it: at least what the widget declares it needs, in the
 * page's own pixels, and at least `MIN_SHOWN_PX` (a widget asked for something smaller than that is shown whole or not at all).
 * `asked` is what the page asked for, in window pixels; a page that places a widget mostly outside its area cannot keep a sliver.
 */
export function showsEnough (shown: Rect, asked: Rect, widget: Pick<AddedWidget['widget'], 'minWidth' | 'minHeight'>, zoom: number): boolean {
  const wide = Math.max((widget.minWidth ?? 0) * zoom, Math.min(Math.floor(asked.width), MIN_SHOWN_PX))
  const tall = Math.max((widget.minHeight ?? 0) * zoom, Math.min(Math.floor(asked.height), MIN_SHOWN_PX))
  return shown.width >= wide && shown.height >= tall
}

/** The rectangle in window pixels: scaled by the page's zoom and moved to the corner of the area the page fills. */
export function inWindow (rect: Rect, area: Rect, zoom: number): Rect {
  return { x: area.x + rect.x * zoom, y: area.y + rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom }
}

/**
 * The part of `box` that lies inside `area`, in whole pixels, or null when none does. A widget half scrolled out of the page is
 * shown as the visible half and never over the browser's own controls.
 */
export function clampToArea (box: Rect, area: Rect): Rect | null {
  const left = Math.max(Math.round(box.x), area.x)
  const top = Math.max(Math.round(box.y), area.y)
  const right = Math.min(Math.round(box.x + box.width), area.x + area.width)
  const bottom = Math.min(Math.round(box.y + box.height), area.y + area.height)
  return right - left < 1 || bottom - top < 1 ? null : { x: left, y: top, width: right - left, height: bottom - top }
}

/** Whether `target` is the page `allowed` names: the same origin and path, whatever the query or the fragment. */
export function samePage (target: string, allowed: string): boolean {
  try {
    const a = new URL(target)
    const b = new URL(allowed)
    return a.origin === b.origin && a.pathname === b.pathname
  } catch {
    return false
  }
}

/** One widget shown in one page. */
export interface Placement<Owner> {
  /** What the page holds to move or remove it. */
  readonly handle: string
  readonly owner: Owner
  /** The registry id of the widget row. */
  readonly widgetId: string
  readonly rect: Rect
}

/** The placements of every page, each page's own: a page moves and removes only what it placed. */
export class PlacementBook<Owner> {
  private readonly placements = new Map<string, Placement<Owner>>()
  private next = 1

  constructor (private readonly max: number = MAX_PLACEMENTS) {}

  /** The new placement, or null when the owner holds as many as it may. */
  place (owner: Owner, widgetId: string, rect: Rect): Placement<Owner> | null {
    if (this.of(owner).length >= this.max) return null
    const placement = { handle: `p${String(this.next++)}`, owner, widgetId, rect }
    this.placements.set(placement.handle, placement)
    return placement
  }

  find (owner: Owner, handle: string): Placement<Owner> | undefined {
    const found = this.placements.get(handle)
    return found !== undefined && found.owner === owner ? found : undefined
  }

  move (owner: Owner, handle: string, rect: Rect): Placement<Owner> | undefined {
    const found = this.find(owner, handle)
    if (found === undefined) return undefined
    const moved = { ...found, rect }
    this.placements.set(handle, moved)
    return moved
  }

  remove (owner: Owner, handle: string): Placement<Owner> | undefined {
    const found = this.find(owner, handle)
    if (found !== undefined) this.placements.delete(handle)
    return found
  }

  /** In the order they were placed. */
  of (owner: Owner): Placement<Owner>[] {
    return [...this.placements.values()].filter((placement) => placement.owner === owner)
  }

  all (): Placement<Owner>[] {
    return [...this.placements.values()]
  }

  /** The owners that hold a placement, each once. */
  owners (): Owner[] {
    return [...new Set(this.all().map((placement) => placement.owner))]
  }
}

/** What places a widget for a page: the host in the browser, a stand-in in a unit test. `owner` is the page's tab, and each call throws an `OrivonError` when it cannot be done. */
export interface WidgetPlacer {
  place: (owner: unknown, added: AddedWidget, rect: Rect) => string
  move: (owner: unknown, handle: string, rect: Rect) => boolean
  remove: (owner: unknown, handle: string) => boolean
}
