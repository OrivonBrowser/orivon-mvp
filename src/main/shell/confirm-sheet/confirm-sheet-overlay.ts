// The sheet a signature is confirmed in: one overlay page, drawn from a spec main holds under a random id. The page
// names a button; the words, the risk, the buttons' guard and the pair of presses are read here, never taken from
// the page. `ask-confirmation.ts` is what callers use.
import { randomBytes } from 'node:crypto'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../../overlays/overlay-types.js'
import { slotClosed } from '../../overlays/tab-slots.js'
import type { ShellWindow } from '../window-registry.js'
import { DOUBLE_PRESS_MS } from '../question/question-spec.js'
import { coverIsUp } from './confirm-cover-overlay.js'
import { createConfirmGate, type ConfirmGate } from './confirm-gate.js'
import { createDeviceStrips } from './device-strip.js'
import { cleanConfirmSpec, needsTwoPresses, viewOf, type ConfirmAnswer, type ConfirmPhase, type ConfirmSpec, type ConfirmView, type FailureKind } from './confirm-spec.js'
import { PANEL_SHEET_MAX_HEIGHT, panelSheetHeight, roomForSheet, SHEET_MIN_PX } from './panel-layout.js'
import { createPanelPlacement } from './panel-placement.js'
import { paymentCommandOf, paymentPressOf, type PaymentControl } from './payment-body.js'

export const CONFIRM_SHEET_OVERLAY = 'confirm-sheet'

/** The sheet's width, the room it keeps to the sides of the pane it is over, and how tall it may grow: the sheet with no panel stops at its own cap, only a panel's takes the rest. */
const SHEET_WIDTH = 800
const SHEET_MARGIN = 24
const SHEET_HEIGHT = { initial: 420, min: SHEET_MIN_PX, max: PANEL_SHEET_MAX_HEIGHT } as const

interface Held {
  readonly id: string
  readonly window: ShellWindow
  readonly spec: ConfirmSpec
  readonly settle: (answer: ConfirmAnswer) => void
  /** Set on a payment sheet: the routes it draws are main's, and a row is named by the id main sent. */
  readonly control?: PaymentControl | undefined
  /** Set on a sheet of a payment on a tab held for it: when it closes, focus goes to the window's chrome and the page behind it sees none come back. */
  readonly focusToChrome?: boolean | undefined
  /** Set on a sheet whose caller ends its work when the person cancels: the waiting sheet then offers Cancel, and a press of it calls this. */
  readonly onCancel?: (() => void) | undefined
  /** Where the sheet is in its life; read again at every show, so a tab switch away and back keeps it. */
  phase: ConfirmPhase
  failure: string | undefined
  failureKind: FailureKind | undefined
  /** A line under the waiting sheet in place of its usual wait words. */
  note: string | undefined
}

/** Held in main by a random id: the page is told an id and never a spec it could be made to restate. */
const held = new Map<string, Held>()

/** Holds a spec until it is answered or ends; returns its id. */
export function holdConfirmation (window: ShellWindow, spec: ConfirmSpec, settle: (answer: ConfirmAnswer) => void, control?: PaymentControl, options: { readonly focusToChrome?: boolean, readonly onCancel?: () => void } = {}): string {
  const id = randomBytes(12).toString('hex')
  held.set(id, { id, window, spec, settle, control, focusToChrome: options.focusToChrome, onCancel: options.onCancel, phase: 'ask', failure: undefined, failureKind: undefined, note: undefined })
  return id
}

/** What the sheet shows now: the spec it was asked with, and for a payment the frame its routes are in. A frame that cannot be read leaves the sheet as it was. */
function specOf (entry: Held): ConfirmSpec {
  if (entry.control === undefined) return entry.spec
  try {
    // The facts were cleaned when the sheet was asked, and cleaning them again would take the shell's mark off a row the browser wrote under a label of its own.
    return { ...cleanConfirmSpec({ ...entry.spec, ...entry.control.frame() }), facts: entry.spec.facts }
  } catch (error) {
    console.error('[confirm-sheet] a payment frame could not be read:', error)
    return entry.spec
  }
}

export function releaseConfirmation (id: string): void {
  held.delete(id)
}

