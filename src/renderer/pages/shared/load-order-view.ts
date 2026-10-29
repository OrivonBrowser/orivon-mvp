// The "Load sites from, in this order" table: the rows of the load order, each with the mode it has, moved by their grip
// or by Alt+Up / Alt+Down. One view is kept across redraws (the page draws itself again on every change): a drag, the
// keyboard on a grip and a mode waiting for its second press have to survive that.
import { armEnded } from './armed.js'
import { h } from './dom.js'
import { installListDrag } from './drag-list.js'
import { gripIcon } from './icons.js'
import {
  BUILTIN_ROWS, BUILTIN_ROW_IDS, DEFAULT_LOAD_ORDER, ROW_WORDS, encodeLoadOrder, moveRow, nudgeRow, parseLoadOrder, rowNameOf, setMode
} from '../../../protocols/resolution/load-order.js'
import type { LoadMode, LoadRow } from '../../../protocols/resolution/load-order.js'

/** What the table reads and writes of the settings; the page that draws it gives these two. */
export interface LoadOrderSettings {
  value: (key: string) => unknown
  /** Returns why main refused, or null when it took the value. */
  set: (key: string, value: unknown) => Promise<string | null>
}

const SETTING = 'web3.loadOrder'
const ARM_MS = 4000
const MODE_LABELS: Readonly<Record<LoadMode, string>> = { on: 'On', ask: 'Ask', off: 'Off' }
const HINT = 'Drag ⠿ or press Alt+Up / Alt+Down'
const HTTP_WARNING = 'HTTP sites load under their name in a secure tab, yet anyone on the network can change them. Such a page is marked Unprotected.'

/** What each row says about itself beside its source; the badge and the source come from ROW_WORDS. */
const NOTES: Readonly<Record<typeof BUILTIN_ROW_IDS[number], string>> = {
  owner: "The record the name's owner set as its content, loaded through the rows of its type below",
  'ipfs-node': ipfsNodeNote(true),
  'swarm-node': 'Verified. Runs on this computer',
  'ipfs-gateways': 'Verified. The gateways see which sites you open',
  https: 'Checked file by file when the name has a DDOC record; otherwise the server is trusted and the page is marked Web2',
  http: 'Anyone on the network can change what it sends'
}
const SWARM_OFF_NOTE = 'The Swarm node is switched off below, so this row loads nothing'

/** What the IPFS node's row says about who learns what it fetches: its peers always, the two lookup services while the setting below asks them. */
export function ipfsNodeNote (lookupOn: boolean): string {
  return lookupOn
    ? 'Verified. Runs on this computer; the IPFS peers and the lookup services delegated-ipfs.dev and cid.contact see which content you open'
    : 'Verified. Runs on this computer; the IPFS peers it asks see which content you open'
}

/** The person's order as the page holds it; the default while the page has not read one. */
export function loadOrderOf (state: LoadOrderSettings): readonly LoadRow[] {
  const value = state.value(SETTING)
  return (typeof value === 'string' ? parseLoadOrder(value) : undefined) ?? DEFAULT_LOAD_ORDER
}

/** The sources in use, in the person's order, as one line: a row that is Off is left out and one set to Ask says it asks first. */
export function loadOrderSummary (state: LoadOrderSettings): string {
  return loadOrderOf(state)
    .filter((row) => row.mode !== 'off')
    .map((row) => row.mode === 'ask' ? `${rowNameOf(row.id)} (asks first)` : rowNameOf(row.id))
    .join(', then ')
}

/** Whether the node Orivon runs is in use: its row is not Off, whether On or Ask. */
export const ipfsNodeInUse = (state: LoadOrderSettings): boolean => loadOrderOf(state).find((row) => row.id === 'ipfs-node')?.mode !== 'off'

interface Entry {
  readonly item: HTMLElement
  readonly grip: HTMLElement
  readonly note: HTMLElement
  readonly noteText: HTMLElement
  readonly buttons: ReadonlyMap<LoadMode, HTMLButtonElement>
  readonly name: string
}

/** Holds the page's redraws until the returned release is called: a drag moves a node a redraw would replace. */
export type HoldRedraws = () => () => void

