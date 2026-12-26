// The panel behind every question the browser puts to the person: one
// overlay page, drawn from a spec main holds under a random id. The page names
// a button (and the text or tick it collected); the words, the buttons, which
// of them are guarded and what a way out answers are all read here, never
// taken from the page. `ask-question.ts` is what callers use.
import { randomBytes } from 'node:crypto'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../../overlays/overlay-types.js'
import { createKeyQuiet } from '../../overlays/key-quiet.js'
import { createPressGate } from '../../overlays/press-gate.js'
import { slotClosed } from '../../overlays/tab-slots.js'
import type { ShellWindow } from '../window-registry.js'
import { amountAllows, doublePressNote, liveDoublePress, onIds } from './question-rows.js'
import { DOUBLE_PRESS_MS, GUARD_MS, MAX_CHOICES, MAX_INPUT, viewOf, type QuestionResult, type QuestionSpec, type QuestionView } from './question-spec.js'

/** Anchored by `crossingAnchor`, so its top edge lies inside the toolbar. */
export const QUESTION_OVERLAY = 'question'
/** Centred over the page, where there is no toolbar to cross (a kiosk). */
export const QUESTION_SHEET_OVERLAY = 'question-sheet'

const PANEL_WIDTH = 440

interface Held {
  readonly id: string
  readonly window: ShellWindow
  /** What the person is asked: replaced as a whole by `updateQuestion`, so a reader takes it from here each time and never keeps it. */
  spec: QuestionSpec
  readonly settle: (result: QuestionResult) => void
  /** Called each time the page reports the question drawn, which is when it is on screen: the show alone comes while the page may still be loading. */
  readonly shown: (() => void) | undefined
  /** What the spec's link does when the person presses it. */
  readonly linked: (() => void) | undefined
  /** The ids of the rows the person has switched on so far, when they have moved one: the panel is built afresh at every show, and a tab switch away and back must not lose them. */
  switched?: ReadonlySet<string>
  /** The id of the option the person has picked so far, for the same reason. */
  picked?: string
  /** The number the person has typed into each row that has one, by the row's id, for the same reason. */
  amounts?: ReadonlyMap<string, number | null>
  /** Draws the question again in the panel that shows it, with the guard started over; set by the panel at each show. */
  redraw?: () => void
}

/** Held in main by a random id: the page is told an id and never a spec it could be made to restate. */
const held = new Map<string, Held>()

/** Holds a spec until it is answered or ends; returns its id. */
export function holdQuestion (window: ShellWindow, spec: QuestionSpec, settle: (result: QuestionResult) => void, shown?: () => void, linked?: () => void): string {
  const id = randomBytes(12).toString('hex')
  held.set(id, { id, window, spec, settle, shown, linked })
  return id
}

/**
 * Replaces what the held question `id` says with `next`, and the panel that shows it draws it again: the rows the person switched stay, the entry they
 * picked stays while the list still has it, and the guard starts over, so no press lands on a row that has just moved. False when no such question is held.
 */
export function updateQuestion (id: string, next: QuestionSpec): boolean {
  const entry = held.get(id)
  if (entry === undefined) return false
  entry.spec = next
  if (entry.picked !== undefined && next.options?.some((option) => option.id === entry.picked) !== true) delete entry.picked
  entry.redraw?.()
  return true
}

export function releaseQuestion (id: string): void {
  held.delete(id)
}

export function heldQuestion (id: unknown): Held | undefined {
  return typeof id === 'string' ? held.get(id) : undefined
}

interface Answer { id: string, button: number, text: string | undefined, checkbox: boolean | undefined, chosen: readonly string[] | undefined, option: string | undefined, amounts: ReadonlyMap<string, unknown> | undefined }

const KEYS = new Set(['id', 'button', 'text', 'checkbox', 'chosen', 'option', 'amounts'])
const MAX_OPTION_ID = 120

/** The numbers a page named by row id: a plain record of at most MAX_CHOICES entries, whose values are checked against the rows' bounds where they are used. */
function asAmounts (value: unknown): ReadonlyMap<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const entries = Object.entries(value)
  return entries.length <= MAX_CHOICES ? new Map(entries) : undefined
}

