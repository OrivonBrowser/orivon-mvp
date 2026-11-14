// The "Load sites from, in this order" table: the rows of the load order, each with the mode it has, moved by their grip
// or by Alt+Up / Alt+Down. A record type no source gathers yet keeps a row of its own among them, with a grip and no mode.
// One view is kept across redraws (the page draws itself again on every change): a drag, the keyboard on a grip and a mode
// waiting for its second press have to survive that.
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import { armEnded } from './armed.js'
import { h } from './dom.js'
import { installListDrag } from './drag-list.js'
import { gripIcon } from './icons.js'
import { showMark } from './integration-mark-view.js'
import { serviceMark, vettedIcon } from './service-icon.js'
import {
  BUILTIN_ROWS, BUILTIN_ROW_IDS, DEFAULT_LOAD_ORDER, loadSlotsOf, moveRow, nudgeRow, rowWordsOf
} from '../../../protocols/resolution/load-order.js'
import type { LoadMode, LoadRow, TableSource } from '../../../protocols/resolution/load-order.js'
import { recordTypeName, recordsOf } from '../../../protocols/resolution/record-type-words.js'

/**
 * One row of the table, as the registry holds it: the row, its mode and the words a source it does not know is drawn with.
 * The row of a record type no source gathers yet is Off, whatever mode it is asked for, and is drawn without one.
 */
export interface LoadOrderRow extends LoadRow {
  /** How a surface names the row. */
  readonly name: string
  /** The record type an installed row gathers, drawn as its badge. */
  readonly kind?: string
  /** The site that brought an installed row. */
  readonly site?: string
  /** The server an installed row asks for its records, when its declaration names one. */
  readonly endpoint?: string
  /** Whether the row is a source Orivon ships. */
  readonly builtIn: boolean
  /** The record type whose place this row holds, when no source gathers it yet. */
  readonly gap?: string
  /** What the Web3 Score providers say of the integration the row is, as the mark it wears; none for the place of a record type no source gathers. */
  readonly mark?: IntegrationMark
  /** The id of the bundled mark a built-in row, or the place of a record type, shows beside its name. */
  readonly icon?: string
  /** The `data:` URL of the icon main vetted for an installed row. */
  readonly iconUrl?: string
}

/** What the table reads and writes; the page that draws it gives these. A refusal is returned as the words for it, `null` when main took the change. */
export interface LoadOrderState {
  /** The rows in the person's order, or none while the page has not read them. */
  rows: () => readonly LoadOrderRow[]
  /** Other settings the notes depend on: the Swarm node's switch and the lookup service's. */
  value: (key: string) => unknown
  setMode: (id: string, mode: LoadMode) => Promise<string | null>
  /** Places row `id` at `toIndex` of the rows as drawn, counted as the list stands once the row is out of it. */
  move: (id: string, toIndex: number) => Promise<string | null>
  /** Puts the rows in this order, each in its mode. */
  arrange: (rows: readonly LoadRow[]) => Promise<string | null>
  /** Looks for a source of a record type nobody gathers. Absent, such a row has no button. */
  findSource?: (recordType: string) => void
}

/** The rows of the table from what the Integrations page holds of the registry. */
export function loadOrderRowsOf (sources: readonly (TableSource & { readonly name: string, readonly site?: string, readonly endpoint?: string, readonly mark?: IntegrationMark, readonly icon?: string, readonly iconUrl?: string })[]): LoadOrderRow[] {
  return loadSlotsOf(sources).map(({ row, source, gap }) => ({
    ...row,
    name: source.name,
    builtIn: source.builtIn && gap === undefined,
    ...(gap !== undefined ? { gap } : source.builtIn ? {} : { kind: source.key }),
    ...(source.site === undefined ? {} : { site: source.site }),
    ...(source.endpoint === undefined ? {} : { endpoint: source.endpoint }),
    ...(source.mark === undefined ? {} : { mark: source.mark }),
    ...(source.icon === undefined ? {} : { icon: source.icon }),
    ...(source.iconUrl === undefined ? {} : { iconUrl: source.iconUrl })
  }))
}