interface LoadOrderView {
  readonly root: HTMLElement
  update: (state: LoadOrderSettings, hold?: HoldRedraws) => void
}

function createView (): LoadOrderView {
  let state: LoadOrderSettings | null = null
  let holdRedraws: HoldRedraws | undefined
  let releaseDrag: (() => void) | null = null
  let armed: { readonly id: string, readonly mode: LoadMode } | null = null
  let armTimer: ReturnType<typeof setTimeout> | undefined
  const entries = new Map<string, Entry>()

  const list = h('ul', { className: 'lo-list', role: 'list' })
  const warning = h('p', { className: 'lo-warning', textContent: HTTP_WARNING })
  const restore = h('button', { className: 'link-btn lo-restore', type: 'button', textContent: 'Restore the recommended order' })
  const live = h('p', { className: 'visually-hidden', role: 'status' })
  live.setAttribute('aria-live', 'polite')
  const root = h('div', { className: 'load-order' },
    h('div', { className: 'lo-head' }, h('span', { className: 'lo-title', textContent: 'In this order' }), h('span', { className: 'muted', textContent: HINT })),
    list, warning, restore, live)
  root.dataset['keepFocus'] = 'true'

  const rowsNow = (): readonly LoadRow[] => state === null ? DEFAULT_LOAD_ORDER : loadOrderOf(state)
  const announce = (text: string): void => { live.textContent = text }

  /** Saves `next` at once; a spoken `message` follows once the page has drawn it. */
  function save (next: readonly LoadRow[], message: string): void {
    if (state === null) return
    void state.set(SETTING, encodeLoadOrder(next)).then((refusal) => { if (refusal === null) announce(message) })
  }

  function placed (rows: readonly LoadRow[], id: string): string {
    return `${entries.get(id)?.name ?? id} moved to ${String(rows.findIndex((row) => row.id === id) + 1)} of ${String(rows.length)}`
  }

  function move (rows: readonly LoadRow[], next: readonly LoadRow[], id: string): void {
    if (armed !== null) disarm()
    if (next !== rows) save(next, placed(next, id))
  }

  /** Ends a waiting second press, and lets a redraw the wait held back run. */
  function disarm (): void {
    clearTimeout(armTimer)
    const was = armed
    armed = null
    paint(rowsNow())
    if (was !== null) armEnded()
  }

  function arm (id: string, mode: LoadMode): void {
    clearTimeout(armTimer)
    armed = { id, mode }
    armTimer = setTimeout(disarm, ARM_MS)
    paint(rowsNow())
    announce('Press again to load HTTP sites. Anyone on the network can change them.')
  }

  /** A row that turns a protection off asks for a second press, so one stray press never does it. */
  function press (id: string, mode: LoadMode): void {
    const rows = rowsNow()
    const current = rows.find((row) => row.id === id)
    if (current === undefined || current.mode === mode) { if (armed !== null) disarm(); return }
    if (id === 'http' && current.mode === 'off' && mode !== 'off') {
      if (armed?.id !== id || armed.mode !== mode) { arm(id, mode); return }
    }
    if (armed !== null) disarm()
    save(setMode(rows, id, mode), `${entries.get(id)?.name ?? id} set to ${MODE_LABELS[mode]}`)
  }

  for (const builtin of BUILTIN_ROWS) {
    const words = ROW_WORDS[builtin.id]
    const badge = builtin.id === 'owner' ? null : words.badge
    const note = NOTES[builtin.id]
    const name = words.name
    const grip = h('button', { className: 'drag-grip', type: 'button', ariaLabel: `Move ${name}`, title: 'Drag, or press Alt+Up / Alt+Down' }, gripIcon())
    const noteText = h('span', { className: 'lo-note-text', textContent: note })
    const noteBox = h('span', { className: 'lo-note', title: note }, builtin.id === 'http' ? h('span', { className: 'badge danger', textContent: 'Unprotected' }) : null, noteText)
    const buttons = new Map<LoadMode, HTMLButtonElement>()
    const segmented = h('div', { className: 'segmented lo-seg', role: 'group', ariaLabel: `${name} loading` })
    for (const mode of builtin.modes) {
      const button = h('button', { type: 'button', textContent: MODE_LABELS[mode], onclick: () => { press(builtin.id, mode) } })
      buttons.set(mode, button)
      segmented.append(button)
    }
    const item = h('li', { className: badge === null ? 'lo-row no-badge' : 'lo-row' },
      grip,
      badge === null ? null : h('span', { className: 'badge lo-badge', textContent: badge }),
      h('span', { className: 'lo-source', textContent: words.source }),
      noteBox, segmented)
    item.dataset['id'] = builtin.id
    entries.set(builtin.id, { item, grip, note: noteBox, noteText, buttons, name })
  }

  function paint (rows: readonly LoadRow[]): void {
    const swarmOff = state?.value('web3.swarmNode') === false
    const lookupOn = state?.value('web3.ipfsLookupService') !== false
    const focused = root.contains(document.activeElement) ? document.activeElement as HTMLElement : null
    const shown = list.querySelectorAll(':scope > .lo-row')
    if (rows.some((row, index) => shown[index] !== entries.get(row.id)?.item)) {
      list.replaceChildren(...rows.map((row) => (entries.get(row.id) as Entry).item))
      // A moved node loses the keyboard; the grip that had it takes it back.
      if (focused !== null && document.activeElement !== focused) focused.focus({ preventScroll: true })
    }
    for (const row of rows) {
      const entry = entries.get(row.id) as Entry
      const http = row.id === 'http'
      entry.item.classList.toggle('off', row.mode === 'off')
      entry.item.classList.toggle('unprotected', http && row.mode !== 'off')
      for (const [mode, button] of entry.buttons) {
        const waiting = armed?.id === row.id && armed.mode === mode
        button.setAttribute('aria-pressed', String(row.mode === mode))
        button.classList.toggle('armed', waiting)
        button.textContent = waiting ? 'Press again' : MODE_LABELS[mode]
      }
      if (row.id === 'swarm-node') {
        entry.noteText.textContent = swarmOff ? SWARM_OFF_NOTE : NOTES['swarm-node']
        entry.note.title = entry.noteText.textContent
      }
      if (row.id === 'ipfs-node') {
        entry.noteText.textContent = ipfsNodeNote(lookupOn)
        entry.note.title = entry.noteText.textContent
      }
    }
    warning.hidden = !rows.some((row) => row.id === 'http' && row.mode !== 'off')
    restore.hidden = rows.map((row) => row.id).join(' ') === BUILTIN_ROW_IDS.join(' ')
  }

  restore.addEventListener('click', () => {
    if (state === null) return
    disarm()
    // Only the sequence comes back; each row keeps the mode the person gave it.
    const sequence = DEFAULT_LOAD_ORDER.map((each) => rowsNow().find((row) => row.id === each.id) ?? each)
    void state.set(SETTING, encodeLoadOrder(sequence)).then((refusal) => {
      if (refusal !== null) return
      announce('The recommended order is back')
      // The link that had the keyboard is gone with the change; the first grip takes it.
      entries.get(rowsNow()[0]?.id ?? '')?.grip.focus({ preventScroll: true })
    })
  })

  list.addEventListener('keydown', (event) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const id = (event.target as HTMLElement).closest<HTMLElement>('.lo-row')?.dataset['id']
    if (id === undefined || (event.target as HTMLElement).closest('.drag-grip') === null) return
    event.preventDefault()
    const rows = rowsNow()
    const next = nudgeRow(rows, id, event.key === 'ArrowUp' ? -1 : 1)
    if (next === rows) announce(`${entries.get(id)?.name ?? id} is already ${event.key === 'ArrowUp' ? 'first' : 'last'}`)
    else move(rows, next, id)
  })
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && armed !== null) { event.stopPropagation(); disarm() }
  })

  installListDrag({
    pane: list,
    // The drop line is a child of the list too, so the rows are asked for by their class.
    rows: () => [...list.querySelectorAll<HTMLElement>(':scope > .lo-row')],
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
      paint(loadOrderOf(current))
    }
  }
}

let view: LoadOrderView | null = null

/** The table, one element kept across redraws. `hold` is the page's way to keep its redraws off while a row is dragged. */
export function renderLoadOrder (state: LoadOrderSettings, hold?: HoldRedraws): HTMLElement {
  view ??= createView()
  view.update(state, hold)
  return view.root
}
