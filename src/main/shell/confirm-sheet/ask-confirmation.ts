// The one way the browser asks the person to confirm a signature: `askConfirmation(window, tabId, spec)` resolves
// with what the person did. The sheet belongs to one tab: it waits for its tab when the tab is behind, a tab switch
// hides it, and a closed tab, a navigation of the tab (whoever starts it, without waiting for it to commit) or an
// abort ends it as `cancelled`. Every sheet of a tab stands behind one wash, asked when the tab's first sheet is and
// withdrawn after its last, so the page is never undimmed between two sheets and no loading screen can replace it.
// Nothing here signs: the caller acts on `confirm` and on nothing else.
import { requestSlot } from '../../overlays/tab-slots.js'
import type { ShellWindow } from '../window-registry.js'
import { CONFIRM_COVER_OVERLAY } from './confirm-cover-overlay.js'
import { CONFIRM_SHEET_OVERLAY, holdConfirmation, releaseConfirmation, setConfirmationPhase } from './confirm-sheet-overlay.js'
import { cleanConfirmSpec, cleanFailure, type ConfirmAnswer, type ConfirmSpec } from './confirm-spec.js'

export interface ConfirmOptions {
  /** Aborting ends the confirmation as `cancelled`, shown or not: a deadline, a caller that gave up. */
  readonly signal?: AbortSignal | undefined
}

/** What a caller holds while a confirmation lives. */
export interface Confirmation {
  /** What the person did. `confirm` leaves the sheet up, saying it waits for the Account, until `finish` or `failed`. */
  readonly answer: Promise<ConfirmAnswer>
  /** The Account could not sign: the sheet says why, with a Close; resolves when it has closed, however it did. */
  readonly failed: (reason: string) => Promise<void>
  /** The confirmation is over: the sheet closes. Does nothing once it has. */
  readonly finish: () => void
}

/** How long a sheet waits for a page that holds the whole screen to let go before it gives up as cancelled. */
const TOOLBAR_WAIT_MS = 5000
const TOOLBAR_POLL_MS = 50

interface Sheet {
  /** Ends this sheet as cancelled, shown or not. */
  readonly cancel: () => void
}

/** What stands behind a tab's sheets: the wash and the watch on the tab's navigation. */
interface TabHold {
  readonly sheets: Set<Sheet>
  /** True while the wash is being withdrawn by us, so its end is not read as the wash going away under the sheets. */
  withdrawing: boolean
  cover: { cancel: () => void } | undefined
  stopWatching: () => void
}

const holds = new WeakMap<ShellWindow, Map<string, TabHold>>()

const tabIsGone = (window: ShellWindow, tabId: string): boolean =>
  window.window.isDestroyed() || !window.tabs.getState().tabs.some((tab) => tab.id === tabId)

function cancelAll (hold: TabHold): void {
  for (const sheet of [...hold.sheets]) sheet.cancel()
}

/**
 * Calls `onEnd` at the tab's first main-frame navigation to another document, from the page, the address bar or anything
 * else, and when the tab's contents are destroyed: the answer is about the page that asked, and the commit is not
 * waited for. Returns the stop.
 */
function watchNavigation (window: ShellWindow, tabId: string, onEnd: () => void): () => void {
  const contents = window.tabs.liveWebContents(tabId)
  if (contents === undefined) return () => {}
  const onNavigation = (details: { isMainFrame: boolean, isSameDocument: boolean }): void => {
    if (details.isMainFrame && !details.isSameDocument) onEnd()
  }
  contents.on('did-start-navigation', onNavigation)
  contents.once('destroyed', onEnd)
  return () => {
    if (contents.isDestroyed()) return
    contents.removeListener('did-start-navigation', onNavigation)
    contents.removeListener('destroyed', onEnd)
  }
}

function holdFor (window: ShellWindow, tabId: string): TabHold {
  const byTab = holds.get(window) ?? new Map<string, TabHold>()
  holds.set(window, byTab)
  const existing = byTab.get(tabId)
  if (existing !== undefined) return existing
  const hold: TabHold = { sheets: new Set(), withdrawing: false, cover: undefined, stopWatching: () => {} }
  byTab.set(tabId, hold)
  hold.stopWatching = watchNavigation(window, tabId, () => { cancelAll(hold) })
  for (const overlay of [CONFIRM_COVER_OVERLAY, CONFIRM_SHEET_OVERLAY]) {
    try { window.overlays.prewarm(overlay) } catch (error) { console.error('[confirm-sheet] warming an overlay failed:', error) }
  }
  hold.cover = requestSlot({
    window,
    tabId,
    slot: 'cover',
    overlay: CONFIRM_COVER_OVERLAY,
    payload: {},
    holdsCover: true,
    // The wash going while a sheet has no answer (the tab closed, the overlay closed some other way) leaves the page
    // live behind a sheet: every sheet of the tab ends.
    closed: () => { if (!hold.withdrawing) cancelAll(hold) }
  })
  return hold
}