/** The mark a row shows ahead of its name: the bundled one its id names, else the installed row's vetted icon. None draws nothing, and a mark that fails to load goes. */
function leadMark (row: Pick<LoadOrderRow, 'icon' | 'iconUrl'>): HTMLElement | null {
  const src = serviceMark(row.icon) ?? vettedIcon(row.iconUrl)
  if (src === undefined) return null
  const img = h('img', { className: 'lo-mark service-mark', src, alt: '', draggable: false })
  img.setAttribute('aria-hidden', 'true')
  img.addEventListener('error', () => { img.remove() }, { once: true })
  return img
}

/** The rows of the list: a source, or a record type with none yet. The drop line, a child of the list too, is neither. */
const PLACE = '.lo-row, .lo-empty'
const PLACES = ':scope > .lo-row, :scope > .lo-empty'
const ARM_MS = 4000
const MODE_LABELS: Readonly<Record<LoadMode, string>> = { on: 'On', ask: 'Ask', off: 'Off' }
const HINT = 'Drag ⠿ or press Alt+Up / Alt+Down'
const HTTP_WARNING = 'HTTP sites load under their name in a secure tab, yet anyone on the network can change them. Such a page is marked Unprotected.'

/** What each row says about itself beside its source; the badge and the source come from ROW_WORDS. */
const NOTES: Readonly<Record<typeof BUILTIN_ROW_IDS[number], string>> = {
  owner: "The record the name's owner set as its content, loaded through the rows of its type below",
  'ipfs-node': ipfsNodeNote(true),
  'swarm-node': 'Verified. Runs on this computer',
  ethfs: 'Verified. Read through the Ethereum node you use, which sees which file you open',
  web3: 'Not checked. Read by the integration that serves web3:// addresses, through the Ethereum node you use, which sees which contract you open',
  'ipfs-gateways': 'Verified. The gateways see which sites you open',
  https: 'Checked file by file when the name has a DDOC record; otherwise the server is trusted and the page is marked Web2',
  http: 'Anyone on the network can change what it sends'
}
const SWARM_OFF_NOTE = 'The Swarm node is switched off below, so this row loads nothing'
const ALL_MODES: readonly LoadMode[] = ['on', 'ask', 'off']

/**
 * What the table says of a row that comes from an installed source: it was brought by a site, and the site's own words name it. A row that asks a
 * server for IPFS or Swarm content says so, since every block it gets is checked and the server learns which content is opened.
 */
export function installedNote (row: LoadOrderRow): string {
  const brought = row.site === undefined ? 'An integration you added' : `Brought by ${row.site}`
  const server = row.endpoint !== undefined && URL.canParse(row.endpoint) ? new URL(row.endpoint).host : undefined
  return server !== undefined && (row.kind === 'ipfs' || row.kind === 'bzz') ? `Verified. ${brought}; ${server} sees which content you open` : brought
}

/** What the IPFS node's row says about who learns what it fetches: its peers always, the two lookup services while the setting below asks them. */
export function ipfsNodeNote (lookupOn: boolean): string {
  return lookupOn
    ? 'Verified. Runs on this computer; the IPFS peers and the lookup services delegated-ipfs.dev and cid.contact see which content you open'
    : 'Verified. Runs on this computer; the IPFS peers it asks see which content you open'
}

/** The rows a surface summarises: Settings reads these from main, the Loading view from the registry. */
export interface SummaryRow extends LoadRow {
  readonly name: string
}

/** The sources in use, in the person's order, as one line: a row that is Off is left out and one set to Ask says it asks first. */
export function loadOrderSummary (rows: readonly SummaryRow[]): string {
  return rows
    .filter((row) => row.mode !== 'off')
    .map((row) => row.mode === 'ask' ? `${row.name} (asks first)` : row.name)
    .join(', then ')
}

/** Whether the node Orivon runs is in use: its row is not Off, whether On or Ask. */
export const ipfsNodeInUse = (rows: readonly LoadRow[]): boolean => rows.find((row) => row.id === 'ipfs-node')?.mode !== 'off'

/** The row of a record type no source gathers yet. It is no source, so it has no mode; it holds the type's place in the order, so it has a grip. */
interface Gap {
  readonly item: HTMLElement
  readonly grip: HTMLElement
  readonly find: HTMLButtonElement
  readonly name: string
}