/** What is held under `id`, for the tests that answer it the way the sheet's handler does. */
export function heldConfirmation (id: unknown): Held | undefined {
  return typeof id === 'string' ? held.get(id) : undefined
}

/** Moves a held sheet to a later phase and tells the window's sheet page, which draws it only while it shows that sheet. */
export function setConfirmationPhase (id: string, phase: ConfirmPhase, failure?: string, note?: string, failureKind?: FailureKind): void {
  const entry = held.get(id)
  if (entry === undefined) return
  entry.phase = phase
  entry.failure = failure
  entry.failureKind = failureKind
  entry.note = note
  const cancellable = phase === 'waiting' && entry.onCancel !== undefined
  try { entry.window.overlays.send(CONFIRM_SHEET_OVERLAY, { type: 'phase', id, phase, failure, failureKind, note, ...(cancellable ? { cancellable: true } : {}) }) } catch (error) { console.error('[confirm-sheet] telling the page of a phase failed:', error) }
}

/** Handlers by window, so the body of an integration can tell the sheet that a key went to it. */
const sheets = new WeakMap<ShellWindow, { rearm: () => void }>()

/** A key was pressed in the integration's body: the guard starts over, as for a key pressed in the sheet itself. */
export function bodyKeyPressed (window: ShellWindow): void {
  sheets.get(window)?.rearm()
}

const idOf = (value: unknown): string | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const { id } = value as { id?: unknown }
  return typeof id === 'string' ? id : undefined
}

/** `{ type: 'drawn', id }` and nothing else. */
function drawnId (command: unknown): string | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  return record['type'] === 'drawn' && Object.keys(record).length === 2 ? idOf(record) : undefined
}

type Press = { id: string, button: 'confirm' | 'reject' }

/** `{ type: 'press', id, button }` with a known button and nothing else. */
function asPress (command: unknown): Press | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  const { type, id, button } = record
  if (type !== 'press' || Object.keys(record).length !== 3 || typeof id !== 'string') return undefined
  return button === 'confirm' || button === 'reject' ? { id, button } : undefined
}

/** `{ type: 'cancel', id }` and nothing else: the Cancel of the sheet that waits for the Account. */
function cancelId (command: unknown): string | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  return record['type'] === 'cancel' && Object.keys(record).length === 2 ? idOf(record) : undefined
}

/** `{ type: 'close', id }` and nothing else: the Close of the sheet that says the Account could not sign. */
function closeId (command: unknown): string | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  return record['type'] === 'close' && Object.keys(record).length === 2 ? idOf(record) : undefined
}

/** The window events after which the person's pointer may be somewhere the sheet was not: the guard starts over. */
const WINDOW_EVENTS = ['focus', 'restore', 'show', 'leave-full-screen'] as const

/** Where the guard clock stands while a test holds it, or null while it runs. */
let heldAt: number | null = null

/**
 * The end-to-end build's hook holds the clock of every guard still and moves it on by hand, so that a press is inside the guard,
 * or a given gap after another, however slowly the machine gets to it. Nothing else calls these.
 *
 * Answers whether the clock was held before the call. A hold asked of a clock already held leaves it where it stands: the caller that held it first
 * owns it, and a second one cannot tell it apart from the first once the clock has been moved.
 */
export function holdGuardClock (held: boolean): boolean {
  const was = heldAt !== null
  if (!held) heldAt = null
  else if (!was) heldAt = Date.now()
  return was
}

/** Moves a held guard clock on by `ms`; a clock that runs is left alone. */
export function advanceGuardClock (ms: number): void {
  if (heldAt !== null) heldAt += ms
}

const guardClock = (): number => heldAt ?? Date.now()

