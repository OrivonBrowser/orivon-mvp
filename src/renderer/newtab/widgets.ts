import { path, svg } from '../icons.js'
import { bodyHeight, boxOf, cellStep, inSight, movesOf, NO_WIDGETS, readPlacement, readWidgets, rowsOfWidgets, spansBothColumns } from './widgets-model.js'
import type { Box, WidgetInfo, WidgetList } from './widgets-model.js'

// The Widgets screen: a cell for each widget the person added, each with a header (the widget, its site, a menu) and an empty place
// below it. The screen is there only while the person has one. A widget is a view of the browser's own laid over this page, so the page only keeps the place free and tells main where
// it is, again whenever the screens move or the layout does. Nothing of the widget is ever drawn by this page.

/** What the row asks of the bridge `src/preload/newtab.ts` exposes. */
export interface WidgetsShell {
  getWidgets: () => Promise<unknown>
  onWidgetsChanged: (listener: () => void) => void
  placeWidget: (id: string, x: number, y: number, width: number, height: number) => Promise<unknown>
  moveWidget: (placement: string, x: number, y: number, width: number, height: number) => Promise<unknown>
  unplaceWidget: (placement: string) => void
  shiftWidget: (id: string, by: number) => Promise<unknown>
  removeWidget: (id: string) => Promise<unknown>
}

export interface WidgetsParts {
  readonly section: HTMLElement
  readonly grid: HTMLElement
  /** Hands over what to call whenever the screens moved or something opened over them: a widget's view lies over the page, so it must leave with its place. */
  readonly onMoved: (again: () => void) => void
  /** Hears the screen appear and go. */
  readonly shown: () => void
}

const COULD_NOT_SHOW = 'This widget could not be shown.'

/** One widget's cell and what is known of its view. */
interface Slot {
  info: WidgetInfo
  readonly cell: HTMLElement
  readonly body: HTMLElement
  readonly title: HTMLElement
  readonly origin: HTMLElement
  readonly menuButton: HTMLButtonElement
  readonly menu: HTMLElement
  readonly up: HTMLButtonElement
  readonly down: HTMLButtonElement
  readonly remove: HTMLButtonElement
  /** The placement main answered, once it has. */
  handle: string | null
  /** Whether main was asked to place it: asked once, when the place first has room. */
  asked: boolean
  /** The place main was last told. */
  last: Box | null
  /** The place main refused, so that it is asked again only when the place has another size. */
  failed: Box | null
  /** Taken out of the row: a placement that comes back after this is ended at once. */
  gone: boolean
}

function ellipsisIcon (): SVGSVGElement {
  const icon = svg('0 0 24 24')
  icon.append(path('M5 12h.01', '3'), path('M12 12h.01', '3'), path('M19 12h.01', '3'))
  return icon
}

function textButton (label: string, act: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'widget-menu-item'
  button.setAttribute('role', 'menuitem')
  button.dataset['act'] = act
  button.textContent = label
  return button
}

function makeSlot (info: WidgetInfo): Slot {
  const cell = document.createElement('article')
  cell.className = 'widget'
  cell.dataset['id'] = info.id

  const head = document.createElement('header')
  head.className = 'widget-head'
  const title = document.createElement('h3')
  title.className = 'widget-title'
  const origin = document.createElement('span')
  origin.className = 'widget-origin'

  const menuButton = document.createElement('button')
  menuButton.type = 'button'
  menuButton.className = 'widget-menu-button'
  menuButton.setAttribute('aria-haspopup', 'menu')
  menuButton.setAttribute('aria-expanded', 'false')
  menuButton.append(ellipsisIcon())

  // Opens along the header and not down over the place below it: the widget's view lies over the page there, and a menu would
  // be hidden behind it.
  const menu = document.createElement('div')
  menu.className = 'widget-menu'
  menu.setAttribute('role', 'menu')
  menu.hidden = true
  const up = textButton('Move up', 'up')
  const down = textButton('Move down', 'down')
  const remove = textButton('Remove', 'remove')
  menu.append(up, down, remove)

  head.append(title, origin, menuButton, menu)
  const body = document.createElement('div')
  body.className = 'widget-body'
  cell.append(head, body)
  return { info, cell, body, title, origin, menuButton, menu, up, down, remove, handle: null, asked: false, last: null, failed: null, gone: false }
}

