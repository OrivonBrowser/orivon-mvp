// A tab's marks in the state the strip draws, and what takes them away: a new document, a dead page, a closed one.
// Also reads the browser's record of clicks and key presses in a tab, which `openDevTools` needs.
import type { WebContents } from 'electron'
import { tabInteraction } from '../site-settings/site-popups.js'
import type { TabInteraction } from '../site-settings/tab-interaction.js'
import type { TabSignal } from '../shell/tab-signals.js'
import { TabMarks } from './marks.js'

export const tabMarks = new TabMarks<WebContents>()

/** How long a click or key press counts as the person's, Chromium's own transient-activation lifetime. */
export const ACTIVATION_MS = 5000

/** When the click or key press each page last used here was made. Kept apart from the pop-up blocker's own use of the same input. */
const used = new WeakMap<WebContents, number>()

/** True once for a click or key press newer than `ACTIVATION_MS`. The pop-up blocker starts the record on every tab. */
export function takeActivation (page: WebContents, input: TabInteraction<WebContents> = tabInteraction, now: number = Date.now()): boolean {
  const { at } = input.read(page)
  if (at === null || used.get(page) === at || now - at > ACTIVATION_MS) return false
  used.set(page, at)
  return true
}

const redraws = new WeakMap<WebContents, () => void>()
let surface: { forget: (page: WebContents) => void, sync: () => void } | undefined

export function connectSurface (next: typeof surface): void {
  surface = next
}

export function redrawTab (page: WebContents): void {
  redraws.get(page)?.()
}

export const marksSignal: TabSignal = {
  name: 'marks',
  wire: ({ wc, shown, record }) => {
    redraws.set(wc, () => { if (shown()) record.host.emitState() })
    const forget = (): void => { surface?.forget(wc) }
    // A new document in the top frame, which a reload is too; a move within the page is not one. Not `did-navigate`,
    // which a tab has as many listeners for as its ceiling allows (`TAB_LISTENER_ROOM`).
    wc.on('did-frame-navigate', (_event, _url, _code, _status, isMainFrame) => { if (isMainFrame) forget() })
    wc.on('render-process-gone', forget)
    wc.once('destroyed', forget)
  },
  state: (_record, wc) => {
    // Every push passes through here, a tab moved to another window or closed included: the taskbar follows.
    surface?.sync()
    const mark = wc === undefined ? undefined : tabMarks.get(wc)
    return {
      ...(mark?.progress === undefined ? {} : { progress: mark.progress }),
      ...(mark?.badge === undefined ? {} : { badge: mark.badge })
    }
  }
}
