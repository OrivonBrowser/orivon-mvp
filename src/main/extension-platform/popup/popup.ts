// The page that opens under an extension's button: a view in the person's window, never a window of its own. It
// belongs to that window and to the moment: it closes when the person turns to anything else.
import { nativeTheme, WebContentsView } from 'electron'
import type { WebContents } from 'electron'
import type { ExtensionPopup, PopupHost, PopupRequest } from '../types.js'
import { appFocused, judgeBlur, judgeReclaim, onNextAppFocus, pagesIn } from './popup-focus.js'
import { guardNavigation, type NavigationGuard } from './popup-navigation-guard.js'
import { clampSize, MEASURE_ATTEMPTS, MEASURE_DELAY_MS, MEASURE_SCRIPT, measuredSize, POPUP_SMALLEST, POPUP_UNMEASURED, type PopupSize } from './popup-size.js'

const HANDOVER_MS = 500
const RADIUS = 8
const PARENT_CLOSERS = ['closed', 'move', 'resize', 'minimize'] as const

type ParentEvents = Record<'on' | 'removeListener', (event: string, listener: () => void) => void>

function guarded (what: string, run: () => void): void {
  try {
    run()
  } catch (error) {
    console.error(`[extensions] a popup could not ${what}:`, error)
  }
}

class Popup implements ExtensionPopup {
  readonly extensionId: string
  readonly webContents: WebContents
  readonly #request: PopupRequest
  readonly #host: PopupHost
  readonly #view: WebContentsView
  readonly #closedListeners: Array<() => void> = []
  #closed = false
  #mounted = false
  #size: PopupSize | undefined
  #sized = false
  #blurred = false
  #guard: NavigationGuard | undefined
  #measureTimer: NodeJS.Timeout | undefined
  #handoverTimer: NodeJS.Timeout | undefined
  #stopWaiting: (() => void) | undefined

