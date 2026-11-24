// What a turn of the mouse wheel does over the shelf of packages, with no DOM: a vertical turn moves the shelf sideways and the page not at all, while a horizontal
// swipe is left to the browser, which already scrolls the shelf. Pure.

/** The distance of one line when a device reports its wheel in lines (`WheelEvent.DOM_DELTA_LINE`), as a notch of an ordinary wheel moves. */
export const LINE_PX = 40

const PIXELS = 0
const LINES = 1
const PAGES = 2

/** The parts of a wheel event the rule reads. */
export interface WheelFacts {
  readonly deltaX: number
  readonly deltaY: number
  /** `WheelEvent.deltaMode`: 0 pixels, 1 lines, 2 pages. */
  readonly deltaMode: number
  /** A turn with the control key down zooms the page, and is no scroll. */
  readonly ctrlKey: boolean
}

/** The shelf the wheel is over: whether it holds more cards than it shows, and how wide it is (a page of the wheel moves it one width). */
export interface ShelfRoom {
  readonly overflows: boolean
  readonly width: number
}

const pixelsOf = (delta: number, mode: number, room: ShelfRoom): number =>
  mode === LINES ? delta * LINE_PX : mode === PAGES ? delta * room.width : mode === PIXELS ? delta : 0

/**
 * How far to move the shelf to the right, in pixels (negative to the left), for a wheel turn over it; null to leave the turn alone. Only a vertical turn over a shelf that overflows
 * is taken: it moves the shelf and the page stays where it is, so the person sees the shelf and not a page sliding away under the pointer. A shelf that holds all its cards moves
 * nothing, so the page scrolls as usual; a turn that is mostly sideways (a swipe of a trackpad) is the browser's, which scrolls the shelf itself; a turn with the control key is a zoom.
 */
export function shelfWheelPixels (wheel: WheelFacts, room: ShelfRoom): number | null {
  if (!room.overflows || wheel.ctrlKey) return null
  const down = pixelsOf(wheel.deltaY, wheel.deltaMode, room)
  const across = pixelsOf(wheel.deltaX, wheel.deltaMode, room)
  if (down === 0 || Math.abs(across) >= Math.abs(down)) return null
  return down
}