/** Fits a cell to what main last said of its widget and of the list. */
function refit (slot: Slot, info: WidgetInfo, list: WidgetList, index: number): void {
  const { editable } = list
  slot.info = info
  slot.title.textContent = info.name
  slot.origin.textContent = info.origin
  slot.origin.title = info.origin
  slot.menuButton.setAttribute('aria-label', `${info.name} menu`)
  slot.menuButton.title = `${info.name} menu`
  slot.menuButton.hidden = !editable
  if (!editable) closeMenu(slot, false)
  const moves = movesOf(list, index)
  slot.up.disabled = !moves.up
  slot.down.disabled = !moves.down
  // A move that main will not take says why, where the person would press it.
  for (const button of [slot.up, slot.down]) button.title = moves.why ?? ''
  slot.cell.classList.toggle('wide', spansBothColumns(info))
  slot.body.style.height = `${String(bodyHeight(info))}px`
}

function closeMenu (slot: Slot, refocus: boolean): void {
  if (slot.menu.hidden) return
  slot.menu.hidden = true
  slot.menuButton.setAttribute('aria-expanded', 'false')
  if (refocus) slot.menuButton.focus()
}

function items (slot: Slot): HTMLButtonElement[] {
  return [slot.up, slot.down, slot.remove].filter((button) => !button.disabled)
}

/**
 * Draws the row and keeps each widget's view where its place is. Resolves once the row has been drawn from main's list; the views
 * are placed as their places are measured, which does not hold the page's own settling.
 */
