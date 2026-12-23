// The size and place a page asked for with window.open's features, resizeTo and moveTo, kept on screen. No Electron import.

export interface Rect { x: number, y: number, width: number, height: number }
export type Area = Rect

/** The smallest a page window can be made: the address stays readable. */
export const MIN_PAGE_WINDOW_WIDTH = 360
export const MIN_PAGE_WINDOW_HEIGHT = 240
const DEFAULT_PAGE_WIDTH = 800
const DEFAULT_PAGE_HEIGHT = 600

export interface RequestedBounds { x?: number, y?: number, width?: number, height?: number }

/** The page's own size and screen position as the features name them; `width` and `height` are the page's, without the bar. */
export function parseFeatures (features: string): RequestedBounds {
  const values = new Map<string, number>()
  for (const feature of features.split(',')) {
    const [name, value] = feature.split('=')
    const number = Number.parseInt(value ?? '', 10)
    if (name !== undefined && Number.isFinite(number)) values.set(name.trim().toLowerCase(), number)
  }
  const first = (...names: string[]): number | undefined => names.map((name) => values.get(name)).find((value) => value !== undefined)
  const out: RequestedBounds = {}
  const x = first('left', 'screenx')
  const y = first('top', 'screeny')
  const width = first('width', 'innerwidth')
  const height = first('height', 'innerheight')
  if (x !== undefined) out.x = x
  if (y !== undefined) out.y = y
  if (width !== undefined) out.width = width
  if (height !== undefined) out.height = height
  return out
}

const within = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high))

/** `wanted` as a window's bounds wholly inside `area`, never smaller than the smallest page window: `minWidth` is what
 * the site it shows needs (./min-width.ts). */
export function clampToArea (wanted: Rect, area: Area, minWidth = MIN_PAGE_WINDOW_WIDTH): Rect {
  const width = Math.round(within(wanted.width, minWidth, area.width))
  const height = Math.round(within(wanted.height, MIN_PAGE_WINDOW_HEIGHT, area.height))
  return {
    width,
    height,
    x: Math.round(within(wanted.x, area.x, area.x + area.width - width)),
    y: Math.round(within(wanted.y, area.y, area.y + area.height - height))
  }
}

/** Where a new page window opens: what was asked, else centred on `area`; `bar` is added above the page's own height. */
export function pageWindowBounds (features: string, area: Area, bar: number): Rect {
  const asked = parseFeatures(features)
  const width = asked.width ?? DEFAULT_PAGE_WIDTH
  const height = (asked.height ?? DEFAULT_PAGE_HEIGHT) + bar
  return clampToArea({ width, height, x: asked.x ?? area.x + (area.width - width) / 2, y: asked.y ?? area.y + (area.height - height) / 2 }, area)
}
