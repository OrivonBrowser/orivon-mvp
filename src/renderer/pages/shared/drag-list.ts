// Dragging the rows of a vertical list with pointer events (HTML drag and drop would hand the rows to the operating
// system). A count badge follows the pointer, a line shows the gap a row would land in and a ring shows a row or
// element it would land inside. Escape, a lost focus or a cancelled pointer leaves everything where it was. The page
// owns what a row is, what moves and what a drop does; this owns the gesture.
import { h } from './dom.js'
import { dropAt } from './drop-target.js'
import type { RowBox } from './drop-target.js'

export type DropTarget =
  /** Inside `id`; `mark` is the element that gets the ring (the row itself when left out). */
  | { readonly kind: 'into', readonly id: string, readonly mark?: HTMLElement }
  /** Between rows: a position in the list as it stands. */
  | { readonly kind: 'between', readonly index: number }

export interface ListDragHost {
  /** The scrolling box the rows are in: the drop line is placed inside it. */
  readonly pane: HTMLElement
  rows: () => HTMLElement[]
  idOf: (row: HTMLElement) => string
  /** A selector for the grip: only a press on a match inside a row starts a drag. Without it a press on a row does, except on a button, input or link. */
  readonly handle?: string
  /** False while a search, an edit or a dialog has the page: nothing drags then. */
  enabled: () => boolean
  /** The rows that move when `id` is dragged: the chosen ones if it is among them, else it alone. */
  grab: (id: string) => string[]
  /** Rows that take a drop inside them, by the middle of the row. */
  folder?: (row: HTMLElement) => boolean
  /** False for a row the drag may not be dropped inside: the drop there is then refused, not turned into a gap. */
  canEnter?: (id: string) => boolean
  /** Targets outside the rows (a tree beside the list). `undefined`: not mine, use the rows; `null`: over mine, nowhere to drop. */
  over?: (x: number, y: number, ids: readonly string[]) => DropTarget | null | undefined
  drop: (ids: readonly string[], target: DropTarget) => void
  /** False leaves out the count badge. */
  readonly badge?: boolean
  onStart?: (ids: readonly string[]) => void
  /** Runs once whenever a drag that started ends, dropped or not, before `drop`. */
  onEnd?: () => void
  /** Runs when a press on the handle begins, before it has moved far enough to be a drag: a page holds its redraws from here, so a draw cannot take the row from under the press. */
  onGrab?: () => void
  /** Runs once when a press that `onGrab` was told of ends: released, cancelled, lost with the window or the list, or a drag that ended (after `onEnd`, before `drop`). */
  onLetGo?: () => void
}

const THRESHOLD = 5
const EDGE = 32
const SCROLL_STEP = 14

export function installListDrag (host: ListDragHost): () => void {
  interface Active { ids: string[], badge: HTMLElement | null, line: HTMLElement, rows: HTMLElement[] }
  let start: { x: number, y: number, id: string } | null = null
  let active: Active | null = null
  let target: DropTarget | null = null
  let marked: HTMLElement | null = null
  let grabbed = false

  const letGo = (): void => {
    if (!grabbed) return
    grabbed = false
    host.onLetGo?.()
  }

  const clearMarks = (): void => {
    marked?.classList.remove('drop-into')
    marked = null
    active?.line.setAttribute('hidden', '')
  }

  const aim = (landing: DropTarget | null): void => {
    target = landing
    if (landing?.kind === 'into') {
      marked = landing.mark ?? host.rows().find((row) => host.idOf(row) === landing.id) ?? null
      marked?.classList.add('drop-into')
    }
  }

  const over = (x: number, y: number, state: Active): void => {
    clearMarks()
    target = null
    const outside = host.over?.(x, y, state.ids)
    if (outside !== undefined) { aim(outside); return }
    const pane = host.pane.getBoundingClientRect()
    if (x < pane.left || x > pane.right || y < pane.top || y > pane.bottom) return
    if (y < pane.top + EDGE) host.pane.scrollTop -= SCROLL_STEP
    else if (y > pane.bottom - EDGE) host.pane.scrollTop += SCROLL_STEP
    const boxes: RowBox[] = host.rows().map((row) => {
      const box = row.getBoundingClientRect()
      return { id: host.idOf(row), top: box.top, bottom: box.bottom, folder: host.folder?.(row) ?? false }
    })
    const drop = dropAt(y, boxes, new Set(state.ids))
    if (drop === null) return
    if (drop.kind === 'into') {
      if (host.canEnter?.(drop.id) === false) return
      aim({ kind: 'into', id: drop.id })
      return
    }
    state.line.removeAttribute('hidden')
    state.line.style.top = `${String(drop.line - pane.top + host.pane.scrollTop - 1)}px`
    aim({ kind: 'between', index: drop.index })
  }

  const finish = (): void => {
    const ended = active
    start = null
    if (ended === null) { letGo(); return }
    clearMarks()
    ended.badge?.remove()
    ended.line.remove()
    document.body.classList.remove('dragging')
    for (const row of ended.rows) row.classList.remove('drag-lifted')
    active = null
    target = null
    host.onEnd?.()
    letGo()
  }

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !host.enabled()) return
    const hit = event.target as HTMLElement
    if (host.handle !== undefined) {
      if (hit.closest(host.handle) === null) return
    } else if (hit.closest('button, input, a') !== null) return
    const row = host.rows().find((each) => each.contains(hit))
    if (row === undefined) return
    start = { x: event.clientX, y: event.clientY, id: host.idOf(row) }
    if (!grabbed) {
      grabbed = true
      host.onGrab?.()
    }
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (start === null) return
    if ((event.buttons & 1) === 0) { finish(); return }
    if (active === null) {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < THRESHOLD || !host.enabled()) return
      const ids = host.grab(start.id)
      const badge = host.badge === false ? null : h('div', { className: 'drag-badge', textContent: String(ids.length) })
      const line = h('div', { className: 'drop-line', hidden: true })
      line.style.position = 'absolute'
      line.style.left = '8px'
      line.style.right = '8px'
      host.pane.append(line)
      if (badge !== null) document.body.append(badge)
      document.body.classList.add('dragging')
      const lifted = host.rows().filter((row) => ids.includes(host.idOf(row)))
      for (const row of lifted) row.classList.add('drag-lifted')
      active = { ids, badge, line, rows: lifted }
      host.onStart?.(ids)
    }
    if (active.badge !== null) {
      active.badge.style.left = `${String(event.clientX + 14)}px`
      active.badge.style.top = `${String(event.clientY + 14)}px`
    }
    over(event.clientX, event.clientY, active)
  }

  const onPointerUp = (): void => {
    const dragged = active
    const landing = target
    finish()
    if (dragged === null) return
    // The release that ends a drag must not also click the row it ends on.
    const swallow = (event: Event): void => { event.stopPropagation() }
    window.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => { window.removeEventListener('click', swallow, true) }, 0)
    if (landing !== null) host.drop(dragged.ids, landing)
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || active === null) return
    event.preventDefault()
    event.stopPropagation()
    finish()
  }

  host.pane.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', finish)
  window.addEventListener('blur', finish)
  document.addEventListener('keydown', onKeyDown, true)
  return () => {
    finish()
    host.pane.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', finish)
    window.removeEventListener('blur', finish)
    document.removeEventListener('keydown', onKeyDown, true)
  }
}
