// The one way the browser asks the person to confirm a signature: `askConfirmation(window, tabId, spec)` resolves
// with what the person did. The sheet belongs to one tab: it waits for its tab when the tab is behind, a tab switch
// hides it, and a closed tab, a navigation of the tab (whoever starts it, without waiting for it to commit) or an
// abort ends it as `cancelled`. Every sheet of a tab stands behind one wash, asked when the tab's first sheet is and
// withdrawn after its last, so the page is never undimmed between two sheets and no loading screen can replace it.
// Nothing here signs: the caller acts on `confirm` and on nothing else.
import type { WebContents } from 'electron'
import { requestSlot } from '../../overlays/tab-slots.js'
import type { ShellWindow } from '../window-registry.js'
import { CONFIRM_COVER_OVERLAY } from './confirm-cover-overlay.js'
import { CONFIRM_SHEET_OVERLAY, holdConfirmation, releaseConfirmation, setConfirmationPhase } from './confirm-sheet-overlay.js'
import { cleanConfirmSpec, cleanFailure, type ConfirmAnswer, type ConfirmSpec, type FailureKind } from './confirm-spec.js'
import type { PaymentControl } from './payment-body.js'

export interface ConfirmOptions {
  /** Aborting ends the confirmation as `cancelled`, shown or not: a deadline, a caller that gave up. */
  readonly signal?: AbortSignal | undefined
  /** Set by main's payments only, on a signature the payment itself asks for: a tab held for a payment lets it through, and it carries the step it is. */
  readonly ofPayment?: true | undefined
  /** The routes of a payment sheet, which are main's: the sheet draws them and a press names a row of them. */
  readonly payment?: PaymentControl | undefined
  /** After Confirm the sheet offers Cancel while the caller works, and `Confirmation.interrupted` tells the caller what ended its wait. */
  readonly cancellable?: true | undefined
}

/** A tab kept for one payment, from the moment its sheet is planned until its last signature is asked. */
export interface PaymentHold {
  readonly release: () => void
  /** Whether the tab started a main-frame navigation to another document since the hold was taken: the page that asked may be gone from it, though the hold is not. */
  readonly navigated: () => boolean
}

export interface PaymentHoldOptions {
  /** The words over the next signature of the payment (`Step 1 of 2: sign the swap`), or none for a payment with one signature. Read each time a signature's sheet opens. */
  readonly stepWords: () => string | undefined
}

interface HeldTab extends PaymentHoldOptions {
  /** The sheets that were asked while the tab was held, in the order they were asked: each starts when the payment ends, and is cancelled when the page leaves. */
  readonly waiting: Array<{ readonly begin: () => void, readonly cancel: () => void }>
  released: boolean
  navigated: boolean
  /** Watches `next` in place of the contents the entry was held on, which the tab no longer shows. */
  readonly moveTo: (next: WebContents) => void
}

