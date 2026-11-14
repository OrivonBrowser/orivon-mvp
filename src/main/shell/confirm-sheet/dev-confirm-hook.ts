// Test-only: lets an end-to-end spec put a confirmation to the person in the window in front, which only the wallet
// can do otherwise, and read what was answered. Reachable only from Node code already running in this process
// (Playwright's ElectronApplication.evaluate()), never from a renderer-reachable surface, and absent from an ordinary
// build: same gate and reasoning as ../question/question-test-hook.ts.
import { requestSlot } from '../../overlays/tab-slots.js'
import { LOADING_SCREEN_OVERLAY } from '../../loading-screen/loading-screen-watch.js'
import type { ShellWindow, WindowRegistry } from '../window-registry.js'
import { openConfirmation, type Confirmation } from './ask-confirmation.js'
import { CONFIRM_COVER_OVERLAY } from './confirm-cover-overlay.js'
import { advanceGuardClock, holdGuardClock } from './confirm-sheet-overlay.js'
import { askConfirmationAnchored, type AnchorCaller, type AnchoredAnswer } from './confirm-anchor.js'
import type { ConfirmAnswer, ConfirmSpec, FailureKind } from './confirm-spec.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevConfirmations {
  /** Puts the wash alone over the tab in front of the focused window, or takes it away: the cover's behaviour without a sheet. */
  readonly cover: (on: boolean) => void
  /** Asks the loading screen's cover of the tab in front, or takes it away: another cover arriving while a sheet is up. */
  readonly loading: (on: boolean) => void
  /** Asks `spec` of the tab in front of the focused window (or of the tab with this id); the answer is appended to `results` when the person gives it. Returns the confirmation's number. */
  readonly ask: (spec: ConfirmSpec, tabId?: string) => number
  /** Asks `spec` as a confirmation with no tab; the answer is appended to `anchoredResults`. */
  readonly askAnchored: (spec: ConfirmSpec, caller: AnchorCaller) => void
  /** Says on confirmation `n` that the Account could not sign, or with `kind` `browser` that Orivon refused it. */
  readonly fail: (n: number, reason: string, kind?: FailureKind) => void
  /** Ends confirmation `n`, closing its sheet. */
  readonly finish: (n: number) => void
  /** Holds the clock of every sheet's guard still, or lets it run: a press made while it is held is inside the guard, however long the machine took to make it. Hold before asking, so the guard counts from the hold. Answers whether the clock was held before the call; a clock already held stays where it stands. */
  readonly holdGuard: (held: boolean) => boolean
  /** Moves a held guard clock on by `ms`: the guard runs out, or the gap between two presses is as long, by this and nothing else. */
  readonly advanceGuard: (ms: number) => void
  readonly results: ConfirmAnswer[]
  readonly anchoredResults: AnchoredAnswer[]
}

declare global {
  // Undefined except inside a process this hook was installed in.
  var __orivonDevAskConfirmation: DevConfirmations | undefined
}

export function installConfirmTestHook (windows: Pick<WindowRegistry, 'focused'>): void {
  if (!SEAM_ENABLED) return
  const covers = new Map<ShellWindow, { cancel: () => void }>()
  const loadings = new Map<ShellWindow, { cancel: () => void }>()
  const open: Confirmation[] = []
  const results: ConfirmAnswer[] = []
  const anchoredResults: AnchoredAnswer[] = []
  const front = (): { window: ShellWindow, tabId: string } | undefined => {
    const window = windows.focused()
    const tabId = window?.tabs.getState().activeTabId
    return window === undefined || tabId === null || tabId === undefined ? undefined : { window, tabId }
  }
  globalThis.__orivonDevAskConfirmation = {
    results,
    anchoredResults,
    cover: (on) => {
      const place = front()
      if (place === undefined) return
      covers.get(place.window)?.cancel()
      covers.delete(place.window)
      if (on) covers.set(place.window, requestSlot({ ...place, slot: 'cover', overlay: CONFIRM_COVER_OVERLAY, payload: {}, closed: () => {} }))
    },
    loading: (on) => {
      const place = front()
      if (place === undefined) return
      loadings.get(place.window)?.cancel()
      loadings.delete(place.window)
      if (on) loadings.set(place.window, requestSlot({ ...place, slot: 'cover', overlay: LOADING_SCREEN_OVERLAY, payload: { url: 'ipfs://loading-check' }, closed: () => {} }))
    },
    ask: (spec, tabId) => {
      const place = front()
      if (place === undefined) return -1
      const confirmation = openConfirmation(place.window, tabId ?? place.tabId, spec)
      const n = open.push(confirmation) - 1
      void confirmation.answer.then((answer) => { results.push(answer) }).catch((error: unknown) => { console.error('[confirm-sheet] the test hook\'s confirmation failed:', error) })
      return n
    },
    askAnchored: (spec, caller) => {
      const confirmation = askConfirmationAnchored(spec, caller)
      void confirmation.answer.then((answer) => { anchoredResults.push(answer); confirmation.finish() }).catch((error: unknown) => { console.error('[confirm-sheet] the test hook\'s anchored confirmation failed:', error) })
    },
    fail: (n, reason, kind) => { open[n]?.failed(reason, kind).catch((error: unknown) => { console.error('[confirm-sheet] the test hook\'s failure report failed:', error) }) },
    finish: (n) => { open[n]?.finish() },
    holdGuard: holdGuardClock,
    advanceGuard: advanceGuardClock
  }
}
