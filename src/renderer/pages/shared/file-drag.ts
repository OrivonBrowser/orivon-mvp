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

/** Turns a drag of `row` into a drag of its file. It is off until `row.draggable` is set, which follows the row's state. */
export function dragsFile (row: Pick<HTMLElement, 'addEventListener' | 'draggable'>, { start, except }: FileDragOptions): void {
  let pressed: Node | null = null
  let dragged = false
  row.addEventListener('pointerdown', (event) => { pressed = event.target as Node | null; dragged = false })
  row.addEventListener('dragstart', (event) => {
    if (!row.draggable) return
    event.preventDefault()
    if (except?.contains(pressed) === true) return
    dragged = true
    start()
  })
  // Let go before the system has taken the drag over, the button's release reaches the page as a click, which would open the file.
  row.addEventListener('click', (event) => {
    if (!dragged) return
    dragged = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }, true)
}

/** Refuses a file let go over the page: a person who changes their mind drops it back where it came from, and the browser would open it. */
export function refuseFileDrops (page: Pick<Document, 'addEventListener'>): void {
  page.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files') !== true) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'none'
  })
}
