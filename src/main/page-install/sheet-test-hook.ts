// Test-only: lets an end-to-end spec put an install sheet to the person in the window in front with any view, which only a real request can do
// otherwise (a provider's warning needs a tab on the offering site), and read what was answered. Reachable only from Node code already running in
// this process (Playwright's ElectronApplication.evaluate()), never from a renderer-reachable surface, and absent from an ordinary build: same
// gate and reasoning as ../shell/question/question-test-hook.ts.
import type { WindowRegistry } from '../shell/window-registry.js'
import { askInstallSheet } from './install-sheet-overlay.js'
import type { SheetAnswer } from './install-sheet-overlay.js'
import type { SheetView } from './sheet-view.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevInstallSheets {
  /** Shows `view` in the tab in front of the focused window; the person's answer is appended to `answers`. */
  readonly ask: (view: SheetView) => void
  readonly answers: SheetAnswer[]
}

declare global {
  // Undefined except inside a process this hook was installed in.
  var __orivonDevAskInstallSheet: DevInstallSheets | undefined
}

export function installSheetTestHook (windows: Pick<WindowRegistry, 'focused'>): void {
  if (!SEAM_ENABLED) return
  const answers: SheetAnswer[] = []
  globalThis.__orivonDevAskInstallSheet = {
    answers,
    ask: (view) => {
      const window = windows.focused()
      const tabId = window?.tabs.getState().activeTabId
      if (window === undefined || tabId === null || tabId === undefined) return
      void askInstallSheet(window, tabId, view, new AbortController().signal).then((answer) => { answers.push(answer) }).catch((error: unknown) => { console.error('[install-sheet-test-hook] the sheet could not be asked:', error) })
    }
  }
}
