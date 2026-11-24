// The separator on the sidebar's right border: the pointer drags it, the arrow keys move it, a double-click puts the
// default width back. The width is the `--sidebar-width` of the layout, kept for the next visit. A drag keeps its
// pointer captured, so the moves keep arriving over the content column. In the narrow layout the sidebar is a strip
// along the top and the separator is not drawn (sidebar.css).
import { h } from '../shared/dom.js'
import { clampWidth, DEFAULT_WIDTH, maxWidthFor, MIN_WIDTH, readWidth, widthFromKey, writeWidth } from './sidebar-width.js'
import type { WidthStore } from './sidebar-width.js'

const store = (): WidthStore | null => window.localStorage

/** Puts the separator right after `sidebar` in `layout` (so the keyboard reaches it after the sidebar's links) and gives the sidebar the width last kept. */
export function mountSidebarResize (layout: HTMLElement, sidebar: HTMLElement): HTMLElement {
  /** The room the sidebar and the content column share: the layout's own width, which leaves out the gutter the page keeps for its scrollbar. */
  const room = (): number => layout.clientWidth > 0 ? layout.clientWidth : document.documentElement.clientWidth
  const handle = h('div', { className: 'sidebar-resizer', tabIndex: 0, title: 'Drag to resize; double-click to reset' })
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-orientation', 'vertical')
  handle.setAttribute('aria-label', 'Resize the sidebar')
  // What the person asked for; the width drawn is that held to what the window allows now.
  let wanted = readWidth(store) ?? DEFAULT_WIDTH
  let drag: { startX: number, startWidth: number } | null = null

  const apply = (): number => {
    const width = clampWidth(wanted, room())
    layout.style.setProperty('--sidebar-width', `${String(width)}px`)
    handle.setAttribute('aria-valuenow', String(width))
    handle.setAttribute('aria-valuemin', String(MIN_WIDTH))
    handle.setAttribute('aria-valuemax', String(maxWidthFor(room())))
    return width
  }
  const set = (width: number): void => {
    wanted = clampWidth(width, room())
    apply()
  }
  apply()

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    handle.setPointerCapture(event.pointerId)
    drag = { startX: event.clientX, startWidth: apply() }
    layout.classList.add('resizing')
  })
  handle.addEventListener('pointermove', (event) => {
    if (drag !== null) set(drag.startWidth + (event.clientX - drag.startX))
  })
  const end = (event: PointerEvent): void => {
    if (drag === null) return
    drag = null
    layout.classList.remove('resizing')
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
    writeWidth(store, wanted)
  }
  handle.addEventListener('pointerup', end)
  handle.addEventListener('pointercancel', end)
  handle.addEventListener('dblclick', () => {
    wanted = DEFAULT_WIDTH
    apply()
    writeWidth(store, null)
  })
  handle.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const next = widthFromKey(event.key, apply(), room(), event.shiftKey)
    if (next === null) return
    event.preventDefault()
    set(next)
    writeWidth(store, wanted)
  })
  window.addEventListener('resize', () => { apply() })

  sidebar.after(handle)
  return handle
}
