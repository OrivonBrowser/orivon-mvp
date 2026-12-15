// The ladder of "LOADERS": the load order's rows as numbered steps down a rail, each with the mode it has, moved by the arrows at its right, by
// the drag of its number or by Alt+Up / Alt+Down. A record type no source gathers yet keeps a step of its own among them, with no mode.
// One view is kept across redraws (the page draws itself again on every change): a drag, the keyboard on a number and a mode
// waiting for its second press have to survive that.
import { armEnded } from './armed.js'
import { h } from './dom.js'
import { installListDrag } from './drag-list.js'
import { leadOf, leavesRecommendedOrder, loaderCount, noteOf, recommendedRowsOf } from './load-order-model.js'
import type { LoadOrderRow } from './load-order-model.js'
import { MODE_LABELS, buildGap, buildLoader, paintGap, paintLoader } from './load-order-rows.js'
import type { Gap, Loader, StepActions, StepPlace } from './load-order-rows.js'
import { moveRow, nudgeRow } from '../../../protocols/resolution/load-order.js'
import type { LoadMode, LoadRow } from '../../../protocols/resolution/load-order.js'
import { RECORD_TYPES } from '../../../standards/record-types/index.js'

/** What the table reads and writes; the page that draws it gives these. A refusal is returned as the words for it, `null` when main took the change. */
export interface LoadOrderState {
  /** The rows in the person's order, or none while the page has not read them. */
  rows: () => readonly LoadOrderRow[]
  /** A setting the page follows from main. No note reads one now. */
  value: (key: string) => unknown
  setMode: (id: string, mode: LoadMode) => Promise<string | null>
  /** Places row `id` at `toIndex` of the rows as drawn, counted as the list stands once the row is out of it. */
  move: (id: string, toIndex: number) => Promise<string | null>
  /** The ids of the rows the browser recommends an order for, in that order (the built-in rows and those of the packages the build carries); none while main does not say. */
  recommended: () => readonly string[]
  /** Puts the rows in this order, each in its mode. */
  arrange: (rows: readonly LoadRow[]) => Promise<string | null>
  /** Looks for a source of a record type nobody gathers. Absent, such a row has no button. */
  findSource?: (recordType: string) => void
}

/** The rows of the list: a source, or a record type with none yet. The drop line, a child of the list too, is neither. */
const PLACE = '.lo-row, .lo-empty'
const PLACES = ':scope > .lo-row, :scope > .lo-empty'
const ARM_MS = 4000
const HTTP_WARNING = 'HTTP sites load under their name in a secure tab, yet anyone on the network can change them. Such a page is marked Unprotected.'
const FOOT_WORDS = 'A loader that is off is skipped. Use the arrows to change which one is asked first.'
const orWords = (items: readonly string[]): string => `${items.slice(0, -1).join(', ')} or ${items.at(-1) ?? ''}`
/** The text keys a name's records are read from, as the record types' data gives them. */
const RECORD_KEYS_WORDS = orWords(RECORD_TYPES.flatMap((definition) => definition.textKey ?? []))
/** What the foot of the table says of a name's records, which keys among them. */
export const HOW_WORDS = `A name can carry several records: its owner's default (contenthash) and ${RECORD_KEYS_WORDS}. Each row is one kind of record through one source. Ask first: Orivon uses that row only after you say yes on the page, for that one load. A change applies to the next page you open.`

/** Holds the page's redraws until the returned release is called: a drag moves a node a redraw would replace. */
export type HoldRedraws = () => () => void

interface LoadOrderView {
  readonly root: HTMLElement
  update: (state: LoadOrderState, hold?: HoldRedraws) => void
}

/** Where the keyboard goes when `focused` is drawn again: itself, unless it is an arrow that is now switched off, then the arrow beside it, or the number of its step. The page that holds the ladder asks as well, after it puts the ladder back. */
export function keyboardHeir (focused: HTMLElement): HTMLElement {
  if (!(focused instanceof HTMLButtonElement) || !focused.disabled) return focused
  return focused.closest('.lo-moves')?.querySelector<HTMLElement>('button:not(:disabled)') ?? focused.closest(PLACE)?.querySelector<HTMLElement>('.drag-grip') ?? focused
}