export async function startWidgets (shell: WidgetsShell, parts: WidgetsParts, afterRemove: () => void): Promise<void> {
  const slots = new Map<string, Slot>()
  let scheduled = false
  let turn = 0

  /** Folds the cells into the rows this window has room for. */
  function fold (): void {
    const style = getComputedStyle(parts.grid)
    const room = (size: number, ...padding: string[]): number => size - padding.reduce((sum, each) => sum + Number.parseFloat(each), 0)
    const rows = rowsOfWidgets([...slots.values()].map((slot) => slot.info), room(parts.section.clientWidth, style.paddingLeft, style.paddingRight), room(parts.section.clientHeight, style.paddingTop, style.paddingBottom))
    parts.grid.style.setProperty('--widget-rows', String(rows))
  }

  function schedule (): void {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(layout)
  }

  /** Places what is not placed yet and reports every place that moved, from where the page measures them now. */
  function layout (): void {
    scheduled = false
    for (const slot of slots.values()) {
      const box = boxOf(slot.body.getBoundingClientRect())
      const step = cellStep({ asked: slot.asked, placed: slot.handle !== null, last: slot.last, failed: slot.failed }, box)
      if (step === 'ask' && inSight(box, innerWidth)) {
        slot.asked = true
        void put(slot, box)
      } else if (step === 'follow' && slot.handle !== null) {
        slot.last = box
        void follow(slot, slot.handle, box)
      }
    }
  }

  async function put (slot: Slot, box: Box): Promise<void> {
    slot.last = box
    let handle: string | null = null
    try {
      handle = readPlacement(await shell.placeWidget(slot.info.id, box.x, box.y, box.width, box.height))
    } catch {}
    if (slot.gone) {
      if (handle !== null) shell.unplaceWidget(handle)
      return
    }
    if (handle === null) {
      fail(slot, box)
      return
    }
    slot.handle = handle
    slot.failed = null
    delete slot.body.dataset['state']
    slot.body.textContent = ''
    schedule()
  }

  /** Shows that the widget is not in its place, and leaves it to be asked again when the place changes size. */
  function fail (slot: Slot, box: Box): void {
    slot.handle = null
    slot.asked = false
    slot.failed = box
    slot.body.dataset['state'] = 'failed'
    slot.body.textContent = COULD_NOT_SHOW
  }

  /** Tells main the place moved; a placement that will not take it is ended, so that the next layout asks for it again. */
  async function follow (slot: Slot, handle: string, box: Box): Promise<void> {
    let kept: unknown = true
    try {
      kept = await shell.moveWidget(handle, box.x, box.y, box.width, box.height)
    } catch {}
    if (kept !== false || slot.gone || slot.handle !== handle) return
    shell.unplaceWidget(handle)
    fail(slot, box)
    schedule()
  }

  function retire (slot: Slot): void {
    slot.gone = true
    if (slot.handle !== null) shell.unplaceWidget(slot.handle)
    slot.cell.remove()
  }

  function draw (list: WidgetList, focus?: { id: string } | { index: number }): void {
    const ids = new Set(list.widgets.map((widget) => widget.id))
    for (const [id, slot] of slots) {
      if (ids.has(id)) continue
      retire(slot)
      slots.delete(id)
    }
    const cells = list.widgets.map((info, index) => {
      const slot = slots.get(info.id) ?? connect(makeSlot(info))
      refit(slot, info, list, index)
      return slot.cell
    })
    // Moved only when the order changed: taking a cell out of the page costs it the keyboard.
    if (cells.length !== parts.grid.children.length || cells.some((cell, index) => parts.grid.children[index] !== cell)) parts.grid.replaceChildren(...cells)
    const none = list.widgets.length === 0
    if (parts.section.hidden !== none) {
      parts.section.hidden = none
      parts.shown()
    }
    fold()
    schedule()
    if (focus === undefined) return
    const next = 'id' in focus ? slots.get(focus.id) : slots.get(list.widgets[Math.min(focus.index, list.widgets.length - 1)]?.id ?? '')
    if (next === undefined) afterRemove()
    else next.menuButton.focus()
  }

  /** Wires a new cell's controls; the cell is in the row once `draw` has put it there. */
  function connect (slot: Slot): Slot {
    slots.set(slot.info.id, slot)
    const id = slot.info.id
    slot.menuButton.addEventListener('click', () => {
      if (!slot.menu.hidden) { closeMenu(slot, true); return }
      for (const other of slots.values()) closeMenu(other, false)
      slot.menu.hidden = false
      slot.menuButton.setAttribute('aria-expanded', 'true')
      items(slot)[0]?.focus()
    })
    slot.menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMenu(slot, true)
        return
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      event.preventDefault()
      const own = items(slot)
      const at = own.findIndex((button) => button === document.activeElement)
      const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
      own[(at + step + own.length) % own.length]?.focus()
    })
    slot.up.addEventListener('click', () => { closeMenu(slot, false); void change(shell.shiftWidget(id, -1), { id }) })
    slot.down.addEventListener('click', () => { closeMenu(slot, false); void change(shell.shiftWidget(id, 1), { id }) })
    slot.remove.addEventListener('click', () => {
      closeMenu(slot, false)
      void change(shell.removeWidget(id), { index: [...parts.grid.children].indexOf(slot.cell) })
    })
    return slot
  }

  /** Draws the list main answered to a move or a removal, which is newer than any list still on its way. */
  async function change (answer: Promise<unknown>, focus: { id: string } | { index: number }): Promise<void> {
    let list: WidgetList | undefined
    try {
      list = readWidgets(await answer)
    } catch {}
    if (list === undefined) return
    turn++
    draw(list, focus)
  }

  async function refresh (): Promise<void> {
    const mine = ++turn
    let list = NO_WIDGETS
    try {
      list = readWidgets(await shell.getWidgets())
    } catch {}
    if (mine === turn) draw(list)
  }

  // A press anywhere else closes a menu that is open.
  document.addEventListener('click', (event) => {
    for (const slot of slots.values()) if (!slot.cell.contains(event.target as Node | null)) closeMenu(slot, false)
  })
  parts.onMoved(schedule)
  parts.section.addEventListener('scroll', schedule, { passive: true })
  addEventListener('resize', () => { fold(); schedule() })
  document.addEventListener('visibilitychange', schedule)
  const resized = new ResizeObserver(schedule)
  for (const watched of [parts.grid, parts.section.parentElement, document.body]) if (watched !== null) resized.observe(watched)
  shell.onWidgetsChanged(() => { void refresh() })
  await refresh()
}
