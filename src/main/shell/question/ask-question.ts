// The one way the browser asks the person a question: `askQuestion(target,
// spec)` resolves with the button they pressed, in the shape of Electron's
// message box so a call site swaps one call for the other. The question is
// drawn in the tab's own window, under the address pill, and belongs to that
// tab: a question for a background tab waits for its tab, a tab switch hides
// it, and a closed tab, an abort or a new page answers it as a cancel.
// This is the one file outside the file pickers that may open a native box,
// and only when no shell window exists to draw in, and never for a page's own
// dialog: that is answered as a cancel.
import { dialog, type MessageBoxOptions } from 'electron'
import { childHostOrigin } from '../../children/built-hosts.js'
import { crossingAnchor, promptAnchor } from '../actions/prompt-anchor.js'
import { requestSlot } from '../../overlays/tab-slots.js'
import { isWidgetPage } from '../../newtab/widget-pages.js'
import type { ShellWindow, WindowRegistry } from '../window-registry.js'
import { isHeldPage } from '../page-window/held-pages.js'
import { QUESTION_OVERLAY, QUESTION_SHEET_OVERLAY, holdQuestion, releaseQuestion, updateQuestion } from './question-overlay.js'
import { changedSpec, isPageKind, needsToolbar, normaliseSpec, type QuestionChange, type QuestionResult, type QuestionSpec } from './question-spec.js'
import { onDocumentReplaced, type Emitter } from '../../../broker/transport/page-leaving.js'

/** Where a question goes. A tab's contents resolves to its tab, and a child host's to a tab of its site; a tab's own window and id say so directly; neither means the tab in front in the window the person is using. */
export interface QuestionTarget {
  readonly contents?: object | undefined
  readonly window?: ShellWindow | undefined
  readonly tabId?: string | undefined
}

export interface AskOptions {
  /** Aborting answers the question as a cancel, shown or not. */
  readonly signal?: AbortSignal | undefined
  /** A new page in the tab ends the question: it was about the page that asked. */
  readonly endOnNavigation?: boolean | undefined
  /** Called each time the page reports the question drawn, so it is on screen. A question that ends first (no toolbar in time, tab or window gone, queue full, closed while the panel still loads) never calls it, and its cancel looks like an Escape. */
  readonly onShown?: (() => void) | undefined
  /** What the question's link does when the person presses it; the question stays open. Without it the link is not drawn. */
  readonly onLink?: (() => void) | undefined
  /**
   * Called once with `change`, the way to change the words, the list and the switch of the question while it is open (`QuestionChange`); it returns what stops following. `change` says
   * whether the open question took the change: false once the question was answered or ended, so an asker that settles an answer against what it last changed it to is
   * never settling against a question the person did not see. Left out, the question is as it was asked.
   */
  readonly follow?: ((change: (next: QuestionChange) => boolean) => () => void) | undefined
}

export type AskQuestion = (target: QuestionTarget, spec: QuestionSpec, options?: AskOptions) => Promise<QuestionResult>

/** How long a consent question waits for the toolbar to be in view before it gives up as a cancel. */
const TOOLBAR_WAIT_MS = 5000
const TOOLBAR_POLL_MS = 50

export interface AskQuestionDeps {
  windows: Pick<WindowRegistry, 'findTab' | 'focused' | 'liveTabsOn'>
  /** A kiosk has no toolbar for a question to hang from: it is drawn in the centre instead. */
  kiosk: boolean
  /** Answers when no shell window exists. */
  native?: (spec: QuestionSpec) => Promise<QuestionResult>
}

/** A message box for a question asked before any window exists. */
async function nativeBox (spec: QuestionSpec): Promise<QuestionResult> {
  // A box has no way to say whose dialog it is and no text box for a prompt, so a page is never answered through one.
  if (isPageKind(spec.kind)) return { response: spec.cancelId, checkboxChecked: false }
  const options: MessageBoxOptions = {
    type: spec.warning === true ? 'warning' : 'question',
    buttons: [...spec.buttons],
    defaultId: spec.cancelId,
    cancelId: spec.cancelId,
    noLink: true,
    message: spec.message,
    ...(spec.title === undefined ? {} : { title: spec.title }),
    ...(spec.detail === undefined ? {} : { detail: spec.detail }),
    ...(spec.checkboxLabel === undefined ? {} : { checkboxLabel: spec.checkboxLabel })
  }
  const { response, checkboxChecked } = await dialog.showMessageBox(options)
  return { response, checkboxChecked }
}

const isDestroyed = (contents: object): boolean => typeof (contents as { isDestroyed?: unknown }).isDestroyed === 'function' && (contents as { isDestroyed: () => boolean }).isDestroyed()

type NavigableContents = Emitter & {
  once: (event: 'destroyed', listener: () => void) => unknown
  removeListener: (event: 'destroyed', listener: () => void) => unknown
}

