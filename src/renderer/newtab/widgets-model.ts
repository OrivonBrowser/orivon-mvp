// The widgets row of the new tab: what main answered about the widgets the person added, checked, and the arithmetic of where each
// one sits in the page. Pure, so the shape check and the sizes run under plain vitest; `widgets.ts` draws it.

/** One widget as main described it. */
export interface WidgetInfo {
  readonly id: string
  readonly name: string
  /** The site, as the Integrations page names it. */
  readonly origin: string
  readonly minWidth: number | null
  readonly minHeight: number | null
}

export interface WidgetList {
  readonly widgets: readonly WidgetInfo[]
  /** Whether the list can be changed from here: main says no in a private window. */
  readonly editable: boolean
  /** Why the order cannot be changed now, in main's words, when it cannot; absent when it can. */
  readonly orderHeld?: string
}

/** What the page draws until main has answered, and for an answer it cannot read. */
export const NO_WIDGETS: WidgetList = { widgets: [], editable: false }

/** The most widgets the page lists: main places no more at once. */
const MAX_WIDGETS = 8
const MAX_TEXT = 320
/** The most a sentence of main's may be: the words of a note are longer than a name. */
const MAX_NOTE = 400

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT
const room = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

/** The list out of what main answered; a record that is not one is left out, and anything else is none, so the page never fails to draw. */
export function readWidgets (answer: unknown): WidgetList {
  if (typeof answer !== 'object' || answer === null) return NO_WIDGETS
  const { widgets, editable, orderHeld } = answer as Record<string, unknown>
  if (!Array.isArray(widgets)) return NO_WIDGETS
  const seen = new Set<string>()
  const found: WidgetInfo[] = []
  for (const item of widgets as unknown[]) {
    if (typeof item !== 'object' || item === null) continue
    const { id, name, origin, minWidth, minHeight } = item as Record<string, unknown>
    if (!isText(id) || !isText(name) || !isText(origin) || seen.has(id)) continue
    seen.add(id)
    found.push({ id, name, origin, minWidth: room(minWidth), minHeight: room(minHeight) })
    if (found.length === MAX_WIDGETS) break
  }
  return { widgets: found, editable: editable === true, ...(typeof orderHeld === 'string' && orderHeld.length > 0 && orderHeld.length <= MAX_NOTE ? { orderHeld } : {}) }
}

/** Which way the widget at `index` of `list` can move: not past an end of the list, and not at all while main says the order is held, which `why` then says. */
export function movesOf (list: WidgetList, index: number): { readonly up: boolean, readonly down: boolean, readonly why?: string } {
  if (list.orderHeld !== undefined) return { up: false, down: false, why: list.orderHeld }
  return { up: index > 0, down: index < list.widgets.length - 1 }
}

/** The handle of a placement out of what main answered, or null when the widget could not be placed. */
export function readPlacement (answer: unknown): string | null {
  if (typeof answer !== 'object' || answer === null) return null
  const { placement } = answer as Record<string, unknown>
  return isText(placement) ? placement : null
}

/** How tall a widget's place is when it asks for no more. */
export const DEFAULT_BODY_HEIGHT = 180

/** What a place is at least wide in the two-column grid (a window of 600 pixels, less the cell's borders and margins); a widget that needs more takes both columns. */
export const COLUMN_WIDTH = 240

export const bodyHeight = (widget: Pick<WidgetInfo, 'minHeight'>): number => Math.max(DEFAULT_BODY_HEIGHT, Math.ceil(widget.minHeight ?? 0))

export const spansBothColumns = (widget: Pick<WidgetInfo, 'minWidth'>): boolean => (widget.minWidth ?? 0) > COLUMN_WIDTH

/** A place in the page, in CSS pixels from its top left corner. */
export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export function boxOf (rect: { readonly left: number, readonly top: number, readonly width: number, readonly height: number }): Box {
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
}

/** Whether a place has room for a view at all: a hidden section or a page not shown measures none. */
export const hasRoom = (box: Box): boolean => box.width >= 1 && box.height >= 1

/** Whether two places differ by less than half a pixel, which no one sees and main would only be told again. */
export function sameBox (a: Box | null, b: Box): boolean {
  return a !== null && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5
}

/** What the page knows of one cell's widget when it measures the cell again. */
export interface CellState {
  /** Main was asked to place it, and has not refused. */
  readonly asked: boolean
  /** Main answered with a placement. */
  readonly placed: boolean
  /** The place main was last told. */
  readonly last: Box | null
  /** The place main refused. */
  readonly failed: Box | null
}

/** What to do for a cell that measures `box`: ask for its widget, tell main its place moved, or leave it. */
export type CellStep = 'ask' | 'follow' | 'wait'

/** A refused place is asked for again only when the cell has another size, so a widget main will not show is not asked for on every pass. */
export function cellStep (cell: CellState, box: Box): CellStep {
  if (!hasRoom(box)) return 'wait'
  if (!cell.asked) return cell.failed !== null && cell.failed.width === box.width && cell.failed.height === box.height ? 'wait' : 'ask'
  return cell.placed && !sameBox(cell.last, box) ? 'follow' : 'wait'
}