const toRows = (rows: readonly LoadOrderRow[]): readonly LoadRow[] => rows.map(({ id, mode }) => ({ id, mode }))

function createView (): LoadOrderView {
  let state: LoadOrderState | null = null
  let holdRedraws: HoldRedraws | undefined
  let releaseDrag: (() => void) | null = null
  let armed: { readonly id: string, readonly mode: LoadMode } | null = null
  let armTimer: ReturnType<typeof setTimeout> | undefined
  const loaders = new Map<string, Loader>()
  const gaps = new Map<string, Gap>()
  const nameOf = (id: string): string => loaders.get(id)?.name ?? gaps.get(id)?.name ?? id

  const count = h('span', { className: 'lo-count' })
  const list = h('ol', { className: 'lo-list', role: 'list' })
  const warning = h('p', { className: 'lo-warning', textContent: HTTP_WARNING })
  const restore = h('button', { className: 'link-btn lo-restore', type: 'button', textContent: 'Restore the recommended order' })
  const live = h('p', { className: 'visually-hidden', role: 'status' })
  live.setAttribute('aria-live', 'polite')
  const root = h('div', { className: 'load-order' },
    h('h3', { className: 'lo-head' }, h('span', { className: 'lo-title cond', textContent: 'Loaders' }), count),
    list, warning,
    h('div', { className: 'lo-foot' }, h('p', { textContent: FOOT_WORDS }), h('p', { textContent: HOW_WORDS }), restore),
    live)
  root.dataset['keepFocus'] = 'true'

  const shown = (): readonly LoadOrderRow[] => state?.rows() ?? []
  const rowsNow = (): readonly LoadRow[] => toRows(shown())
  const announce = (text: string): void => { live.textContent = text }

  function placed (rows: readonly LoadRow[], id: string): string {
    return `${nameOf(id)} moved to ${String(rows.findIndex((row) => row.id === id) + 1)} of ${String(rows.length)}`
  }

  /** Moves row `id` to where `next` has it, and says so once the page has drawn it. */
  function move (rows: readonly LoadRow[], next: readonly LoadRow[], id: string): void {
    if (armed !== null) disarm()
    if (next === rows || state === null) return
    void state.move(id, next.findIndex((row) => row.id === id)).then((refusal) => { if (refusal === null) announce(placed(next, id)) })
  }

  /** One place up or down, from an arrow or the keyboard; at an end it says there is nowhere further. */
  function nudge (id: string, direction: -1 | 1): void {
    const rows = rowsNow()
    const next = nudgeRow(rows, id, direction)
    if (next === rows) announce(`${nameOf(id)} is already ${direction === -1 ? 'first' : 'last'}`)
    else move(rows, next, id)
  }

  /** Ends a waiting second press, and lets a redraw the wait held back run. */
  function disarm (): void {
    clearTimeout(armTimer)
    const was = armed
    armed = null
    paint(shown())
    if (was !== null) armEnded()
  }

  function arm (id: string, mode: LoadMode): void {
    clearTimeout(armTimer)
    armed = { id, mode }
    armTimer = setTimeout(disarm, ARM_MS)
    paint(shown())
    announce('Press again to load HTTP sites. Anyone on the network can change them.')
  }

  /** A row that turns a protection off asks for a second press, so one stray press never does it. */
  function press (id: string, mode: LoadMode): void {
    const current = rowsNow().find((row) => row.id === id)
    if (current === undefined || current.mode === mode) { if (armed !== null) disarm(); return }
    if (id === 'http' && current.mode === 'off' && mode !== 'off') {
      if (armed?.id !== id || armed.mode !== mode) { arm(id, mode); return }
    }
    if (armed !== null) disarm()
    void state?.setMode(id, mode).then((refusal) => { if (refusal === null) announce(`${nameOf(id)} set to ${MODE_LABELS[mode]}`) })
  }

  const actions: StepActions = {
    mode: press,
    nudge,
    find: (recordType) => { state?.findSource?.(recordType) }
  }

  function paint (rows: readonly LoadOrderRow[]): void {
    const focused = root.contains(document.activeElement) ? document.activeElement as HTMLElement : null
    const drawn = list.querySelectorAll(PLACES)
    const wanted = rows.map((row) => {
      if (row.gap === undefined) {
        const held = loaders.get(row.id) ?? buildLoader(row, actions)
        loaders.set(row.id, held)
        return held.item
      }
      const held = gaps.get(row.id) ?? buildGap(row, row.gap, actions)
      gaps.set(row.id, held)
      return held.item
    })
    if (rows.length !== drawn.length || wanted.some((item, index) => drawn[index] !== item)) {
      list.replaceChildren(...wanted)
    }
    const lead = leadOf(rows)
    rows.forEach((row, at) => {
      const place: Omit<StepPlace, 'note' | 'armed' | 'lead'> = { at, of: rows.length }
      const gap = row.gap === undefined ? undefined : gaps.get(row.id)
      if (gap !== undefined) { paintGap(gap, { ...place, lead: false, note: '', armed: false }, state?.findSource !== undefined); return }
      const loader = loaders.get(row.id)
      if (loader !== undefined) paintLoader(loader, row, { ...place, lead: row.id === lead, note: noteOf(row), armed: armed?.id === row.id && armed.mode === 'on' })
    })
    const text = loaderCount(rows)
    if (count.textContent !== text) count.textContent = text
    // A moved node loses the keyboard; the number or the button that had it takes it back, and an arrow that has no place left to go hands it to the one beside it.
    const heir = focused === null ? null : keyboardHeir(focused)
    if (heir !== null && document.activeElement !== heir) heir.focus({ preventScroll: true })
    warning.hidden = !rows.some((row) => row.id === 'http' && row.mode !== 'off')
    restore.hidden = !leavesRecommendedOrder(rows, state?.recommended() ?? [])
  }

  restore.addEventListener('click', () => {
    if (state === null) return
    disarm()
    // Only the rows the browser recommends an order for come back to it, each keeping the mode the person gave it, and a row the person added keeps its place.
    const rows = rowsNow()
    const sequence = recommendedRowsOf(rows, state.recommended()).flatMap((id) => rows.find((row) => row.id === id) ?? [])
    void state.arrange(sequence).then((refusal) => {
      if (refusal !== null) return
      announce('The recommended order is back')
      // The link that had the keyboard is gone with the change; the first number takes it.
      const first = rowsNow()[0]?.id ?? ''
      const place = loaders.get(first) ?? gaps.get(first)
      place?.grip.focus({ preventScroll: true })
    })
  })

  list.addEventListener('keydown', (event) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const id = (event.target as HTMLElement).closest<HTMLElement>(PLACE)?.dataset['id']
    if (id === undefined || (event.target as HTMLElement).closest('.drag-grip') === null) return
    event.preventDefault()
    nudge(id, event.key === 'ArrowUp' ? -1 : 1)
  })
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && armed !== null) { event.stopPropagation(); disarm() }
  })

  installListDrag({
    pane: list,
    // The drop line is a child of the list too, so the rows are asked for by their class: a source's and a record type's with no source yet.
    rows: () => [...list.querySelectorAll<HTMLElement>(PLACES)],
    idOf: (row) => row.dataset['id'] ?? '',
    handle: '.drag-grip',
    enabled: () => state !== null,
    grab: (id) => [id],
    badge: false,
    onStart: () => { releaseDrag = holdRedraws?.() ?? null },
    onEnd: () => {
      releaseDrag?.()
      releaseDrag = null
      armEnded()
    },
    drop: ([id], target) => {
      if (id === undefined || target.kind !== 'between') return
      const rows = rowsNow()
      const from = rows.findIndex((row) => row.id === id)
      move(rows, moveRow(rows, id, target.index > from ? target.index - 1 : target.index), id)
    }
  })

  return {
    root,
    update: (current, hold) => {
      state = current
      holdRedraws = hold
      paint(current.rows())
    }
  }
}

let view: LoadOrderView | null = null

/** The ladder, one element kept across redraws. `hold` is the page's way to keep its redraws off while a row is dragged. */
export function renderLoadOrder (state: LoadOrderState, hold?: HoldRedraws): HTMLElement {
  view ??= createView()
  view.update(state, hold)
  return view.root
}