/** A sheet of this tab has ended: when it was the last, the wash is withdrawn and the watch stopped. */
function leave (window: ShellWindow, tabId: string, hold: TabHold, sheet: Sheet): void {
  hold.sheets.delete(sheet)
  if (hold.sheets.size > 0) return
  hold.withdrawing = true
  hold.stopWatching()
  const byTab = holds.get(window)
  if (byTab?.get(tabId) === hold) byTab.delete(tabId)
  hold.cover?.cancel()
}

const refused = (): Confirmation => ({ answer: Promise.resolve('cancelled'), failed: async () => {}, finish: () => {} })

/**
 * Opens a confirmation on `tabId` of `window`. A spec that cannot be cleaned, a tab that is gone, an abort already
 * fired and a page that will not leave fullscreen all answer `cancelled`: nothing is signed without an answered sheet.
 */
export function openConfirmation (window: ShellWindow, tabId: string, rawSpec: ConfirmSpec, options: ConfirmOptions = {}): Confirmation {
  let spec: ConfirmSpec
  try {
    spec = cleanConfirmSpec(rawSpec)
  } catch (error) {
    console.error('[confirm-sheet] a confirmation spec could not be read:', error)
    return refused()
  }
  if (options.signal?.aborted === true || tabIsGone(window, tabId)) return refused()

  let settled = false
  let ended = false
  let started = false
  let id: string | undefined
  let handle: { cancel: () => void } | undefined
  let hold: TabHold | undefined
  let resolveAnswer: (answer: ConfirmAnswer) => void = () => {}
  const answer = new Promise<ConfirmAnswer>((resolve) => { resolveAnswer = resolve })
  const whenEnded: Array<() => void> = []
  // Until start() hands the watch to the tab's hold, a page waiting for fullscreen to end is watched here.
  let stopWaitWatch: () => void = () => {}

  const settle = (result: ConfirmAnswer): void => {
    if (settled) return
    settled = true
    resolveAnswer(result)
  }
  const sheet: Sheet = {
    cancel: () => {
      settle('cancelled')
      if (handle === undefined) end()
      else handle.cancel()
    }
  }
  function end (): void {
    if (ended) return
    ended = true
    stopWaitWatch()
    settle('cancelled')
    if (id !== undefined) releaseConfirmation(id)
    options.signal?.removeEventListener('abort', onAbort)
    if (hold !== undefined) leave(window, tabId, hold, sheet)
    for (const done of whenEnded.splice(0)) done()
  }
  function onAbort (): void { sheet.cancel() }
  options.signal?.addEventListener('abort', onAbort, { once: true })

  function start (): void {
    if (ended) return
    if (tabIsGone(window, tabId)) { end(); return }
    started = true
    stopWaitWatch()
    hold = holdFor(window, tabId)
    hold.sheets.add(sheet)
    id = holdConfirmation(window, spec, settle)
    handle = requestSlot({
      window,
      tabId,
      slot: 'center',
      overlay: CONFIRM_SHEET_OVERLAY,
      payload: { id },
      // Escape rejects. Every other end (tab or window closed, queue full, overlay closed) is a cancel, unless the person answered first.
      closed: (reason) => {
        if (reason === 'escape') settle('reject')
        end()
      }
    })
  }

  // A page that holds the whole screen is asked to let go first, so the sheet is never drawn over a window about to
  // be laid out again under the person's pointer. A tab behind waits in its slot and is looked at when it comes front.
  const inFront = window.tabs.getState().activeTabId === tabId
  if (!inFront || window.chrome.getVisible()) {
    start()
  } else {
    stopWaitWatch = watchNavigation(window, tabId, () => { sheet.cancel() })
    window.tabs.exitHtmlFullscreen(tabId)
    const poll = (waited: number): void => {
      if (ended) return
      if (window.chrome.getVisible()) { start(); return }
      if (waited >= TOOLBAR_WAIT_MS) { sheet.cancel(); return }
      setTimeout(() => { poll(waited + TOOLBAR_POLL_MS) }, TOOLBAR_POLL_MS)
    }
    poll(0)
  }

  return {
    answer,
    failed: async (reason) => {
      if (ended) return
      if (id !== undefined) setConfirmationPhase(id, 'failed', cleanFailure(reason))
      await new Promise<void>((resolve) => { whenEnded.push(resolve) })
    },
    finish: () => {
      if (ended) return
      if (started && handle !== undefined) handle.cancel()
      else end()
    }
  }
}

/** Asks and waits: the sheet closes as soon as the person has answered. For a caller with nothing to do between the answer and the end. */
export async function askConfirmation (window: ShellWindow, tabId: string, spec: ConfirmSpec, options: ConfirmOptions = {}): Promise<ConfirmAnswer> {
  const confirmation = openConfirmation(window, tabId, spec, options)
  const result = await confirmation.answer
  confirmation.finish()
  return result
}
