// The steps of the load order's ladder, drawn: a numbered place on the rail, the loader's mark, its name with the Web3 mark, where it
// came from and how it is doing, what it serves, the note about it, and at the right a switch, an Ask first toggle and the arrows that
// move it. A record type no source gathers yet is a step of its own, with a Find one button in place of the switch. The view
// (`load-order-view.ts`) keeps one element for each step across redraws and tells these builders what changed.
import { BUILTIN_ROWS, rowWordsOf } from '../../../protocols/resolution/load-order.js'
import type { LoadMode } from '../../../protocols/resolution/load-order.js'
import { recordTypeName, recordsOf } from '../../../protocols/resolution/record-type-words.js'
import { h } from './dom.js'
import { chevronDownIcon } from './icons.js'
import { showMark } from './integration-mark-view.js'
import { badgeOf, originOf, servesOf, sourceNameOf } from './load-order-model.js'
import type { LoadOrderRow } from './load-order-model.js'
import { serviceIcon } from './service-icon.js'

/** What a press on a step asks of the view. */
export interface StepActions {
  /** The mode the step is asked to take: the switch turns On or Off, the Ask first toggle turns Ask or On. */
  mode: (id: string, mode: LoadMode) => void
  /** One place up (`-1`) or down (`1`). */
  nudge: (id: string, direction: -1 | 1) => void
  /** Looks for a source of a record type nobody gathers. */
  find: (recordType: string) => void
}

/** What the view tells a step about where it stands. */
export interface StepPlace {
  /** Its place in the list as drawn, from 0. */
  readonly at: number
  /** How many places the list has. */
  readonly of: number
  /** Whether it is the loader asked first. */
  readonly lead: boolean
  /** The note under it. */
  readonly note: string
  /** Whether its switch waits for the second press. */
  readonly armed: boolean
}

export const MODE_LABELS: Readonly<Record<LoadMode, string>> = { on: 'On', ask: 'Ask', off: 'Off' }
export const ARM_WORDS = 'Press again'
const MOVE_TITLE = 'Drag, or press Alt+Up / Alt+Down'
const ASK_TITLE = 'Orivon uses this row only after you say yes on the page, for that one load'

export interface Step {
  readonly item: HTMLElement
  /** The numbered place on the rail: the handle a drag takes, and the one Alt+Up / Alt+Down act on. */
  readonly grip: HTMLButtonElement
  readonly up: HTMLButtonElement
  readonly down: HTMLButtonElement
  name: string
}

export interface Loader extends Step {
  readonly note: HTMLElement
  readonly noteText: HTMLElement
  /** Where the loader's Web3 mark is drawn, on the line of its name. */
  readonly marks: HTMLElement
  /** The health: a dot and its words, toned by the class the painter sets. */
  readonly health: HTMLElement
  readonly lead: HTMLElement
  readonly ask: HTMLButtonElement | null
  readonly sw: HTMLButtonElement
  readonly armed: HTMLElement
  /** The mode the step shows now: what a press on its switch turns from. */
  mode: LoadMode
}

export interface Gap extends Step {
  readonly find: HTMLButtonElement
}

const moveButton = (name: string, direction: -1 | 1, actions: StepActions, id: string): HTMLButtonElement => {
  return h('button', { className: direction === -1 ? 'lo-move up' : 'lo-move down', type: 'button', ariaLabel: `Move ${name} ${direction === -1 ? 'up' : 'down'}`, onclick: () => { actions.nudge(id, direction) } }, chevronDownIcon())
}

/** The tile of a step: the bundled mark its id names, else the vetted icon of an installed row, else the first letter of its name. */
const tileOf = (row: Pick<LoadOrderRow, 'icon' | 'iconUrl'>, name: string): HTMLElement => h('span', { className: 'lo-tile' }, serviceIcon(row.icon, name, 'lo-mark', 'span', row.iconUrl))