export function createAskQuestion (deps: AskQuestionDeps): AskQuestion {
  const nativeAnswer = deps.native ?? nativeBox
  const native = async (spec: QuestionSpec): Promise<QuestionResult> =>
    isPageKind(spec.kind) ? { response: spec.cancelId, checkboxChecked: false } : await nativeAnswer(spec)

  function resolveTab (target: QuestionTarget): { window: ShellWindow, tabId: string } | undefined | 'gone' {
    if (target.window !== undefined && target.tabId !== undefined) return { window: target.window, tabId: target.tabId }
    if (target.contents !== undefined) {
      // A page held for a window it has not been allowed yet asks nothing (../page-window/held-guard.ts).
      // A widget's page is in no tab: drawn over the tab in front, its question would read as that tab's own.
      if (isDestroyed(target.contents) || isWidgetPage(target.contents) || isHeldPage(target.contents)) return 'gone'
      const found = deps.windows.findTab(target.contents as never)
      if (found !== null) return found
      // An app's child host is in no tab: its question is its site's, so it is never drawn over another one.
      const origin = childHostOrigin(target.contents)
      if (origin !== undefined) {
        const tab = deps.windows.liveTabsOn(origin)[0]
        return (tab === undefined ? null : deps.windows.findTab(tab)) ?? 'gone'
      }
    }
    const focused = deps.windows.focused()
    const tabId = focused?.tabs.getState().activeTabId
    return focused === undefined || tabId === null || tabId === undefined ? undefined : { window: focused, tabId }
  }

  /** The tab's window was closed, or the tab was: nothing is left to draw the question in, and a tab slot would hold it for a tab that never comes back. */
  function placeGone (place: { window: ShellWindow, tabId: string }): boolean {
    if (place.window.window.isDestroyed()) return true
    return !place.window.tabs.getState().tabs.some((tab) => tab.id === place.tabId)
  }

  /** The chrome has reported where the address pill is and shows it; a page holding the whole screen is asked to let go first. Resolves false at the timeout, or when the question was ended meanwhile. */
  async function toolbarInView (window: ShellWindow, tabId: string, ended: () => boolean): Promise<boolean> {
    const inView = (): boolean => promptAnchor(window) !== undefined && window.chrome.getVisible()
    if (inView()) return true
    if (!window.chrome.getVisible()) window.tabs.exitHtmlFullscreen(tabId)
    for (let waited = 0; waited < TOOLBAR_WAIT_MS; waited += TOOLBAR_POLL_MS) {
      await new Promise<void>((resolve) => { setTimeout(resolve, TOOLBAR_POLL_MS) })
      if (ended()) return false
      if (inView()) return true
    }
    return false
  }

  return async (target, rawSpec, options = {}) => {
    // A link nothing answers is not drawn.
    const { link: _unanswered, ...withoutLink } = rawSpec
    const asked = options.onLink === undefined ? withoutLink : rawSpec
    let spec = normaliseSpec(asked)
    const cancel: QuestionResult = { response: spec.cancelId, checkboxChecked: false }
    const place = resolveTab(target)
    if (place === 'gone' || options.signal?.aborted === true) return cancel
    if (place === undefined) return await native(spec)

    return await new Promise<QuestionResult>((resolve) => {
      let settled = false
      let handle: { cancel: () => void } | undefined
      let id: string | undefined
      let stopFollowing: (() => void) | undefined
      const contents = target.contents as NavigableContents | undefined
      const watching = options.endOnNavigation === true && contents !== undefined && typeof contents.once === 'function'
      function settle (result: QuestionResult): void {
        if (settled) return
        settled = true
        stopFollowing?.()
        if (id !== undefined) releaseQuestion(id)
        options.signal?.removeEventListener('abort', onEnd)
        stopWatching?.()
        resolve(result)
      }
      let stopWatching: (() => void) | undefined
      function onEnd (): void {
        handle?.cancel()
        settle(cancel)
      }
      options.signal?.addEventListener('abort', onEnd, { once: true })
      // What the asker changes before the panel is up is drawn at its show, and what it changes after is drawn again in the panel.
      stopFollowing = options.follow?.((next) => {
        if (settled) return false
        // A switch the question has, from the asker or from an earlier change, is the one the person was shown, so it stays whatever this change says.
        spec = normaliseSpec(changedSpec(spec.checkboxLabel === undefined ? asked : { ...asked, checkboxLabel: spec.checkboxLabel }, next))
        if (id !== undefined) updateQuestion(id, spec)
        return true
      })
      // A new page ends it, and so does the contents going away: a typed address that needs another session replaces the view without a navigation.
      if (watching) {
        const stopReplaced = onDocumentReplaced(contents, onEnd)
        contents.once('destroyed', onEnd)
        stopWatching = () => { stopReplaced(); contents.removeListener('destroyed', onEnd) }
      }

      const kiosk = deps.kiosk
      const show = (): void => {
        if (settled) return
        if (placeGone(place)) { settle(cancel); return }
        id = holdQuestion(place.window, spec, settle, options.onShown, options.onLink)
        handle = requestSlot({
          window: place.window,
          tabId: place.tabId,
          slot: kiosk ? 'center' : 'address',
          overlay: kiosk ? QUESTION_SHEET_OVERLAY : QUESTION_OVERLAY,
          payload: { id },
          anchor: () => crossingAnchor(place.window),
          closed: () => { settle(cancel) }
        })
      }
      // A tab that is not in front waits in its slot until it is, and the toolbar is checked for it then: waiting for the
      // toolbar here would refuse its question while another tab holds the screen.
      const inFront = place.window.tabs.getState().activeTabId === place.tabId
      if (kiosk || !needsToolbar(spec) || !inFront) { show(); return }
      void toolbarInView(place.window, place.tabId, () => settled || placeGone(place)).then((ready) => {
        if (ready) show()
        else settle(cancel)
      }).catch((error: unknown) => { console.error('[shell] toolbar in view failed:', error) })
    })
  }
}

let bound: AskQuestion | undefined

/** What every call site uses. Until the shell binds the real one it is the native box, which is only ever reached before a window exists. */
export const askQuestion: AskQuestion = async (target, spec, options) =>
  bound === undefined ? await nativeBox(normaliseSpec(spec)) : await bound(target, spec, options)

export function bindAskQuestion (ask: AskQuestion | undefined): void {
  bound = ask
}