/** What a caller holds while a confirmation lives. */
export interface Confirmation {
  /** What the person did. `confirm` leaves the sheet up, saying it waits for the Account, until `finish` or `failed`. */
  readonly answer: Promise<ConfirmAnswer>
  /** The send failed: the sheet says why, with a Close; resolves when it has closed, however it did. With no `kind` it is the Account that could not sign, and the sheet says so ahead of the reason; `browser` is Orivon's own refusal, which the sheet words alone. */
  readonly failed: (reason: string, kind?: FailureKind) => Promise<void>
  /** After Confirm, says one line under the waiting sheet in place of its usual wait words, for what the caller does before it asks the Account. Nothing once the sheet ended; a sheet that cannot say it leaves it out. */
  readonly note?: (words: string) => void
  /** The confirmation is over: the sheet closes. Does nothing once it has. */
  readonly finish: () => void
  /**
   * For a sheet asked `cancellable`, after Confirm: what ended the caller's wait. `cancel` is the person's Cancel on the sheet while the Account works; `gone` is
   * the sheet ending with nobody left to read the answer (its page left, its tab or window closed). Never settles for a sheet the caller finished or failed itself.
   */
  readonly interrupted?: Promise<'cancel' | 'gone'>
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

/** As many sheets as a tab's slot queue holds: more asked during a payment are cancelled, as they would be in the queue. */
const MAX_HELD_BACK = 3

const holds = new WeakMap<ShellWindow, Map<string, TabHold>>()
/** By the tab's web contents, which are the tab wherever it is: a tab moved to another window is held still. */
const heldTabs = new WeakMap<object, HeldTab>()

/** The tab's view was replaced (another session, an app tab): the hold is the tab's, so it goes with it, and the page that asked is gone from it. */
export function moveTabHold (old: WebContents, next: WebContents): void {
  heldTabs.get(old)?.moveTo(next)
}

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

/**
 * Keeps the tab for a payment: from now until `release`, a sheet that is not the payment's own (its routes, or a signature it asks for) is not
 * queued but held back, and is asked when the hold ends. Without it the person who pressed Pay could be shown the page's own request next, and
 * confirm it as the next step of the route. Nothing the page does ends the hold: a navigation to another document cancels the sheets held back (the
 * page that asked them is gone) and a request the page raises afterwards is held back in turn. It ends by itself only when the tab's contents are
 * destroyed, and the sheets held back are then cancelled. Undefined when the tab is gone or already held.
 */
export function holdTabForPayment (window: ShellWindow, tabId: string, options: PaymentHoldOptions): PaymentHold | undefined {
  if (tabIsGone(window, tabId)) return undefined
  const first = window.tabs.liveWebContents(tabId)
  if (first === undefined || heldTabs.has(first)) return undefined
  let contents = first
  const entry: HeldTab = {
    ...options,
    waiting: [],
    released: false,
    navigated: false,
    moveTo: (next) => {
      unwatch()
      heldTabs.delete(contents)
      contents = next
      heldTabs.set(contents, entry)
      watch()
      entry.navigated = true
      cancelWaiting()
    }
  }
  heldTabs.set(contents, entry)
  const cancelWaiting = (): void => {
    for (const waiting of entry.waiting.splice(0)) {
      try { waiting.cancel() } catch (error) { console.error('[confirm-sheet] ending a sheet that waited for a payment failed:', error) }
    }
  }
  const onNavigation = (details: { isMainFrame: boolean, isSameDocument: boolean }): void => {
    if (!details.isMainFrame || details.isSameDocument) return
    entry.navigated = true
    cancelWaiting()
  }
  const end = (act: (waiting: { begin: () => void, cancel: () => void }) => void): void => {
    if (entry.released) return
    entry.released = true
    unwatch()
    if (heldTabs.get(contents) === entry) heldTabs.delete(contents)
    for (const waiting of entry.waiting.splice(0)) {
      try { act(waiting) } catch (error) { console.error('[confirm-sheet] ending a sheet that waited for a payment failed:', error) }
    }
  }
  function onDestroyed (): void { end((waiting) => { waiting.cancel() }) }
  function watch (): void {
    contents.on('did-start-navigation', onNavigation)
    contents.once('destroyed', onDestroyed)
  }
  function unwatch (): void {
    if (contents.isDestroyed()) return
    contents.removeListener('did-start-navigation', onNavigation)
    contents.removeListener('destroyed', onDestroyed)
  }
  watch()
  return { release: () => { end((waiting) => { waiting.begin() }) }, navigated: () => entry.navigated }
}

const refused = (): Confirmation => ({ answer: Promise.resolve('cancelled'), failed: async () => {}, finish: () => {} })

/**
 * Opens a confirmation on `tabId` of `window`. A spec that cannot be cleaned, a tab that is gone, an abort already
 * fired and a page that will not leave fullscreen all answer `cancelled`: nothing is signed without an answered sheet.
 */
export function openConfirmation (window: ShellWindow, tabId: string, rawSpec: ConfirmSpec, options: ConfirmOptions = {}): Confirmation {
  const tabContents = window.tabs.liveWebContents(tabId)
  const heldTab = tabContents === undefined ? undefined : heldTabs.get(tabContents)
  const ofPayment = options.ofPayment === true || options.payment !== undefined
  let spec: ConfirmSpec
  try {
    const words = options.ofPayment === true ? heldTab?.stepWords() : undefined
    spec = cleanConfirmSpec(words === undefined ? rawSpec : { ...rawSpec, step: words })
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
  let resolveInterrupted: (by: 'cancel' | 'gone') => void = () => {}
  const interrupted = new Promise<'cancel' | 'gone'>((resolve) => { resolveInterrupted = resolve })
  /** The caller closed the sheet itself (it finished, or told a failure): its end is not an interruption. */
  let closedByCaller = false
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
    if (!closedByCaller) resolveInterrupted('gone')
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
    id = holdConfirmation(window, spec, settle, options.payment, {
      focusToChrome: ofPayment && heldTab !== undefined,
      ...(options.cancellable === true ? { onCancel: () => { resolveInterrupted('cancel') } } : {})
    })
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
  function begin (): void {
    if (ended) return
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
  }

  // A tab held for a payment shows nothing that is not the payment's: another sheet of the tab waits, out of the slots' queue, until the hold ends.
  if (heldTab === undefined || ofPayment) begin()
  else if (heldTab.waiting.length >= MAX_HELD_BACK) sheet.cancel()
  else heldTab.waiting.push({ begin, cancel: sheet.cancel })

  return {
    answer,
    ...(options.cancellable === true ? { interrupted } : {}),
    failed: async (reason, kind) => {
      if (ended) return
      closedByCaller = true
      if (id !== undefined) setConfirmationPhase(id, 'failed', cleanFailure(reason), undefined, kind)
      await new Promise<void>((resolve) => { whenEnded.push(resolve) })
    },
    note: (words) => {
      if (!ended && id !== undefined) setConfirmationPhase(id, 'waiting', undefined, cleanFailure(words))
    },
    finish: () => {
      if (ended) return
      closedByCaller = true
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
