// The sheet a page's request to install a package is answered by: drawn by the shell under the address bar, so the page cannot style it, move it
// or press it. `askInstallSheet` queues it in the tab's address slot and settles with what the person did. Add answers only after the guard (the
// page's draw and a quiet keyboard), and a package with a High or Severe row needs a second press, as the question panel's Add does.
import { createKeyQuiet } from '../overlays/key-quiet.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { requestSlot, slotClosed } from '../overlays/tab-slots.js'
import { crossingAnchor } from '../shell/actions/prompt-anchor.js'
import type { ShellWindow } from '../shell/window-registry.js'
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

type Command = { readonly type: 'drawn' } | { readonly type: 'answer', readonly answer: 'add' | 'cancel' }

/** Only the two fixed shapes, with no extra keys: anything else is not a command of this overlay. */
function asCommand (command: unknown): Command | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const { type, ...rest } = command as Record<string, unknown>
  const keys = Object.keys(rest).join(',')
  if (type === 'drawn' && keys === '') return { type }
  if (type === 'answer' && keys === 'answer' && (rest['answer'] === 'add' || rest['answer'] === 'cancel')) return { type, answer: rest['answer'] }
  return undefined
}

const tokenOf = (payload: unknown): number | undefined => {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { token } = payload as { token?: unknown }
  return typeof token === 'number' ? token : undefined
}

export function createInstallSheet ({ window, close, send }: OverlayWindow, now: () => number = Date.now): OverlayHandler {
  let shown: Pending | undefined
  // The guard counts from the page drawing the sheet, never from the show: the page loads cold, so the show can come long before anything is on screen.
  let drawnAt: number | null = null
  let armed = false
  const keys = createKeyQuiet(now)
  return {
    key: keys.onKey,
    show: (payload): SheetView | undefined => {
      const token = tokenOf(payload)
      const entry = token === undefined ? undefined : pending.get(token)
      shown = entry
      drawnAt = null
      armed = false
      keys.reset()
      return entry?.view
    },
    request: (command) => {
      const asked = asCommand(command)
      if (asked === undefined || shown === undefined) return undefined
      if (asked.type === 'drawn') {
        drawnAt ??= now()
        return true
      }
      if (asked.answer === 'cancel') {
        shown.settle('cancel')
        close()
        return undefined
      }
      const guard = shown.view.guardMs
      if (drawnAt === null || now() - drawnAt < guard || keys.quietFor() < guard) return undefined
      if (shown.view.risky && !armed) {
        armed = true
        return { armed: true }
      }
      shown.settle('add')
      close()
      return undefined
    },
    // A resize moves the sheet under the person's pointer: the guard starts over.
    moved: () => {
      if (drawnAt === null) return
      drawnAt = now()
      armed = false
      send({ type: 'arm' })
    },
    closed: (reason) => {
      const was = shown
      shown = undefined
      drawnAt = null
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
  // A click elsewhere leaves the sheet open and a tab switch hides it; a new document ends the ask in the host.
  closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false },
  keep: 'fresh',
  height: { initial: 320, min: 200, max: 560 },
  attach: (win) => createInstallSheet(win)
}