  constructor (request: PopupRequest) {
    this.#request = request
    this.#host = request.popupHost
    this.extensionId = request.extensionId
    this.#view = new WebContentsView({
      webPreferences: {
        session: request.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        enablePreferredSizeMode: true,
        disableDialogs: true
      }
    })
    this.webContents = this.#view.webContents
    this.#view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#202124' : '#ffffff')
    this.#view.setBorderRadius(RADIUS)
    this.#listen()
  }

  get parent (): PopupRequest['parent'] | undefined {
    return this.#closed ? undefined : this.#request.parent
  }

  readonly isDestroyed = (): boolean => this.#closed

  readonly onClosed = (listener: () => void): void => {
    if (this.#closed) guarded('tell that it closed', listener)
    else this.#closedListeners.push(listener)
  }

  readonly destroy = (): void => {
    if (this.#closed) return
    this.#closed = true
    clearTimeout(this.#measureTimer)
    clearTimeout(this.#handoverTimer)
    this.#stopWaiting?.()
    this.#guard?.dispose()
    const parent = this.#request.parent
    guarded('leave its window', () => {
      for (const name of PARENT_CLOSERS) (parent as unknown as ParentEvents).removeListener(name, this.#closeSoon)
    })
    const page = this.webContents
    if (!page.isDestroyed()) {
      page.removeListener('blur', this.#onBlur)
      page.removeListener('devtools-closed', this.#onBlur)
      page.removeListener('before-input-event', this.#onKey)
      page.removeListener('preferred-size-changed', this.#onPreferredSize)
      page.removeListener('render-process-gone', this.#closeSoon)
      page.removeListener('destroyed', this.#closeSoon)
      if (page.isDevToolsOpened()) page.closeDevTools()
    }
    // Also for a window that says it is destroyed: the shell keeps its own note of the view.
    if (this.#mounted) guarded('be taken from its window', () => { this.#host.unmount(parent, this.#view) })
    // Closing a crashed page hangs, and Chromium then ends the process.
    if (!page.isDestroyed() && !page.isCrashed()) page.close()
    for (const listener of this.#closedListeners.splice(0)) guarded('tell that it closed', listener)
  }

  /** Loads the page, then shows it. */
  async start (): Promise<void> {
    if (!this.#usable()) return
    try {
      await this.webContents.loadURL(this.#request.url)
    } catch (error) {
      if (this.#usable()) console.error(`[extensions] the popup of ${this.extensionId} did not load:`, error)
    }
    if (!this.#usable()) return
    this.#size ??= POPUP_SMALLEST
    this.#place()
    if (!this.#mounted) this.#show()
    else if (!this.#blurred) this.#focus()
    if (!this.#sized) this.#measureLater(1)
  }

  // Taking a view away from inside one of its window's native calls ends the process, so a close waits a turn.
  readonly #closeSoon = (): void => {
    setImmediate(this.destroy)
  }

  #parentGone (): boolean {
    return this.#request.parent.isDestroyed()
  }

  #usable (): boolean {
    return !this.#closed && !this.#parentGone() && !this.webContents.isDestroyed()
  }

  #listen (): void {
    const page = this.webContents
    page.on('blur', this.#onBlur)
    page.on('devtools-closed', this.#onBlur)
    page.on('before-input-event', this.#onKey)
    page.on('preferred-size-changed', this.#onPreferredSize)
    page.on('render-process-gone', this.#closeSoon)
    page.on('destroyed', this.#closeSoon)

    const parent = this.#request.parent
    if (parent.isDestroyed()) { this.#closeSoon(); return }
    for (const name of PARENT_CLOSERS) (parent as unknown as ParentEvents).on(name, this.#closeSoon)
    guarded('watch the page under it', () => {
      const under = this.#host.navigationInFlight?.(parent)
      if (under === undefined || under.isDestroyed()) return
      this.#guard = guardNavigation(under, pagesIn(parent.contentView, page), {
        settled: () => { guarded('take the keyboard back', () => { if (this.#usable() && !page.isFocused()) this.#reclaim() }) },
        clickedAway: this.#closeSoon
      })
    })
  }

  readonly #onKey = (_event: unknown, input: { type: string, key: string }): void => {
    if (input.type === 'keyDown' && input.key === 'Escape') this.#closeSoon()
  }

  readonly #onBlur = (): void => {
    if (this.#closed || this.webContents.isDestroyed()) return
    this.#blurred = true
    guarded('lose the keyboard', () => {
      const verdict = judgeBlur({
        parentGone: () => this.#parentGone(),
        keptByHost: () => this.#host.keepOpenOnBlur?.({ extensionId: this.extensionId, parent: this.#request.parent }) === true,
        devToolsOpen: () => this.webContents.isDevToolsOpened(),
        navigationAbsorbs: () => this.#guard?.absorb() === true,
        appFocused
      })
      if (verdict === 'close') this.#closeSoon()
      else if (verdict === 'reclaim') this.#reclaimLater()
      else if (verdict === 'wait') this.#waitForApp()
    })
  }

  #reclaimLater (): void {
    if (this.#handoverTimer !== undefined) return
    this.#handoverTimer = setTimeout(() => {
      this.#handoverTimer = undefined
      if (this.#closed || this.webContents.isDestroyed() || this.webContents.isFocused()) return
      guarded('take the keyboard back', () => { this.#reclaim() })
    }, this.#host.focusHandoverMs ?? HANDOVER_MS)
  }

  #reclaim (): void {
    const verdict = judgeReclaim({
      parentGone: () => this.#parentGone(),
      parentFocused: () => this.#request.parent.isFocused(),
      appFocused
    })
    if (verdict === 'focus') this.webContents.focus()
    else if (verdict === 'close') this.#closeSoon()
    else this.#waitForApp()
  }

  /**
   * The next focus inside the browser says whether the person came back to the popup. One that never had the keyboard
   * is `keptByItsWindow`: turning to that window is how the person gets to it.
   */
  #waitForApp ({ keptByItsWindow = false } = {}): void {
    if (this.#stopWaiting !== undefined || this.#parentGone()) return
    this.#stopWaiting = onNextAppFocus(pagesIn(this.#request.parent.contentView, this.webContents), () => {
      this.#stopWaiting = undefined
      setImmediate(() => {
        if (this.#closed || (!this.webContents.isDestroyed() && this.webContents.isFocused())) return
        if (keptByItsWindow && this.#usable() && this.#request.parent.isFocused()) this.webContents.focus()
        else this.destroy()
      })
    })
  }

  readonly #onPreferredSize = (_event: unknown, preferred: { width: number, height: number }): void => {
    if (!this.#usable()) return
    this.#sized = true
    clearTimeout(this.#measureTimer)
    this.#size = clampSize(preferred)
    this.#place()
    if (!this.#mounted) this.#show()
  }

  #place (): void {
    const size = this.#size
    if (size === undefined || !this.#usable()) return
    const { parent, anchorRect, alignment } = this.#request
    guarded('be placed', () => { this.#host.place(parent, this.#view, { anchorRect, alignment, size }) })
  }

  #show (): void {
    if (!this.#usable()) return
    // Noted first: a shell that fails part-way may already hold the view, and the close must take it out.
    this.#mounted = true
    try {
      this.#host.mount(this.#request.parent, this.#view)
    } catch (error) {
      console.error('[extensions] a popup could not be shown:', error)
      this.#closeSoon()
      return
    }
    guarded('take the keyboard', () => { this.#focus() })
  }

  /** A page that never had the keyboard never says it lost it, so it gets it, unless another window of the browser has it. */
  #focus (): void {
    if (!this.#usable()) return
    if (!this.#request.parent.isFocused() && appFocused()) this.#waitForApp({ keptByItsWindow: true })
    else this.webContents.focus()
  }

  #measureLater (attempt: number): void {
    this.#measureTimer = setTimeout(() => {
      if (this.#sized || !this.#usable()) return
      if (attempt < MEASURE_ATTEMPTS) this.#measureLater(attempt + 1)
      this.#measure(attempt === 1).catch((error: unknown) => { console.error('[extensions] could not size a popup:', error) })
    }, MEASURE_DELAY_MS)
  }

  async #measure (first: boolean): Promise<void> {
    let size: PopupSize | undefined
    try {
      size = measuredSize(await this.webContents.executeJavaScript(MEASURE_SCRIPT))
    } catch {
      size = undefined
    }
    if (this.#sized || !this.#usable()) return
    if (size === undefined && !first) return
    this.#size = size ?? POPUP_UNMEASURED
    this.#place()
  }
}

/** Makes the popup and starts its page. `created` runs in between: the page exists and has loaded nothing. */
export function createPopup (request: PopupRequest, created: (popup: ExtensionPopup) => void): ExtensionPopup {
  const popup = new Popup(request)
  try {
    created(popup)
  } catch (error) {
    // The page would run without what the browser was about to put on it.
    popup.destroy()
    throw error
  }
  void popup.start().catch((error: unknown) => { console.error('[extensions] a popup did not start:', error) })
  return popup
}