interface Entry {
  readonly item: HTMLElement
  readonly grip: HTMLElement
  readonly note: HTMLElement
  readonly noteText: HTMLElement
  /** Where the row's Web3 mark is drawn, between its note and its mode. */
  readonly marks: HTMLElement
  readonly buttons: ReadonlyMap<LoadMode, HTMLButtonElement>
  name: string
}

/** Holds the page's redraws until the returned release is called: a drag moves a node a redraw would replace. */
export type HoldRedraws = () => () => void

interface LoadOrderView {
  readonly root: HTMLElement
  update: (state: LoadOrderState, hold?: HoldRedraws) => void
}

const toRows = (rows: readonly LoadOrderRow[]): readonly LoadRow[] => rows.map(({ id, mode }) => ({ id, mode }))

function createView (): LoadOrderView {
  let state: LoadOrderState | null = null
  let holdRedraws: HoldRedraws | undefined
  let releaseDrag: (() => void) | null = null
  let armed: { readonly id: string, readonly mode: LoadMode } | null = null
  let armTimer: ReturnType<typeof setTimeout> | undefined
  const entries = new Map<string, Entry>()
  const gaps = new Map<string, Gap>()
  const nameOf = (id: string): string => entries.get(id)?.name ?? gaps.get(id)?.name ?? id

  const list = h('ul', { className: 'lo-list', role: 'list' })
  const warning = h('p', { className: 'lo-warning', textContent: HTTP_WARNING })
  const restore = h('button', { className: 'link-btn lo-restore', type: 'button', textContent: 'Restore the recommended order' })
  const live = h('p', { className: 'visually-hidden', role: 'status' })
  live.setAttribute('aria-live', 'polite')
  const root = h('div', { className: 'load-order' },
    h('div', { className: 'lo-head' }, h('span', { className: 'lo-title', textContent: 'In this order' }), h('span', { className: 'muted', textContent: HINT })),
    list, warning, restore, live)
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

  /** The row as the table draws it: the words of a built-in row, or what the registry says of one an installed source brought. */
  function entryFor (row: LoadOrderRow): Entry {
    const held = entries.get(row.id)
    if (held !== undefined) return held
    const words = rowWordsOf(row.id)
    const builtin = BUILTIN_ROWS.find((each) => each.id === row.id)
    const badge = row.id === 'owner' ? null : words?.badge ?? recordTypeName(row.kind ?? '')
    const note = words === undefined ? installedNote(row) : NOTES[row.id as typeof BUILTIN_ROW_IDS[number]]
    const name = words?.name ?? row.name
    const grip = h('button', { className: 'drag-grip', type: 'button', ariaLabel: `Move ${name}`, title: 'Drag, or press Alt+Up / Alt+Down' }, gripIcon())
    const noteText = h('span', { className: 'lo-note-text', textContent: note })
    const noteBox = h('span', { className: 'lo-note', title: note }, row.id === 'http' ? h('span', { className: 'badge danger', textContent: 'Unprotected' }) : null, noteText)
    const buttons = new Map<LoadMode, HTMLButtonElement>()
    const segmented = h('div', { className: 'segmented lo-seg', role: 'group', ariaLabel: `${name} loading` })
    for (const mode of builtin?.modes ?? ALL_MODES) {
      const button = h('button', { type: 'button', textContent: MODE_LABELS[mode], onclick: () => { press(row.id, mode) } })
      buttons.set(mode, button)
      segmented.append(button)
    }
    const marks = h('span', { className: 'lo-marks', hidden: true })
    const item = h('li', { className: badge === null || badge === '' ? 'lo-row no-badge' : 'lo-row' },
      grip,
      badge === null || badge === '' ? null : h('span', { className: 'badge lo-badge', textContent: badge }),
      h('span', { className: 'lo-source' }, leadMark(row), h('span', { className: 'lo-source-name', textContent: words?.source ?? row.name })),
      noteBox, marks, segmented)
    item.dataset['id'] = row.id
    const entry: Entry = { item, grip, note: noteBox, noteText, marks, buttons, name }
    entries.set(row.id, entry)
    return entry
  }

  /** The row that says nothing gathers `recordType` yet: it holds the type's place, and has the button that looks for a source of it. */
  function gapFor (row: LoadOrderRow, recordType: string): Gap {
    const held = gaps.get(row.id)
    if (held !== undefined) return held
    const grip = h('button', { className: 'drag-grip', type: 'button', ariaLabel: `Move ${row.name}, no source yet`, title: 'Drag, or press Alt+Up / Alt+Down' }, gripIcon())
    const find = h('button', { className: 'btn small lo-find', type: 'button', textContent: 'Find one', ariaLabel: `Find one for ${recordsOf(recordType)}`, onclick: () => { state?.findSource?.(recordType) } })
    const item = h('li', { className: 'lo-empty' },
      grip,
      h('span', { className: 'badge lo-badge', textContent: recordTypeName(recordType) }),
      h('span', { className: 'lo-source' }, leadMark(row), h('span', { className: 'lo-source-name', textContent: 'No source yet' })),
      find)
    item.dataset['id'] = row.id
    item.dataset['recordType'] = recordType
    const gap: Gap = { item, grip, find, name: row.name }
    gaps.set(row.id, gap)
    return gap
  }

  function paint (rows: readonly LoadOrderRow[]): void {
    const swarmOff = state?.value('web3.swarmNode') === false
    const lookupOn = state?.value('web3.ipfsLookupService') !== false
    const focused = root.contains(document.activeElement) ? document.activeElement as HTMLElement : null
    const drawn = list.querySelectorAll(PLACES)
    const wanted = rows.map((row) => row.gap === undefined ? entryFor(row).item : gapFor(row, row.gap).item)
    if (rows.length !== drawn.length || wanted.some((item, index) => drawn[index] !== item)) {
      list.replaceChildren(...wanted)
    }
    for (const row of rows) {
      if (row.gap !== undefined) continue
      const entry = entryFor(row)
      const http = row.id === 'http'
      entry.item.classList.toggle('off', row.mode === 'off')
      entry.item.classList.toggle('unprotected', http && row.mode !== 'off')
      showMark(entry.marks, row.mark)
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
    for (const gap of gaps.values()) gap.find.hidden = state?.findSource === undefined
    // A moved node loses the keyboard; the grip or the button that had it takes it back.
    if (focused !== null && document.activeElement !== focused) focused.focus({ preventScroll: true })
    warning.hidden = !rows.some((row) => row.id === 'http' && row.mode !== 'off')
    restore.hidden = rows.filter((row) => row.builtIn).map((row) => row.id).join(' ') === BUILTIN_ROW_IDS.join(' ')
  }

  restore.addEventListener('click', () => {
    if (state === null) return
    disarm()
    // Only the sequence of the built-in rows comes back; each row keeps the mode the person gave it, and a source an integration brought keeps its place.
    const sequence = DEFAULT_LOAD_ORDER.map((each) => rowsNow().find((row) => row.id === each.id) ?? each)
    void state.arrange(sequence).then((refusal) => {
      if (refusal !== null) return
      announce('The recommended order is back')
      // The link that had the keyboard is gone with the change; the first grip takes it.
      const first = rowsNow()[0]?.id ?? ''
      const place = entries.get(first) ?? gaps.get(first)
      place?.grip.focus({ preventScroll: true })
    })
  })

  list.addEventListener('keydown', (event) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const id = (event.target as HTMLElement).closest<HTMLElement>(PLACE)?.dataset['id']
    if (id === undefined || (event.target as HTMLElement).closest('.drag-grip') === null) return
    event.preventDefault()
    const rows = rowsNow()
    const next = nudgeRow(rows, id, event.key === 'ArrowUp' ? -1 : 1)
    if (next === rows) announce(`${nameOf(id)} is already ${event.key === 'ArrowUp' ? 'first' : 'last'}`)
    else move(rows, next, id)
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

/** The table, one element kept across redraws. `hold` is the page's way to keep its redraws off while a row is dragged. */
export function renderLoadOrder (state: LoadOrderState, hold?: HoldRedraws): HTMLElement {
  view ??= createView()
  view.update(state, hold)
  return view.root
}