export function createConfirmSheet (now: () => number = guardClock): (win: OverlayWindow) => OverlayHandler {
  return ({ window, close, send, viewBounds, focusView, returnFocusToChrome }) => {
    let shownId: string | null = null
    let gate: ConfirmGate | null = null
    let unwatch: () => void = () => {}

    const rearm = (): void => {
      strips.rearm()
      if (gate === null) return
      gate.rearm()
      send({ type: 'arm' })
    }
    sheets.set(window, { rearm })

    /** The room the window leaves the sheet, or undefined when it has no size to read (a window being torn down). */
    const roomNow = (): number | undefined => {
      try {
        const content = window.window.getContentSize()[1] ?? 0
        return content > 0 ? roomForSheet(content, window.chromeHeight()) : undefined
      } catch {
        return undefined
      }
    }

    /** The strip above an Account's panel, asked for by the panel's integration; it ends with the sheet, with Confirm and with another confirmation. */
    const strips = createDeviceStrips({ now, send, rearm, ready: () => coverIsUp(window) })

    /** An Account's panel in the body: the sheet only ever lets it reject, and it restarts the guard. */
    const placement = createPanelPlacement({
      parent: window.window,
      viewBounds: () => viewBounds?.() ?? null,
      sheetHeight: () => panelSheetHeight(window.window.getContentSize()[1] ?? 0, window.chromeHeight()),
      resized: (id, bands) => { if (id === shownId) send({ type: 'panel-bands', id, top: bands.top, height: bands.height }) },
      rearm,
      leave: () => { focusView?.() },
      chooseDevice: async (id, spec) => {
        const entry = held.get(id)
        // Only the confirmation on screen that still waits for its answer can be asked a question, and only one at a time.
        return id === shownId && entry?.phase === 'ask' ? await strips.open(id, spec) : null
      },
      // The band over the panel is the only place the camera's state is shown, and only main's word moves it.
      camera: (id, on) => { if (id === shownId) send({ type: 'camera', id, on }) },
      gone: (noRoom) => {
        if (shownId === null) return
        send({ type: 'no-panel', id: shownId, ...(noRoom ? { noRoom: true } : {}) })
        rearm()
      },
      reject: (id) => {
        const entry = held.get(id)
        // A setup has no request to reject: only its Close ends it.
        if (entry === undefined || id !== shownId || entry.phase !== 'ask' || entry.spec.setup === true) return
        entry.settle('reject')
        close()
      }
    })

    /** The window coming back (focus, restore, leaving fullscreen) moves nothing, but the pointer may be anywhere. */
    function watchWindow (): void {
      unwatch()
      const base = window.window as { on?: (event: string, listener: () => void) => unknown, removeListener?: (event: string, listener: () => void) => unknown }
      if (typeof base.on !== 'function') return
      for (const event of WINDOW_EVENTS) base.on(event, rearm)
      unwatch = () => { for (const event of WINDOW_EVENTS) base.removeListener?.(event, rearm) }
    }

    /** The person moved what the accepting button pays (another row, the rules set aside): the sheet is drawn again from main's frame and the guard starts over. */
    function reshowFor (command: NonNullable<ReturnType<typeof paymentCommandOf>>): void {
      const entry = held.get(command.id)
      const { control } = entry ?? {}
      if (entry === undefined || control === undefined || command.id !== shownId || entry.phase !== 'ask' || !coverIsUp(window)) return
      if (!(command.kind === 'select' ? control.select(command.route) : control.waive())) return
      const spec = specOf(entry)
      gate = createConfirmGate({ now, doublePress: needsTwoPresses(spec) })
      gate.show()
      strips.end()
      send({ type: 'view', view: viewOf(entry.id, spec, entry.phase, entry.failure, undefined, undefined, roomNow(), entry.note, entry.failureKind) })
    }

    return {
      key: (key) => {
        strips.key(key)
        return gate?.key(key) ?? false
      },

      show: (payload): ConfirmView | undefined => {
        const entry = held.get(idOf(payload) ?? '')
        if (entry === undefined || entry.window !== window) { shownId = null; gate = null; strips.end(); placement.end(); return undefined }
        // A show draws the page afresh, which has no strip: a question still open is cancelled.
        strips.end()
        shownId = entry.id
        if (entry.focusToChrome === true) returnFocusToChrome?.()
        const spec = specOf(entry)
        gate = createConfirmGate({ now, doublePress: needsTwoPresses(spec) })
        gate.show()
        watchWindow()
        const planned = placement.begin(entry.id, spec)
        return viewOf(entry.id, { ...spec, body: planned.body }, entry.phase, entry.failure, planned.panel, planned.noRoom, roomNow(), entry.note, entry.failureKind)
      },

      request: (command) => {
        if (placement.frame(command, shownId)) return undefined
        if (strips.request(command)) return true
        const drawn = drawnId(command)
        if (drawn !== undefined) {
          if (drawn === shownId) gate?.drawn()
          return true
        }
        const closing = closeId(command)
        if (closing !== undefined) {
          const closed = closing === shownId ? held.get(closing) : undefined
          if (closed !== undefined && (closed.phase === 'failed' || closed.spec.setup === true)) close()
          return undefined
        }
        const cancelling = cancelId(command)
        if (cancelling !== undefined) {
          const waiting = cancelling === shownId ? held.get(cancelling) : undefined
          // Only the sheet on screen that waits for the Account and was asked to offer Cancel can be cancelled, and only once the guard has run since it began to wait.
          if (waiting === undefined || waiting.phase !== 'waiting' || waiting.onCancel === undefined || gate === null || !coverIsUp(window) || gate.cancel() !== 'answer') return undefined
          waiting.onCancel()
          close()
          return undefined
        }
        const moved = paymentCommandOf(command)
        if (moved !== undefined) {
          reshowFor(moved)
          return undefined
        }
        const paid = paymentPressOf(command)
        const plain = asPress(command)
        const press = plain ?? (paid === undefined ? undefined : { id: paid.id, button: 'confirm' as const })
        const entry = press === undefined || press.id !== shownId ? undefined : held.get(press.id)
        // A setup is answered by Close alone: Reject and Confirm are not buttons of it, whatever the page names.
        if (press === undefined || entry === undefined || gate === null || entry.phase !== 'ask' || entry.spec.setup === true) return undefined
        // Nothing answers before the wash behind the sheet has drawn: the page under it must be dimmed and inert first.
        if (!coverIsUp(window)) return undefined
        // A payment sheet is accepted only with the row it pays, and only for the row main selected and has not dimmed; a sheet of any other kind is not paid by a row.
        if (press.button === 'confirm' && (entry.control === undefined ? paid !== undefined : paid === undefined || !entry.control.payable(paid.route))) return undefined
        if (press.button === 'reject') {
          if (gate.reject() !== 'answer') return undefined
          entry.settle('reject')
          close()
          return undefined
        }
        const outcome = gate.confirm()
        if (outcome === 'first') send({ type: 'again', ms: DOUBLE_PRESS_MS })
        // An ignored press starts the guard over (confirm-gate.ts): the buttons look asleep for as long as they are.
        if (outcome === 'ignored') send({ type: 'arm' })
        if (outcome !== 'answer') return undefined
        // The sheet stays up and says it waits for the Account; whoever asked closes it when the Account has answered.
        strips.end()
        if (paid !== undefined) entry.control?.pay(paid.route)
        setConfirmationPhase(entry.id, 'waiting')
        // The guard starts over for the buttons of the waiting sheet, so the press that confirmed cannot also cancel.
        rearm()
        entry.settle('confirm')
        return undefined
      },

      // A resize or a layout change moves the sheet under the person's pointer: the guard starts over, the panel follows, and the page is told the room the window now leaves it.
      moved: () => {
        rearm()
        placement.moved()
        const room = roomNow()
        if (shownId !== null && room !== undefined) send({ type: 'room', id: shownId, room })
      },

      restacked: placement.restacked,

      closed: (reason) => {
        shownId = null
        gate = null
        strips.end()
        placement.end()
        unwatch()
        unwatch = () => {}
        slotClosed(window, CONFIRM_SHEET_OVERLAY, reason)
      },

      disposed: () => {
        strips.end()
        placement.end()
        unwatch()
        sheets.delete(window)
        for (const entry of [...held.values()]) if (entry.window === window) entry.settle('cancelled')
      }
    }
  }
}

export const confirmSheetOverlay: OverlayDef = {
  name: CONFIRM_SHEET_OVERLAY,
  placement: { kind: 'area', at: 'center', width: SHEET_WIDTH, margin: SHEET_MARGIN },
  surface: 'panel',
  // Focus goes to the sheet so a key typed at the page cannot answer it.
  focus: 'take',
  layer: 'bar',
  question: true,
  // A click elsewhere leaves the sheet open and a tab switch hides it; the ask ends when the tab does.
  closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false },
  keep: 'warm',
  height: SHEET_HEIGHT,
  attach: createConfirmSheet()
}
