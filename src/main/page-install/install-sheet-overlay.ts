// The sheet a page's request to install a package is answered by: drawn by the shell under the address bar, so the page cannot style it, move it
// or press it. `askInstallSheet` queues it in the tab's address slot and settles with what the person did. Add answers only after the guard (the
// page's draw, a quiet keyboard and no press since), once the pointer or the focus has arrived on it, and a package with a High or Severe row, or a
// provider's warning, needs a second press, as the question panel's Add does.
import { createKeyQuiet } from '../overlays/key-quiet.js'
import { createPressGate } from '../overlays/press-gate.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { requestSlot, slotClosed } from '../overlays/tab-slots.js'
import { crossingAnchor } from '../shell/actions/prompt-anchor.js'
import { DOUBLE_PRESS_MS } from '../shell/question/question-spec.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { ADD_GUARD_MS } from './sheet-view.js'
import type { SheetView } from './sheet-view.js'

export const INSTALL_SHEET_OVERLAY = 'install-sheet'

const SHEET_WIDTH = 420

/** `add` is a press of Add or Update after the guard; `cancel` a press of Cancel; `dismiss` is Escape or a way out the person chose; `gone` is the page or the tab ending the ask, which is not the person's answer. */
export type SheetAnswer = 'add' | 'cancel' | 'dismiss' | 'gone'

interface Pending {
  readonly window: ShellWindow
  readonly view: SheetView
  readonly settle: (answer: SheetAnswer) => void
}

const pending = new Map<number, Pending>()
let nextToken = 1

/** Why an ask ended that was not the person's: the tab, the window or the queue. */
const THEIRS = new Set(['tab-closed', 'window-closed', 'queue-full', 'navigation'])