/** The step of a loader (or of the owner's default), made once and painted by `paintLoader`. */
export function buildLoader (row: LoadOrderRow, actions: StepActions): Loader {
  const words = rowWordsOf(row.id)
  const name = words?.name ?? row.name
  const modes = BUILTIN_ROWS.find((each) => each.id === row.id)?.modes ?? ['on', 'ask', 'off']
  const grip = h('button', { className: 'drag-grip lo-pos', type: 'button', ariaLabel: `Move ${name}`, title: MOVE_TITLE })
  const badge = badgeOf(row)
  const serves = servesOf(row)
  const marks = h('span', { className: 'lo-marks', hidden: true })
  const dot = h('span', { className: 'lo-dot' })
  const health = h('span', { className: 'lo-health' }, dot, h('span', { className: 'lo-health-text' }))
  const lead = h('span', { className: 'lo-lead cond', textContent: 'Answers first', hidden: true })
  const ask = modes.includes('ask')
    ? h('button', { className: 'lo-ask', type: 'button', textContent: 'Ask first', title: ASK_TITLE, ariaLabel: `Ask before loading from ${name}`, onclick: () => { actions.mode(row.id, loader.mode === 'ask' ? 'on' : 'ask') } })
    : null
  const sw = h('button', { className: 'lo-switch', type: 'button', ariaLabel: `${name} loading`, onclick: () => { actions.mode(row.id, loader.mode === 'off' ? 'on' : 'off') } }, h('span', { className: 'lo-thumb' }))
  sw.setAttribute('role', 'switch')
  const armed = h('span', { className: 'lo-armed', textContent: ARM_WORDS, hidden: true })
  const noteText = h('span', { className: 'lo-note-text' })
  const note = h('span', { className: 'lo-note' }, row.id === 'http' ? h('span', { className: 'badge danger', textContent: 'Unprotected' }) : null, noteText)
  const up = moveButton(name, -1, actions, row.id)
  const down = moveButton(name, 1, actions, row.id)
  const item = h('li', { className: 'lo-row' },
    grip,
    tileOf(row, name),
    h('div', { className: 'lo-body' },
      h('div', { className: 'lo-nameline' }, h('span', { className: 'lo-source' }, h('span', { className: 'lo-source-name', textContent: sourceNameOf(row) })), marks),
      h('div', { className: 'lo-meta' }, h('span', { className: 'lo-origin', textContent: originOf(row) }), health, lead, ask),
      h('div', { className: 'lo-serves' }, h('span', { textContent: 'Serves' }), badge === null ? null : h('span', { className: 'badge lo-badge', textContent: badge }), h('span', { textContent: serves.text })),
      note),
    h('div', { className: 'lo-controls' }, armed, sw, h('span', { className: 'lo-moves' }, up, down)))
  item.dataset['id'] = row.id
  const loader: Loader = { item, grip, up, down, note, noteText, marks, health, lead, ask, sw, armed, mode: row.mode, name }
  return loader
}

const setHidden = (element: HTMLElement, hidden: boolean): void => { if (element.hidden !== hidden) element.hidden = hidden }

function paintStep (step: Step, place: StepPlace): void {
  const number = String(place.at + 1)
  if (step.grip.textContent !== number) step.grip.textContent = number
  step.up.disabled = place.at === 0
  step.down.disabled = place.at === place.of - 1
}

/** Draws what `row` is now on its step. Everything that can change is set, and a node that already says it is left alone. */
export function paintLoader (loader: Loader, row: LoadOrderRow, place: StepPlace): void {
  paintStep(loader, place)
  loader.mode = row.mode
  const off = row.mode === 'off'
  loader.item.classList.toggle('off', off)
  loader.item.classList.toggle('lead', place.lead)
  loader.item.classList.toggle('unprotected', row.id === 'http' && !off)
  showMark(loader.marks, row.mark)
  setHidden(loader.health, row.health === undefined)
  if (row.health !== undefined) {
    loader.health.className = `lo-health ${row.health.tone}`
    const text = loader.health.lastElementChild as HTMLElement
    if (text.textContent !== row.health.words) text.textContent = row.health.words
  }
  setHidden(loader.lead, !place.lead)
  loader.sw.setAttribute('aria-checked', String(!off))
  loader.sw.classList.toggle('armed', place.armed)
  setHidden(loader.armed, !place.armed)
  if (loader.ask !== null) {
    loader.ask.setAttribute('aria-pressed', String(row.mode === 'ask'))
    setHidden(loader.ask, off)
  }
  if (loader.noteText.textContent !== place.note) loader.noteText.textContent = place.note
  loader.note.title = place.note
}

/** The step that says nothing gathers `recordType` yet: it holds the type's place, and has the button that looks for a source of it. */
export function buildGap (row: LoadOrderRow, recordType: string, actions: StepActions): Gap {
  const grip = h('button', { className: 'drag-grip lo-pos', type: 'button', ariaLabel: `Move ${row.name}, no source yet`, title: MOVE_TITLE })
  const find = h('button', { className: 'btn small lo-find', type: 'button', textContent: 'Find one', ariaLabel: `Find one for ${recordsOf(recordType)}`, onclick: () => { actions.find(recordType) } })
  const up = moveButton(row.name, -1, actions, row.id)
  const down = moveButton(row.name, 1, actions, row.id)
  const item = h('li', { className: 'lo-empty' },
    grip,
    tileOf(row, row.name),
    h('div', { className: 'lo-body' },
      h('div', { className: 'lo-nameline' }, h('span', { className: 'lo-source' }, h('span', { className: 'lo-source-name', textContent: 'No source yet' }))),
      h('div', { className: 'lo-serves' }, h('span', { textContent: 'Holds the place of' }), h('span', { className: 'badge lo-badge', textContent: recordTypeName(recordType) }), h('span', { textContent: 'records' }))),
    h('div', { className: 'lo-controls' }, find, h('span', { className: 'lo-moves' }, up, down)))
  item.dataset['id'] = row.id
  item.dataset['recordType'] = recordType
  return { item, grip, up, down, find, name: row.name }
}

export function paintGap (gap: Gap, place: StepPlace, canFind: boolean): void {
  paintStep(gap, place)
  setHidden(gap.find, !canFind)
}
