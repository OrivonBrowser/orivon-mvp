// A row that stands for a file on this computer, dragged out of the browser. The page only notices the gesture: main starts
// the system's own drag, since a page's drag cannot carry a file.
import type { DownloadEntry } from '../../../main/downloads/download-types.js'

/** Whether a download has a file to drag: it is finished and still where it was saved. */
export function hasFile (entry: Pick<DownloadEntry, 'state' | 'missing'>): boolean {
  return entry.state === 'completed' && entry.missing !== true
}

export interface FileDragOptions {
  /** Asks main to start the drag. */
  readonly start: () => void
  /** The row's buttons: a press on one that slips a few pixels is still that button's. */
  readonly except?: Pick<Node, 'contains'>
}

/**
 * How far the pointer goes, still pressed, before the file is dragged. The browser already calls 3 px a drag, which a hurried
 * click slips by, and a system drag that starts after the button was let go sticks to the pointer.
 */
export const DRAG_PX = 8

/** Turns a drag of `row` into a drag of its file. It is off until `row.draggable` is set, which follows the row's state. */
export function dragsFile (row: Pick<HTMLElement, 'addEventListener' | 'draggable'>, { start, except }: FileDragOptions): void {
  let press: PointerEvent | null = null
  let dragged = false
  row.addEventListener('pointerdown', (event) => { press = event; dragged = false })
  row.addEventListener('dragstart', (event) => {
    if (!row.draggable) return
    event.preventDefault()
    if (press === null || except?.contains(press.target as Node | null) === true) return
    const { clientX, clientY } = press
    const held = new AbortController()
    const { signal } = held
    const letGo = (): void => { held.abort() }
    let far = false
    document.addEventListener('pointermove', (move) => {
      if ((move.buttons & 1) === 0) { letGo(); return }
      if (far || Math.hypot(move.clientX - clientX, move.clientY - clientY) < DRAG_PX) return
      far = true
      // A move is told up to a frame late, with the button's release right behind it: one more frame lets the release be heard first.
      requestAnimationFrame(() => {
        if (signal.aborted) return
        letGo()
        dragged = true
        start()
      })
    }, { signal })
    document.addEventListener('pointerup', letGo, { signal })
    document.addEventListener('pointercancel', letGo, { signal })
  })
  // Let go before the system has taken the drag over, the button's release reaches the page as a click, which would open the
  // file. A click with no pointer behind it (`detail` 0) is a key on one of the row's buttons, never the end of a drag.
  row.addEventListener('click', (event) => {
    if (!dragged || event.detail === 0) return
    dragged = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }, true)
}