/** Shows `view` in `tabId` of `window` and resolves with what the person did. An abort of `signal` takes the sheet away and answers `gone`. */
export async function askInstallSheet (window: ShellWindow, tabId: string, view: SheetView, signal: AbortSignal): Promise<SheetAnswer> {
  const token = nextToken++
  return await new Promise<SheetAnswer>((resolve) => {
    let answered = false
    let handle: { cancel: () => void } | undefined
    const settle = (answer: SheetAnswer): void => {
      if (answered) return
      answered = true
      pending.delete(token)
      signal.removeEventListener('abort', onAbort)
      resolve(answer)
    }
    const onAbort = (): void => {
      handle?.cancel()
      settle('gone')
    }
    pending.set(token, { window, view, settle })
    handle = requestSlot({
      window,
      tabId,
      slot: 'address',
      overlay: INSTALL_SHEET_OVERLAY,
      payload: { token },
      anchor: () => crossingAnchor(window),
      closed: (reason) => { settle(THEIRS.has(reason) ? 'gone' : 'dismiss') }
    })
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
}

type Command =
  | { readonly type: 'drawn' }
  | { readonly type: 'enter' }
  | { readonly type: 'leave' }
  | { readonly type: 'press', readonly detail: number }
  | { readonly type: 'answer', readonly answer: 'cancel' }
  | { readonly type: 'answer', readonly answer: 'add', readonly detail: number }

/** The most a click count may be to be a count: the platform's own never comes near it. */
const MAX_DETAIL = 100

const isDetail = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_DETAIL

/** Only the fixed shapes, with no extra keys: anything else is not a command of this overlay. */
function asCommand (command: unknown): Command | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const { type, ...rest } = command as Record<string, unknown>
  const keys = Object.keys(rest).sort().join(',')
  if ((type === 'drawn' || type === 'enter' || type === 'leave') && keys === '') return { type }
  if (type === 'press' && keys === 'detail' && isDetail(rest['detail'])) return { type, detail: rest['detail'] }
  if (type !== 'answer') return undefined
  if (rest['answer'] === 'cancel' && keys === 'answer') return { type, answer: 'cancel' }
  if (rest['answer'] === 'add' && keys === 'answer,detail' && isDetail(rest['detail'])) return { type, answer: 'add', detail: rest['detail'] }
  return undefined
}

const tokenOf = (payload: unknown): number | undefined => {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { token } = payload as { token?: unknown }
  return typeof token === 'number' ? token : undefined
}

export function createInstallSheet ({ window, close, send }: OverlayWindow, now: () => number = Date.now): OverlayHandler {
  let shown: Pending | undefined
  // The guard runs from the last of: the page drawing the sheet (never the show: the page loads cold), a press that came before Add was armed, and the sheet
  // moving under the pointer. The press that restarts it is how a person who clicks as fast as they can ends up with nothing: it never ends while they click.
  let guardFrom: number | null = null
  const keys = createKeyQuiet(now)
  // Add answers only once the pointer or the focus has arrived on it after the guard, and, with a High or Severe row, on its second press.
  const presses = createPressGate<'add'>(now, DOUBLE_PRESS_MS, ADD_GUARD_MS)
  const over = (): boolean => guardFrom !== null && shown !== undefined && now() - guardFrom >= shown.view.guardMs
  const restart = (): void => {
    guardFrom = now()
    presses.disarm()
    send({ type: 'arm' })
  }
  return {
    key: (key) => {
      // Enter and Space press the focused button; any other key leaves an arrival and a first press behind.
      if (key.key !== 'Enter' && key.key !== ' ') presses.disarm()
      return keys.onKey(key)
    },
    show: (payload): SheetView | undefined => {
      const token = tokenOf(payload)
      const entry = token === undefined ? undefined : pending.get(token)
      shown = entry
      guardFrom = null
      presses.disarm()
      keys.reset()
      return entry?.view
    },
    request: (command) => {
      const asked = asCommand(command)
      if (asked === undefined || shown === undefined) return undefined
      if (asked.type === 'drawn') {
        guardFrom ??= now()
        return true
      }
      if (asked.type === 'enter' || asked.type === 'leave') {
        // An arrival inside the guard arms nothing: a pointer that was on Add as the sheet appeared has to leave and arrive again.
        if (asked.type === 'leave') presses.leave('add')
        else if (over()) presses.arrive('add')
        return true
      }
      if (asked.type === 'press') {
        // A double click is one intention and its second press is not a new one; any other press before Add is armed starts the guard over.
        if (asked.detail <= 1 && guardFrom !== null && !(over() && presses.isArmed('add'))) restart()
        return true
      }
      if (asked.answer === 'cancel') {
        shown.settle('cancel')
        close()
        return undefined
      }
      if (asked.detail > 1 || guardFrom === null) return undefined
      if (!over() || !presses.isArmed('add')) {
        const waited = over()
        restart()
        if (waited) send({ type: 'hint' })
        return undefined
      }
      if (keys.quietFor() < shown.view.guardMs) return undefined
      if (shown.view.risky && presses.press('add') === 'first') {
        send({ type: 'pressed', ms: DOUBLE_PRESS_MS })
        return undefined
      }
      shown.settle('add')
      close()
      return undefined
    },
    // A resize moves the sheet under the person's pointer: the guard starts over.
    moved: () => {
      if (guardFrom !== null) restart()
    },
    closed: (reason) => {
      const was = shown
      shown = undefined
      guardFrom = null
      // The slot decides what the close means: a tab switch only hides the sheet, anything else ends it as a dismissal.
      if (was !== undefined) slotClosed(window, INSTALL_SHEET_OVERLAY, reason)
    },
    disposed: () => {
      for (const entry of [...pending.values()]) if (entry.window === window) entry.settle('gone')
    }
  }
}

export const installSheetOverlay: OverlayDef = {
  name: INSTALL_SHEET_OVERLAY,
  placement: { kind: 'anchor', width: SHEET_WIDTH, align: 'left' },
  surface: 'panel',
  // Focus goes to the sheet, so a key typed at the page cannot press a button of it; the page puts it on Cancel.
  focus: 'take',
  layer: 'bar',
  question: true,
  // A click elsewhere leaves the sheet open and a tab switch hides it; a new document ends the ask in the host.
  closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false },
  keep: 'fresh',
  height: { initial: 320, min: 200, max: 560 },
  attach: (win) => createInstallSheet(win)
}
