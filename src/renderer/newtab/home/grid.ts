// The Home grid's arithmetic, with no page in it. A place counts rows from the top and columns from the middle of the window (negative to the
// left), so an app stays where the person put it, seen from the middle, whatever the window's width.

export interface Cell {
  readonly x: number
  readonly y: number
}

/** A rectangle in the grid's own pixels. */
export interface Area {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export interface Grid {
  /** Columns on each side of the middle. */
  readonly half: number
  readonly rows: number
  readonly cellWidth: number
  readonly cellHeight: number
  /** Whether the grid has this cell and nothing of the page stands on it. */
  readonly has: (cell: Cell) => boolean
}

/** Where each thing stands in this window, by its key. */
export type Places = ReadonlyMap<string, Cell>

const nameOf = (cell: Cell): string => `${String(cell.x)},${String(cell.y)}`
/** How far a cell may reach under something of the page before it counts as taken by it. */
const SLACK = 6

/** The grid of a room `width` by `height`: as many cells of at least the given size as fit, stretched to fill it. `taken` is what stands on it: the search box, a button. */
export function makeGrid (width: number, height: number, minWidth: number, minHeight: number, taken: readonly Area[]): Grid {
  const half = Math.max(1, Math.floor(width / minWidth / 2))
  const rows = Math.max(1, Math.floor(height / minHeight))
  const cellWidth = width / (half * 2)
  const cellHeight = height / rows
  const shut = new Set<string>()
  for (let y = 0; y < rows; y++) {
    for (let x = -half; x < half; x++) {
      const left = (x + half) * cellWidth
      const top = y * cellHeight
      const meets = (area: Area): boolean => left + SLACK < area.right && left + cellWidth - SLACK > area.left && top + SLACK < area.bottom && top + cellHeight - SLACK > area.top
      if (taken.some(meets)) shut.add(nameOf({ x, y }))
    }
  }
  return { half, rows, cellWidth, cellHeight, has: (cell) => cell.x >= -half && cell.x < half && cell.y >= 0 && cell.y < rows && !shut.has(nameOf(cell)) }
}

/** The cell nearest to a place that `isFree` accepts, as far as the eye sees it and not in cells; null when there is none. */
function nearest (grid: Grid, to: Cell, isFree: (cell: Cell) => boolean): Cell | null {
  let best: Cell | null = null
  let least = Infinity
  for (let y = 0; y < grid.rows; y++) {
    for (let x = -grid.half; x < grid.half; x++) {
      const cell = { x, y }
      if (!grid.has(cell) || !isFree(cell)) continue
      const away = Math.hypot((x - to.x) * grid.cellWidth, (y - to.y) * grid.cellHeight)
      if (away < least) { least = away; best = cell }
    }
  }
  return best
}

const takenBy = (places: Places): Set<string> => new Set([...places.values()].map(nameOf))

/** The free cell nearest to a place, or null when Home is full. */
export function nearestFree (grid: Grid, to: Cell, places: Places): Cell | null {
  const taken = takenBy(places)
  return nearest(grid, to, (cell) => !taken.has(nameOf(cell)))
}

/** The nearest cell of the grid, taken or not. */
export const nearestCell = (grid: Grid, to: Cell): Cell | null => nearest(grid, to, () => true)

/**
 * Where each thing stands in this window: at its own place when the window has it and nothing is there, else at the nearest free one. What is
 * stored never changes here, so a window made small and large again shows everything where it was. A thing with no room at all is left out.
 */
export function placeAll (items: ReadonlyArray<Cell & { readonly key: string }>, grid: Grid): Map<string, Cell> {
  const places = new Map<string, Cell>()
  const taken = new Set<string>()
  const waiting: Array<Cell & { readonly key: string }> = []
  for (const item of items) {
    const cell = { x: item.x, y: item.y }
    if (!grid.has(cell) || taken.has(nameOf(cell))) { waiting.push(item); continue }
    taken.add(nameOf(cell))
    places.set(item.key, cell)
  }
  for (const item of waiting) {
    const cell = nearestFree(grid, item, places)
    if (cell !== null) places.set(item.key, cell)
  }
  return places
}

/** The cell under a point of the grid, the nearest one at its edge for a point outside. */
export function cellAt (grid: Grid, x: number, y: number): Cell {
  const within = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value))
  return { x: within(Math.floor(x / grid.cellWidth) - grid.half, -grid.half, grid.half - 1), y: within(Math.floor(y / grid.cellHeight), 0, grid.rows - 1) }
}

/** The key of what stands on a cell. */
export function keyAt (places: Places, cell: Cell): string | null {
  for (const [key, at] of places) if (at.x === cell.x && at.y === cell.y) return key
  return null
}

/** The same places with the one that stands on `cell` moved to the nearest free place; null when there is none to step to. */
export function stepAside (places: Places, grid: Grid, cell: Cell): Places | null {
  const key = keyAt(places, cell)
  if (key === null) return places
  const to = nearestFree(grid, cell, places)
  return to === null ? null : new Map(places).set(key, to)
}
