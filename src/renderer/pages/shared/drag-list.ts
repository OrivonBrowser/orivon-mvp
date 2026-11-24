// Dragging the rows of a vertical list with pointer events (HTML drag and drop would hand the rows to the operating
// system). A count badge follows the pointer, a line shows the gap a row would land in and a ring shows a row or
// element it would land inside. A pointer held at the top or bottom edge of what the person can see scrolls the box that
// scrolls the list, moving or still. Escape, a lost focus or a cancelled pointer leaves everything where it was. The page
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
  /** The box the rows are in: the drop line is placed inside it. It need not scroll: the page scrolls it, or the nearest box above it that scrolls (`scrollerOf`). */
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
/** How far from the edge of what the person sees a pointer starts to scroll, the step it scrolls by and how often. */
const EDGE = 32
const SCROLL_STEP = 14
const SCROLL_MS = 16
const SCROLLS = /^(auto|scroll|overlay)$/

export interface Box { readonly left: number, readonly right: number, readonly top: number, readonly bottom: number }

/** What moves the list when a drag waits at an edge: the list itself or the nearest box above it that overflows and scrolls (a page's content column, a narrow window's frame), else the page. */
export function scrollerOf (pane: HTMLElement): HTMLElement {
  for (let box: HTMLElement | null = pane; box !== null && box !== document.body && box !== document.documentElement; box = box.parentElement) {
    if (SCROLLS.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) return box
  }
  return (document.scrollingElement ?? document.documentElement) as HTMLElement
}

/** `box` as far as a window of this size shows it: the edge a person reaches is the window's, not that of a box that runs on below it. */
export function visibleIn (box: Box, width: number, height: number): Box {
  return { left: Math.max(box.left, 0), right: Math.min(box.right, width), top: Math.max(box.top, 0), bottom: Math.min(box.bottom, height) }
}

/** Which way a pointer scrolls: -1 up, 1 down, 0 neither. Past an edge counts as in its band, so an overshoot keeps scrolling; sideways the pointer must stay over the box. */
export function edgeDirection (x: number, y: number, seen: Box): -1 | 0 | 1 {
  if (x < seen.left || x > seen.right) return 0
  const fromTop = y - seen.top
  const fromBottom = seen.bottom - y
  if (fromTop < EDGE && fromTop <= fromBottom) return -1
  return fromBottom < EDGE ? 1 : 0
}

const seenOf = (scroller: HTMLElement): Box => {
  const page = scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body
  const box = page ? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight } : scroller.getBoundingClientRect()
  return visibleIn(box, window.innerWidth, window.innerHeight)
}

export function installListDrag (host: ListDragHost): () => void {
  interface Active { ids: string[], badge: HTMLElement | null, line: HTMLElement, rows: HTMLElement[], scroller: HTMLElement, x: number, y: number }
  let start: { x: number, y: number, id: string } | null = null
  let active: Active | null = null
  let target: DropTarget | null = null
  let marked: HTMLElement | null = null
  let grabbed = false
  let scrolling: ReturnType<typeof setInterval> | undefined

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
    const seen = seenOf(state.scroller)
    if (x < pane.left || x > pane.right || y < Math.max(pane.top, seen.top) || y > Math.min(pane.bottom, seen.bottom)) return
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

  const stopScrolling = (): void => {
    clearInterval(scrolling)
    scrolling = undefined
  }

  /** One step toward the edge the pointer is at, then the drop is worked out again: the rows have moved under a pointer that has not. */
  const scrollOn = (): void => {
    const state = active
    const way = state === null ? 0 : edgeDirection(state.x, state.y, seenOf(state.scroller))
    if (state === null || way === 0) { stopScrolling(); return }
    const before = state.scroller.scrollTop
    state.scroller.scrollTop = before + way * SCROLL_STEP
    if (state.scroller.scrollTop === before) { stopScrolling(); return }
    over(state.x, state.y, state)
  }

  /** Keeps scrolling while the pointer is in a band, whether it moves or not; a move out of the band, a drop or a cancel ends it. */
  const watchEdge = (state: Active): void => {
    if (edgeDirection(state.x, state.y, seenOf(state.scroller)) === 0) stopScrolling()
    else scrolling ??= setInterval(scrollOn, SCROLL_MS)
  }

  const finish = (): void => {
    const ended = active
    start = null
    stopScrolling()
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
      active = { ids, badge, line, rows: lifted, scroller: scrollerOf(host.pane), x: event.clientX, y: event.clientY }
      host.onStart?.(ids)
    }
    if (active.badge !== null) {
      active.badge.style.left = `${String(event.clientX + 14)}px`
      active.badge.style.top = `${String(event.clientY + 14)}px`
    }
    active.x = event.clientX
    active.y = event.clientY
    over(event.clientX, event.clientY, active)
    watchEdge(active)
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
