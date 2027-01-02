// Where a held thing would go if it were let go now. The rules are a phone's: over the middle of an app it joins it, over the rest of that
// app's place the app steps aside, over an empty place it lands there. The page hands in what it measured; nothing here touches it.
import type { Item, Placed } from './arrangement.js'
import { cellAt, keyAt, nearestCell, nearestFree, placeAll, stepAside, type Cell, type Grid, type Places } from './grid.js'

export type DropTarget =
  /** On Home at `to`, with everything else at `places`; `aside` when one of them stepped aside for it. */
  | { readonly kind: 'cell', readonly to: Cell, readonly places: Places, readonly aside: boolean }
  /** Into the app or folder with `key`. In the dock, `gap` is where a gap stands open beside it. */
  | { readonly kind: 'join', readonly shelf: 'home', readonly key: string, readonly places: Places }
  | { readonly kind: 'join', readonly shelf: 'dock', readonly key: string, readonly gap: number | null }
  /** In the dock before the one at `index`; `open` when the others make room for it, which they do not while it may yet join one. */
  | { readonly kind: 'dock', readonly index: number, readonly open: boolean }
  | { readonly kind: 'dock-full' }
  | { readonly kind: 'remove' }

/** How far from the middle of an app's icon a held app joins it. */
const JOIN_RADIUS = 30
const DOCK_JOIN_REACH = 19
/** The middle of the icon in its cell, from the top. */
export const ICON_MIDDLE = 33
/** How long a thing is held over a place before the one there steps aside, so that passing over one moves nothing. */
export const STEP_ASIDE_MS = 200
/** How long an app is held over one of the dock before it joins it: shorter would make a folder of every app dragged along the dock. */
export const DOCK_JOIN_MS = 180

/** How long the pointer has been over the place called `name`, in milliseconds: it starts counting when asked about another place. */
export type Waited = (name: string) => number

export function homeTarget (grid: Grid, home: readonly Placed[], held: Item, x: number, y: number, waited: Waited): DropTarget | null {
  const others = home.filter((item) => item.key !== held.key && (held.app === undefined || item.app !== held.app))
  const places = placeAll(others, grid)
  const under = cellAt(grid, x, y)
  const to = grid.has(under) ? under : nearestCell(grid, { x: x / grid.cellWidth - grid.half - 0.5, y: y / grid.cellHeight - 0.5 })
  if (to === null) return null
  const key = keyAt(places, to)
  if (key === null) {
    waited('')
    return { kind: 'cell', to, places, aside: false }
  }
  const away = Math.hypot(x - (to.x + grid.half + 0.5) * grid.cellWidth, y - (to.y * grid.cellHeight + ICON_MIDDLE))
  if (held.app !== undefined && away < JOIN_RADIUS) return { kind: 'join', shelf: 'home', key, places }
  const aside = waited(`home ${String(to.x)},${String(to.y)}`) >= STEP_ASIDE_MS ? stepAside(places, grid, to) : null
  if (aside !== null) return { kind: 'cell', to, places: aside, aside: true }
  const free = nearestFree(grid, to, places)
  return free === null ? null : { kind: 'cell', to: free, places, aside: false }
}

export interface DockShape {
  /** The middle of the dock in the window; it always stands there. */
  readonly middle: number
  /** The width of one place. */
  readonly step: number
  /** What the dock is wide beside its places: the All apps button, the line before it and the padding. */
  readonly rest: number
  /** From the dock's edge to its first place. */
  readonly lead: number
  /** How many things it shows. */
  readonly room: number
}

/** Where a gap stands open in the dock now. */
const gapOf = (now: DropTarget | null): number | null => now?.kind === 'dock' && now.open ? now.index : now?.kind === 'join' && now.shelf === 'dock' ? now.gap : null

/**
 * The place in the dock under `x`, `now` being the last answer. What is aimed at must not move away from the pointer, so the gap moves only once the pointer is
 * past the middle of the one in its way, which then moves to where the pointer came from; and with no gap yet, none opens while the pointer is on an app it may join.
 * The places are worked out from the dock's middle and its count, and not read from the page, where they are still gliding.
 */
export function dockTarget (shape: DockShape, dock: readonly Item[], held: Item, x: number, now: DropTarget | null, waited: Waited): DropTarget {
  const others = dock.filter((item) => item.key !== held.key && (held.app === undefined || item.app !== held.app))
  const shown = others.slice(0, shape.room)
  const gap = gapOf(now)
  const count = shown.length + (gap === null ? 0 : 1)
  const first = shape.middle - (count * shape.step + shape.rest) / 2 + shape.lead
  const slot = Math.floor((x - first) / shape.step)
  const away = x - (first + (slot + 0.5) * shape.step)
  const under = gap === null || slot < gap ? shown[slot] : slot === gap ? undefined : shown[slot - 1]
  const full = others.length >= shape.room
  const at = (index: number, open = true): DropTarget => full ? { kind: 'dock-full' } : { kind: 'dock', index, open }

  if (under !== undefined && held.app !== undefined && Math.abs(away) < DOCK_JOIN_REACH) {
    if (waited(`dock ${under.key}`) >= DOCK_JOIN_MS) return { kind: 'join', shelf: 'dock', key: under.key, gap }
    return gap === null ? at(away < 0 ? slot : slot + 1, false) : at(gap)
  }
  waited('')
  if (slot < 0) return at(0)
  if (slot >= count) return at(shown.length)
  if (gap === null) return at(away < 0 ? slot : slot + 1)
  if (slot === gap) return at(gap)
  const past = slot < gap ? away < 0 : away > 0
  return at(past ? slot : gap)
}
