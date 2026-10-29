// Test-only: lets an end-to-end spec put a confirmation to the person in the window in front, which only the wallet
// can do otherwise, and read what was answered. Reachable only from Node code already running in this process
// (Playwright's ElectronApplication.evaluate()), never from a renderer-reachable surface, and absent from an ordinary
// build: same gate and reasoning as ../question/question-test-hook.ts.
import { requestSlot } from '../../overlays/tab-slots.js'
import type { ShellWindow, WindowRegistry } from '../window-registry.js'
import { CONFIRM_COVER_OVERLAY } from './confirm-cover-overlay.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevConfirmations {
  /** Puts the wash alone over the tab in front of the focused window, or takes it away: the cover's behaviour without a sheet. */
  readonly cover: (on: boolean) => void
}

declare global {
  // Undefined except inside a process this hook was installed in.
  var __orivonDevAskConfirmation: DevConfirmations | undefined
}

export function installConfirmTestHook (windows: Pick<WindowRegistry, 'focused'>): void {
  if (!SEAM_ENABLED) return
  const covers = new Map<ShellWindow, { cancel: () => void }>()
  globalThis.__orivonDevAskConfirmation = {
    cover: (on) => {
      const window = windows.focused()
      const tabId = window?.tabs.getState().activeTabId
      if (window === undefined || tabId === null || tabId === undefined) return
      covers.get(window)?.cancel()
      covers.delete(window)
      if (on) covers.set(window, requestSlot({ window, tabId, slot: 'cover', overlay: CONFIRM_COVER_OVERLAY, payload: {}, closed: () => {} }))
    }
  }
}
