// How much fits: the dock, the sideways All apps screens and the All apps panel, from the window's size alone.

export interface Group<T> {
  readonly name: string
  readonly apps: readonly T[]
}

/** A tile with its name on the All apps screens, and a group's title with the line under it. */
const TILE_HEIGHT = 80
const TITLE_HEIGHT = 42
/** The fewest pixels a side of the window keeps free beside the dock, where the page's own small buttons are. */
const BESIDE_DOCK = 150
/** Under this width the small buttons are above and the dock takes the whole width. */
export const NARROW = 640
export const DOCK_STEP = 74
const DOCK_MOST = 16

/** How many things the dock shows in a window this wide, `rest` being its width beside them. */
export function dockRoom (width: number, rest: number): number {
  const free = width < NARROW ? width - 16 : width - 2 * BESIDE_DOCK
  return Math.max(1, Math.min(DOCK_MOST, Math.floor((free - rest) / DOCK_STEP)))
}

export interface ScreenPlan<T> {
  /** The groups of each screen, in order. */
  readonly screens: ReadonlyArray<ReadonlyArray<Group<T>>>
  /** Groups side by side, and tiles side by side in each. */
  readonly columns: number
  readonly across: number
}

/**
 * The All apps screens: every group the same width, so the columns line up, and the fewest screens that hold them all. Among those, the plan whose
 * first screen has room for the most groups. `tile` and `gap` are a tile's width and the space between two groups.
 */
export function planScreens<T> (groups: ReadonlyArray<Group<T>>, room: { readonly width: number, readonly height: number }, tile: number, gap: number): ScreenPlan<T> {
  const shown = groups.filter((group) => group.apps.length > 0)
  const most = Math.max(1, ...shown.map((group) => group.apps.length))
  let best: { across: number, columns: number, perScreen: number, count: number } | undefined
  for (let across = 1; across <= 6; across++) {
    const tier = TITLE_HEIGHT + Math.ceil(most / across) * TILE_HEIGHT
    const tiers = Math.min(3, Math.floor((room.height + gap) / (tier + gap)))
    const columns = Math.min(6, Math.floor((room.width + gap) / (across * tile + gap)))
    if (tiers < 1 || columns < 1) continue
    const perScreen = tiers * columns
    const count = Math.ceil(shown.length / perScreen)
    // Three across is the narrowest group that still reads as a group: fewer only when nothing wider fits.
    const better = best === undefined || (best.across < 3 && across <= 3) || count < best.count || (count === best.count && perScreen > best.perScreen)
    if (better) best = { across, columns, perScreen, count }
  }
  // A window too small for any whole group: one group a screen, which the screen then lets scroll.
  const plan = best ?? { across: Math.max(1, Math.min(6, Math.floor(room.width / tile))), columns: 1, perScreen: 1, count: shown.length }
  const screens: Array<ReadonlyArray<Group<T>>> = []
  for (let at = 0; at < shown.length; at += plan.perScreen) screens.push(shown.slice(at, at + plan.perScreen))
  return { screens, columns: plan.columns, across: plan.across }
}

export interface PanelPlan {
  /** Groups above each other. */
  readonly tiers: number
  /** Apps above each other in a group; a longer group goes on in a second column. */
  readonly rows: number
}

export const PANEL_ROW = 38
const PANEL_TITLE = 26
const PANEL_TIER_GAP = 12

/** The All apps list in a panel with `height` pixels for it: as short as its longest group allows. */
export function planPanel (longest: number, height: number): PanelPlan {
  const tiers = height < 420 ? 1 : 2
  const fits = Math.floor(((height - (tiers - 1) * PANEL_TIER_GAP) / tiers - PANEL_TITLE) / PANEL_ROW)
  return { tiers, rows: Math.max(2, Math.min(longest, fits)) }
}
