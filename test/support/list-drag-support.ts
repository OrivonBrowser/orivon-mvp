// The pointer drag of a row of a list that `installListDrag` (src/renderer/pages/shared/drag-list.ts) serves, for the specs of every page
// that has one: press the row's grip, carry it to the gap above another row, and return when the drop line stands there and the list
// is at rest. A pointer held within the product's edge band of the box that scrolls the list keeps scrolling it, so the pointer
// rests away from the bands, and the release waits for a list that has stopped.
import type { Locator, Page } from 'playwright'
import { edgeDirection } from '../../src/renderer/pages/shared/drag-list.js'
import type { Box } from '../../src/renderer/pages/shared/drag-list.js'

/** What differs between the pages: where the grip and the row aimed at are, and which element holds the drop line. */
export interface ListDragTargets {
  /** The grip of the row carried. A locator is looked up again at each use, so a page that draws its rows again is followed, never a detached element held. */
  readonly grip: Locator
  /** The row to drop above. */
  readonly onto: Locator
  /** A selector for the element the list draws its drop line into: the nearest ancestor of `onto` it matches. */
  readonly pane: string
}

/** How a drag looks at one moment: the box the drag scrolls and how far it has gone, the part of it the window shows, the row aimed at and the drop line. */
interface DragLook {
  /** False when the row aimed at has left the page since the look began: the page drew its rows again. */
  readonly attached: boolean
  readonly scroll: number
  readonly furthest: number
  readonly seen: Box
  readonly rowTop: number
  readonly rowHeight: number
  readonly lineTop: number | null
}

/** The most aims a drag may take before it is said not to settle. */
const AIMS = 8
/** How far the drop line may stand from the upper edge of the row aimed at: a gap is a whole row away, so this only absorbs rounding. */
const LINE_SLACK = 3

/** Two looks a frame apart at the drag, with the geometry of the row aimed at and of the box the drag scrolls (the one `scrollerOf` finds). */
async function lookAtDrag (onto: Locator, pane: string): Promise<readonly [DragLook, DragLook]> {
  return await onto.evaluate((row, paneSelector) => {
    const list = row.closest(paneSelector)
    if (list === null) throw new Error(`the row has no ${paneSelector} around it`)
    let scroller = (document.scrollingElement ?? document.documentElement) as HTMLElement
    for (let box: HTMLElement | null = row as HTMLElement; box !== null && box !== document.body && box !== document.documentElement; box = box.parentElement) {
      if (/^(auto|scroll|overlay)$/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) { scroller = box; break }
    }
    const whole = scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body
    const look = (): DragLook => {
      const frame = whole ? { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
      const at = row.getBoundingClientRect()
      const line = list.querySelector('.drop-line:not([hidden])')?.getBoundingClientRect()
      return {
        attached: row.isConnected,
        scroll: scroller.scrollTop,
        furthest: scroller.scrollHeight - scroller.clientHeight,
        seen: { left: Math.max(frame.left, 0), right: Math.min(frame.right, window.innerWidth), top: Math.max(frame.top, 0), bottom: Math.min(frame.bottom, window.innerHeight) },
        rowTop: at.top,
        rowHeight: at.height,
        lineTop: line?.top ?? null
      }
    }
    const before = look()
    // A window that draws no frame within half a second is read again then: a longer wait only makes the comparison stricter.
    return new Promise<[DragLook, DragLook]>((resolve) => {
      const idle = setTimeout(() => { resolve([before, look()]) }, 500)
      requestAnimationFrame(() => { clearTimeout(idle); resolve([before, look()]) })
    })
  }, pane)
}

/** `lookAtDrag` until its second look still has the row: a page that draws its rows again between the looks is looked at again, and the row is found afresh. */
async function lookAgain (onto: Locator, pane: string): Promise<readonly [DragLook, DragLook]> {
  for (let tries = 1; tries <= AIMS; tries++) {
    const looks = await lookAtDrag(onto, pane)
    if (looks[1].attached) return looks
  }
  throw new Error(`the row aimed at kept leaving the page over ${String(AIMS)} looks`)
}

/** Where a person rests the pointer to drop above `look`'s row: in its upper half, which is the gap above it, and as far from the window's edges as that half allows, so the list is not scrolled out from under the pointer. */
function restingY (look: DragLook): number {
  const low = look.rowTop + 2
  const high = look.rowTop + look.rowHeight / 2 - 4
  const middle = (look.seen.top + look.seen.bottom) / 2
  return Math.max(low, Math.min(high, middle))
}

/** Whether the drag has come to rest with the pointer at `x`, `y`: the drop line stands at the upper edge of the row, neither the scrolled box, the row nor the line moved over a frame, and the pointer is not in a band where the list goes on scrolling. */
function atRest (looks: readonly [DragLook, DragLook], x: number, y: number): boolean {
  const [before, after] = looks
  if (after.lineTop === null || Math.abs(after.lineTop - after.rowTop) > LINE_SLACK) return false
  if (before.scroll !== after.scroll || before.furthest !== after.furthest || Math.abs(before.rowTop - after.rowTop) > 0.5 || before.lineTop === null || Math.abs(before.lineTop - after.lineTop) > 0.5) return false
  const way = edgeDirection(x, y, after.seen)
  return !(way < 0 && after.scroll > 0) && !(way > 0 && after.scroll < after.furthest)
}

/**
 * Presses on the grip and carries the row to the gap above `onto`, the way a person does: moves past the drag threshold, rests the
 * pointer in the upper half of `onto` away from the window's edges, looks where the drop line stands and whether the list has stopped
 * moving, and corrects the aim while it has not. The rows must already stand in the window together. Returns only when the line
 * stands at the upper edge of `onto` and the list is at rest; the release is the caller's. Throws what it last saw when the drag does
 * not settle.
 */
export async function dragRowBefore (page: Page, { grip, onto, pane }: ListDragTargets): Promise<void> {
  const box = await grip.boundingBox()
  if (box === null) throw new Error('the grip is not drawn')
  const x = box.x + box.width / 2
  const from = box.y + box.height / 2
  await page.mouse.move(x, from)
  await page.mouse.down()
  await page.mouse.move(x, from - 12, { steps: 3 })
  let looks = await lookAgain(onto, pane)
  let y = from - 12
  for (let aim = 1; aim <= AIMS; aim++) {
    y = restingY(looks[1])
    await page.mouse.move(x, y, { steps: aim === 1 ? 8 : 3 })
    looks = await lookAgain(onto, pane)
    if (atRest(looks, x, y)) return
  }
  throw new Error(`the drag did not come to rest above the row aimed at in ${String(AIMS)} aims; the pointer is at ${String(Math.round(y))}, last seen ${JSON.stringify(looks)}`)
}