/** Only `{ id, button }` with an optional `text`, `checkbox`, `chosen`, `option` and `amounts`, and no other key. */
function asAnswer (command: unknown): Answer | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  if (Object.keys(record).some((key) => !KEYS.has(key))) return undefined
  const { id, button, text, checkbox, chosen, option, amounts } = record
  if (typeof id !== 'string' || typeof button !== 'number' || !Number.isInteger(button)) return undefined
  if (amounts !== undefined && asAmounts(amounts) === undefined) return undefined
  if (text !== undefined && (typeof text !== 'string' || text.length > MAX_INPUT)) return undefined
  if (checkbox !== undefined && typeof checkbox !== 'boolean') return undefined
  if (chosen !== undefined && (!Array.isArray(chosen) || chosen.length > MAX_CHOICES || !chosen.every((entry) => typeof entry === 'string'))) return undefined
  if (option !== undefined && (typeof option !== 'string' || option.length > MAX_OPTION_ID)) return undefined
  return { id, button, text, checkbox, chosen: chosen as readonly string[] | undefined, option, amounts: amounts === undefined ? undefined : asAmounts(amounts) }
}

/** The page's report that the question is in its document: `{ type: 'drawn', id }` and nothing else. */
function drawnId (command: unknown): string | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  if (record['type'] !== 'drawn' || Object.keys(record).length !== 2) return undefined
  return typeof record['id'] === 'string' ? record['id'] : undefined
}

/** The page's report that the link was pressed: `{ type: 'link', id }` and nothing else. */
function linkedId (command: unknown): string | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  if (record['type'] !== 'link' || Object.keys(record).length !== 2) return undefined
  return typeof record['id'] === 'string' ? record['id'] : undefined
}

/** The page's report of the rows now switched on: `{ type: 'switched', id, chosen }` and nothing else. */
function asSwitched (command: unknown): { id: string, chosen: readonly string[] } | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  const { type, id, chosen } = record
  if (type !== 'switched' || Object.keys(record).length !== 3 || typeof id !== 'string') return undefined
  if (!Array.isArray(chosen) || chosen.length > MAX_CHOICES || !chosen.every((entry) => typeof entry === 'string')) return undefined
  return { id, chosen: chosen as readonly string[] }
}

/** The page's report of the option now picked: `{ type: 'picked', id, option }` and nothing else. */
function asPicked (command: unknown): { id: string, option: string } | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  const { type, id, option } = record
  if (type !== 'picked' || Object.keys(record).length !== 3 || typeof id !== 'string') return undefined
  return typeof option === 'string' && option.length <= MAX_OPTION_ID ? { id, option } : undefined
}

/** The page's report of a number typed into a row: `{ type: 'amount', id, choice, value }` and nothing else. */
function asAmount (command: unknown): { id: string, choice: string, value: unknown } | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  const { type, id, choice, value } = record
  if (type !== 'amount' || Object.keys(record).length !== 4 || typeof id !== 'string' || typeof choice !== 'string') return undefined
  return { id, choice, value }
}

/**
 * The numbers of the rows that have one, as the question settles them: the answer's where it names the row, else the one reported while the
 * question was open, else the one main offered. Undefined when the answer names a row that has none, or a value its bounds do not allow, so
 * the press answers nothing; no row with a number gives undefined as well, and nothing is added to the result.
 */
function settledAmounts (spec: QuestionSpec, held: ReadonlyMap<string, number | null> | undefined, named: ReadonlyMap<string, unknown> | undefined): Record<string, number | null> | null | undefined {
  const rows = (spec.choices ?? []).flatMap((choice) => choice.amount === undefined ? [] : [{ id: choice.id, amount: choice.amount }])
  if (named !== undefined && [...named.keys()].some((key) => !rows.some((row) => row.id === key))) return undefined
  if (rows.length === 0) return null
  const settled: Record<string, number | null> = {}
  for (const row of rows) {
    // An empty box is a value (null), so what the page reported is looked for by key, and a `??` would read it as nothing reported.
    const value = named?.has(row.id) === true ? named.get(row.id) : held?.has(row.id) === true ? held.get(row.id) : row.amount.value
    if (!amountAllows(row.amount, value)) return undefined
    settled[row.id] = value
  }
  return settled
}

interface Arrival { type: 'enter' | 'leave', id: string, button: number }

/** The page's report that the pointer or the keyboard's focus arrived on, or left, a button: `{ type, id, button }` and nothing else. */
function asArrival (command: unknown): Arrival | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  const { type, id, button } = record
  if (Object.keys(record).length !== 3 || (type !== 'enter' && type !== 'leave')) return undefined
  return typeof id === 'string' && typeof button === 'number' && Number.isInteger(button) ? { type, id, button } : undefined
}

function idOf (payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { id } = payload as { id?: unknown }
  return typeof id === 'string' ? id : undefined
}

