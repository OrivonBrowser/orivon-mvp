// The chooser sheet: a titled list of rows and one primary button, for any question with a short list of answers.
// The page sends back the id of a row main offered, or a cancel, for the question main named when it showed the sheet.
// A choice counts only once the sheet has been on screen, and the keyboard quiet, for `CHOOSE_GUARD_MS`: a page opens
// the sheet on a press of its own, and the presses after it were meant for the page.
import { createKeyQuiet } from '../overlays/key-quiet.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { slotClosed } from '../overlays/tab-slots.js'
import { CHOOSER_OVERLAY } from './auth-names.js'
import { choosers } from './chooser-store.js'
import type { ChooserStore, ChooserView } from './chooser-store.js'

const SHEET_WIDTH = 440
/** How long after the page draws the sheet, and after the last key, a choice is taken: as long as the permission prompts wait. */
export const CHOOSE_GUARD_MS = 500

type Command = { type: 'choose', id: string, item: string } | { type: 'cancel', id: string } | { type: 'drawn', id: string }

function asCommand (command: unknown): Command | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const { type, id, item, ...rest } = command as Record<string, unknown>
  if (Object.keys(rest).length > 0 || typeof id !== 'string') return undefined
  if ((type === 'cancel' || type === 'drawn') && item === undefined) return { type, id }
  return type === 'choose' && typeof item === 'string' ? { type, id, item } : undefined
}

function asId (payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { id } = payload as { id?: unknown }
  return typeof id === 'string' ? id : undefined
}

export function chooserOverlayFor (store: ChooserStore, now: () => number = Date.now): OverlayDef {
  return {
    name: CHOOSER_OVERLAY,
    placement: { kind: 'area', at: 'center', width: SHEET_WIDTH },
    surface: 'panel',
    focus: 'take',
    layer: 'bar',
    question: true,
    closeOn: { blur: false, tabSwitch: true, navigation: true, layout: false },
    keep: 'fresh',
    height: { min: 200, max: 460 },
    attach: ({ window, close }: OverlayWindow): OverlayHandler => {
      let shownId: string | null = null
      // Counted from the page drawing the sheet, never from the show: the page loads cold.
      let drawnAt: number | null = null
      // Latched once it first holds, so the arrows and Enter of a person who has read the sheet are not made to wait again.
      let ready = false
      const keys = createKeyQuiet(now)
      const isReady = (): boolean => {
        ready ||= drawnAt !== null && now() - drawnAt >= CHOOSE_GUARD_MS && keys.quietFor() >= CHOOSE_GUARD_MS
        return ready
      }
      const current = (id: string): { view: ChooserView } | undefined => {
        const question = store.get(id)
        return question !== undefined && question.owner === window && window.tabs.getState().activeTabId === question.tabId ? question : undefined
      }
      return {
        key: (key) => {
          isReady()
          return keys.onKey(key)
        },
        show: (payload): (ChooserView & { guardMs: number }) | undefined => {
          const id = asId(payload)
          const question = id === undefined ? undefined : current(id)
          shownId = question === undefined || id === undefined ? null : id
          drawnAt = null
          ready = false
          keys.reset()
          return question === undefined ? undefined : { ...question.view, guardMs: CHOOSE_GUARD_MS }
        },
        request: (command) => {
          const asked = asCommand(command)
          if (asked === undefined || asked.id !== shownId || current(asked.id) === undefined) return undefined
          if (asked.type === 'drawn') {
            drawnAt ??= now()
            return true
          }
          if (asked.type === 'cancel') {
            store.resolve(asked.id, null)
            close()
          } else if (isReady() && store.resolve(asked.id, asked.item)) {
            close()
          }
          return undefined
        },
        // The window moved or came back in front: a press may already be on its way, so the wait starts over.
        moved: () => {
          if (drawnAt === null) return
          drawnAt = now()
          ready = false
        },
        closed: (reason) => {
          shownId = null
          slotClosed(window, CHOOSER_OVERLAY, reason)
        }
      }
    }
  }
}

export const chooserOverlay = chooserOverlayFor(choosers)
