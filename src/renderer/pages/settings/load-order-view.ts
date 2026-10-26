// The "Load sites from" control: the rows of the load order, each with the mode it has, moved by their grip or by
// Alt+Up / Alt+Down. One view is kept across redraws (the page draws itself again on every change): a drag, the
// keyboard on a grip and a mode waiting for its second press have to survive that.
import { armEnded } from '../shared/armed.js'
import { h } from '../shared/dom.js'
import { installListDrag } from '../shared/drag-list.js'
import { gripIcon } from '../shared/icons.js'
import {
  BUILTIN_ROWS, DEFAULT_LOAD_ORDER, encodeLoadOrder, moveRow, nudgeRow, parseLoadOrder, setMode
} from '../../../protocols/resolution/load-order.js'
import type { LoadMode, LoadRow } from '../../../protocols/resolution/load-order.js'
import type { SettingsState } from './state.js'

const SETTING = 'web3.loadOrder'
const ARM_MS = 4000
const MODE_LABELS: Readonly<Record<LoadMode, string>> = { on: 'On', ask: 'Ask', off: 'Off' }
const HINT = 'Drag ⠿ or press Alt+Up / Alt+Down'
const HTTP_WARNING = 'HTTP sites load under their name in a secure tab, yet anyone on the network can change them. Such a page is marked Unprotected.'

interface RowText {
  /** The record type on a badge; none for the owner's default. */
  readonly badge: string | null
  readonly source: string
  readonly note: string
}

const TEXT: Readonly<Record<string, RowText>> = {
  owner: { badge: null, source: 'Site Owner Default', note: "The record the name's owner set as its content, loaded through the rows of its type below" },
  'ipfs-node': { badge: 'IPFS', source: "Orivon's IPFS node", note: 'Verified. Runs on this computer, so nobody else learns which sites you open' },
  'swarm-node': { badge: 'Swarm', source: "Orivon's Swarm node", note: 'Verified. Runs on this computer' },
  'ipfs-gateways': { badge: 'IPFS', source: 'Public gateways', note: 'Verified. The gateways see which sites you open' },
  https: { badge: 'HTTPS', source: "The site's server", note: 'Checked file by file when the name has a DDOC record; otherwise the server is trusted and the page is marked Web2' },
  http: { badge: 'HTTP', source: "The site's server", note: 'Anyone on the network can change what it sends' }
}
const SWARM_OFF_NOTE = 'The Swarm node is switched off below, so this row loads nothing'

/** The person's order as the page holds it; the default while the page has not read one. */
export function loadOrderOf (state: SettingsState): readonly LoadRow[] {
  const value = state.value(SETTING)
  return (typeof value === 'string' ? parseLoadOrder(value) : undefined) ?? DEFAULT_LOAD_ORDER
}

/** Whether the node Orivon runs is in use: its row is not Off, whether On or Ask. */
export const ipfsNodeInUse = (state: SettingsState): boolean => loadOrderOf(state).find((row) => row.id === 'ipfs-node')?.mode !== 'off'

interface Entry {
  readonly item: HTMLElement
  readonly grip: HTMLElement
  readonly note: HTMLElement
  readonly noteText: HTMLElement
  readonly buttons: ReadonlyMap<LoadMode, HTMLButtonElement>
  readonly name: string
}

interface LoadOrderView {
  readonly root: HTMLElement
  update: (state: SettingsState) => void
}

function createView (): LoadOrderView {
  let state: SettingsState | null = null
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
    if (next !== rows) save(next, placed(next, id))
  }

  function disarm (): void {
    clearTimeout(armTimer)
    armed = null
    paint(rowsNow())
  }

  function arm (id: string, mode: LoadMode): void {
    clearTimeout(armTimer)
    armed = { id, mode }
    armTimer = setTimeout(() => { disarm(); armEnded() }, ARM_MS)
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
    const text = TEXT[builtin.id] as RowText
    const name = [text.badge, text.source].filter((part) => part !== null).join(' ')
    const grip = h('button', { className: 'drag-grip', type: 'button', ariaLabel: `Move ${name}`, title: 'Drag, or press Alt+Up / Alt+Down' }, gripIcon())
    const noteText = h('span', { className: 'lo-note-text', textContent: text.note })
    const note = h('span', { className: 'lo-note', title: text.note }, builtin.id === 'http' ? h('span', { className: 'badge danger', textContent: 'Unprotected' }) : null, noteText)
    const buttons = new Map<LoadMode, HTMLButtonElement>()
    const segmented = h('div', { className: 'segmented lo-seg', role: 'group', ariaLabel: `${text.source} loading` })
    for (const mode of builtin.modes) {
      const button = h('button', { type: 'button', textContent: MODE_LABELS[mode], onclick: () => { press(builtin.id, mode) } })
      buttons.set(mode, button)
      segmented.append(button)
    }
    const item = h('li', { className: text.badge === null ? 'lo-row no-badge' : 'lo-row' },
      grip,
      text.badge === null ? null : h('span', { className: 'badge lo-badge', textContent: text.badge }),
      h('span', { className: 'lo-source', textContent: text.source }),
      note, segmented)
    item.dataset['id'] = builtin.id
    entries.set(builtin.id, { item, grip, note, noteText, buttons, name })
  }

  function paint (rows: readonly LoadRow[]): void {
    const swarmOff = state?.value('web3.swarmNode') === false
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
        entry.noteText.textContent = swarmOff ? SWARM_OFF_NOTE : (TEXT['swarm-node'] as RowText).note
        entry.note.title = entry.noteText.textContent
      }
    }
    warning.hidden = !rows.some((row) => row.id === 'http' && row.mode !== 'off')
    restore.hidden = encodeLoadOrder(rows) === encodeLoadOrder(DEFAULT_LOAD_ORDER)
  }

  restore.addEventListener('click', () => {
    if (state === null) return
    disarm()
    void state.set(SETTING, encodeLoadOrder(DEFAULT_LOAD_ORDER)).then((refusal) => {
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
    onEnd: armEnded,
    drop: ([id], target) => {
      if (id === undefined || target.kind !== 'between') return
      const rows = rowsNow()
      const from = rows.findIndex((row) => row.id === id)
      move(rows, moveRow(rows, id, target.index > from ? target.index - 1 : target.index), id)
    }
  })

  return {
    root,
    update: (current) => {
      state = current
      paint(loadOrderOf(current))
    }
  }
}

let view: LoadOrderView | null = null

export function renderLoadOrder (state: SettingsState): HTMLElement {
  view ??= createView()
  view.update(state)
  return view.root
}