export function createQuestionPanel (name: string, now: () => number = Date.now): (win: OverlayWindow) => OverlayHandler {
  return ({ window, close, send, room }) => {
    let shownId: string | null = null
    // The guard counts from the page drawing the question, never from the show: the page loads cold, so the show can come long before anything is on screen.
    let shownAt: number | null = null
    // A key typed at the page when the question appears, or Tab, Tab, Enter at it, must not reach a guarded button: the keyboard has to be quiet for the guard's length too.
    const keys = createKeyQuiet(now)
    // A double-press button answers only once the pointer or the focus has arrived on it after the guard, and then on its second press within DOUBLE_PRESS_MS.
    const presses = createPressGate<number>(now, DOUBLE_PRESS_MS)
    const disarm = (): void => { presses.disarm() }
    const restartGuard = (): void => {
      shownAt = now()
      disarm()
      send({ type: 'arm' })
    }
    /** Whether a press that needs the guard over counts now. One inside the guard starts it over, so a run of clicks that began before the panel never ends in an answer. */
    const guardOver = (): boolean => {
      if (shownAt === null) return false
      if (now() - shownAt < GUARD_MS) {
        restartGuard()
        return false
      }
      return keys.quietFor() >= GUARD_MS
    }
    /** What the panel is sent for `entry`: the question as main holds it now, with the rows, the pick and the numbers the person has moved. */
    const viewShown = (entry: Held): QuestionView => {
      const view = viewOf(entry.id, entry.spec)
      const { switched, picked, amounts } = entry
      const live = liveDoublePress(entry.spec, switched)
      const roomNow = room?.()
      return {
        ...view,
        ...(roomNow === undefined ? {} : { room: roomNow }),
        doublePress: live,
        doubleNote: doublePressNote(entry.spec, live),
        ...(view.choices === undefined || (switched === undefined && amounts === undefined) ? {} : { choices: view.choices.map((choice) => ({ ...choice, ...(switched === undefined ? {} : { on: choice.fixed === true || switched.has(choice.id) }), ...(choice.amount === undefined || !amounts?.has(choice.id) ? {} : { amount: { ...choice.amount, value: amounts.get(choice.id) ?? null } }) })) }),
        ...(picked === undefined || view.options === undefined ? {} : { options: view.options.map((option) => ({ ...option, selected: option.id === picked })) })
      }
    }
    return {
      key: (key) => {
        // Enter and Space press the focused button; any other key leaves a pending double press behind.
        if (key.key !== 'Enter' && key.key !== ' ') disarm()
        // In a question with a text box the keys typed into it are the answer being written: only Tab, which moves
        // the keyboard onto a button, or a held key restarts the wait. The guard from the drawing still stands.
        const answeringInText = shownId !== null && heldQuestion(shownId)?.spec.input !== undefined
        if (answeringInText && key.key !== 'Tab' && !key.isAutoRepeat) return false
        return keys.onKey(key)
      },

      show: (payload): QuestionView | undefined => {
        const entry = heldQuestion(idOf(payload))
        if (entry === undefined || entry.window !== window) { shownId = null; return undefined }
        shownId = entry.id
        shownAt = null
        keys.reset()
        disarm()
        entry.redraw = () => {
          if (shownId !== entry.id) return
          // The guard counts from the page drawing what it is now sent, as at a show.
          shownAt = null
          keys.reset()
          disarm()
          send({ type: 'redraw', view: viewShown(entry) })
        }
        return viewShown(entry)
      },

      request: (command) => {
        const drawn = drawnId(command)
        if (drawn !== undefined) {
          if (drawn === shownId && shownAt === null) {
            shownAt = now()
            heldQuestion(drawn)?.shown?.()
          }
          return true
        }
        const linked = linkedId(command)
        if (linked !== undefined) {
          // Like a guarded button, the link ignores a press made before the question had been on screen for the guard, and while the keyboard is not quiet.
          const entry = linked === shownId ? heldQuestion(linked) : undefined
          if (entry?.spec.link === undefined || !guardOver()) return undefined
          entry.linked?.()
          return true
        }
        const moved = asSwitched(command)
        if (moved !== undefined) {
          const entry = moved.id === shownId ? heldQuestion(moved.id) : undefined
          if (entry?.spec.choices === undefined) return undefined
          entry.switched = new Set(onIds(entry.spec.choices, moved.chosen))
          // Both presses of a double press must confirm the same rows: a switch moved in between starts the first press over.
          presses.forgetFirst()
          const live = liveDoublePress(entry.spec, entry.switched)
          send({ type: 'double', buttons: live, note: doublePressNote(entry.spec, live) })
          return true
        }
        const pick = asPicked(command)
        if (pick !== undefined) {
          const entry = pick.id === shownId ? heldQuestion(pick.id) : undefined
          if (entry?.spec.options?.some((option) => option.id === pick.option) !== true) return undefined
          entry.picked = pick.option
          return true
        }
        const typed = asAmount(command)
        if (typed !== undefined) {
          const entry = typed.id === shownId ? heldQuestion(typed.id) : undefined
          const bounds = entry?.spec.choices?.find((choice) => choice.id === typed.choice)?.amount
          if (entry === undefined || bounds === undefined || !amountAllows(bounds, typed.value)) return undefined
          entry.amounts = new Map([...entry.amounts ?? [], [typed.choice, typed.value]])
          return true
        }
        const arrival = asArrival(command)
        if (arrival !== undefined) {
          const held = arrival.id === shownId ? heldQuestion(arrival.id) : undefined
          if (held === undefined) return undefined
          if (arrival.type === 'leave') presses.leave(arrival.button)
          else if (liveDoublePress(held.spec, held.switched).includes(arrival.button) && shownAt !== null && now() - shownAt >= GUARD_MS) presses.arrive(arrival.button)
          return true
        }
        const answer = asAnswer(command)
        const entry = answer === undefined || answer.id !== shownId ? undefined : heldQuestion(answer.id)
        if (answer === undefined || entry === undefined) return undefined
        const { spec } = entry
        if (answer.button < 0 || answer.button >= spec.buttons.length) return undefined
        if (spec.guarded?.includes(answer.button) === true && !guardOver()) return undefined
        // The rows main was told are on, and the ones the answer names: a risky row in either makes the press a double one.
        const named = answer.chosen === undefined || spec.choices === undefined ? new Set<string>() : new Set(onIds(spec.choices, answer.chosen))
        const double = new Set([...liveDoublePress(spec, entry.switched), ...liveDoublePress(spec, named)])
        if (double.has(answer.button)) {
          const pressed = presses.press(answer.button)
          if (pressed === 'unarmed') {
            send({ type: 'hint', button: answer.button })
            return undefined
          }
          if (pressed === 'first') {
            send({ type: 'pressed', button: answer.button, ms: DOUBLE_PRESS_MS })
            return undefined
          }
        }
        if (answer.text !== undefined && spec.input === undefined) return undefined
        if (answer.checkbox !== undefined && spec.checkboxLabel === undefined) return undefined
        if (answer.chosen !== undefined && spec.choices === undefined) return undefined
        if (answer.option !== undefined && spec.options?.some((option) => option.id === answer.option) !== true) return undefined
        const option = spec.options === undefined ? undefined : answer.option ?? entry.picked ?? spec.options.find((entry) => entry.selected === true)?.id
        const amounts = settledAmounts(spec, entry.amounts, answer.amounts)
        if (amounts === undefined) return undefined
        entry.settle({
          response: answer.button,
          clicked: true,
          checkboxChecked: answer.checkbox === true,
          ...(spec.input === undefined ? {} : { text: answer.text ?? spec.input.initial }),
          ...(spec.choices === undefined ? {} : { chosen: onIds(spec.choices, answer.chosen) }),
          ...(option === undefined ? {} : { option }),
          ...(amounts === null ? {} : { amounts })
        })
        close()
        return undefined
      },

      // A resize or a layout change moves the panel under the person's pointer, and a window that comes back may be under it: the guard starts over, and the page is told the room the window now leaves it.
      moved: () => {
        const roomNow = room?.()
        if (shownId !== null && roomNow !== undefined) send({ type: 'room', room: roomNow })
        if (shownId !== null && shownAt !== null) restartGuard()
      },

      closed: (reason) => {
        shownId = null
        slotClosed(window, name, reason)
      },

      disposed: () => {
        for (const entry of [...held.values()]) if (entry.window === window) entry.settle({ response: entry.spec.cancelId, checkboxChecked: false })
      }
    }
  }
}

const common = {
  surface: 'panel',
  // Focus goes to the panel so a key typed at the page cannot answer it.
  focus: 'take',
  layer: 'bar',
  question: true,
  // A click elsewhere leaves the question open and a tab switch hides it; the ask ends when the tab does.
  closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false },
  keep: 'fresh',
  height: { initial: 170, min: 110, max: 680 }
} as const

export const questionOverlay: OverlayDef = {
  ...common,
  name: QUESTION_OVERLAY,
  placement: { kind: 'anchor', width: PANEL_WIDTH, align: 'left' },
  attach: createQuestionPanel(QUESTION_OVERLAY)
}

export const questionSheetOverlay: OverlayDef = {
  ...common,
  name: QUESTION_SHEET_OVERLAY,
  placement: { kind: 'area', at: 'center', width: PANEL_WIDTH },
  attach: createQuestionPanel(QUESTION_SHEET_OVERLAY)
}
