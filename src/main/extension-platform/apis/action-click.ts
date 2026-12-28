// What a click on an extension's button does, whoever starts it, and the one popup the session may have open.
import type { BaseWindow, Rectangle, WebContents } from 'electron'
import { extensionPolicy } from '../policy.js'
import { createPopup } from '../popup/popup.js'
import type { ExtensionPopup, PlatformCore, TabDetailsSource } from '../types.js'
import { valueFor, type Action } from './action-values.js'

export interface Press {
  readonly extensionId: string
  /** A click of the person: it is recorded as a use of the extension and may be taken by the browser. */
  readonly counted: boolean
  /** The window of the toolbar it came from; undefined when unknown. */
  readonly window: BaseWindow | undefined
  /** Read only when no window is known. */
  readonly tabId: number
  readonly anchorRect: Rectangle
  readonly alignment?: string | undefined
}

export interface Clicks {
  readonly press: (press: Press) => void
  /** Whether the toolbar's window has another session's tab in front. */
  readonly othersInFront: (window: BaseWindow) => boolean
  /** Watches a toolbar's own input, to know a click that began over an open popup. */
  readonly watchToolbar: (toolbar: WebContents) => void
  /** True when the click that just arrived from `toolbar` began over this extension's popup, which it closes. */
  readonly closesPopup: (toolbar: WebContents, extensionId: string) => boolean
  readonly openPopup: () => { readonly popup: ExtensionPopup, readonly tabId: number } | undefined
  readonly popupParentOf: (contents: WebContents) => BaseWindow | undefined
  /** Closes this extension's popup a turn later; it is reported no more from now. */
  readonly closePopupOf: (extensionId: string) => void
}

/** How long a click may take from the moment its button went down. */
const CLICK_MS = 5000

/** The page a popup address names, when it is one of the extension's own. */
export function popupUrl (extensionId: string, value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined
  const base = `chrome-extension://${extensionId}/`
  if (!URL.canParse(value, base)) return undefined
  const url = new URL(value, base)
  return url.protocol === 'chrome-extension:' && url.host === extensionId ? url.href : undefined
}

export function createClicks (core: PlatformCore, details: TabDetailsSource, actionFor: (id: string) => Action | undefined, popupCreated: (popup: ExtensionPopup) => void): Clicks {
  let current: { popup: ExtensionPopup, tabId: number } | undefined
  const parents = new WeakMap<WebContents, BaseWindow>()
  const watched = new WeakSet<WebContents>()
  const downOver = new WeakMap<WebContents, { extensionId: string, at: number }>()

  const openPopup = (): { popup: ExtensionPopup, tabId: number } | undefined => {
    if (current === undefined || current.popup.isDestroyed()) return undefined
    const page = current.popup.webContents as WebContents | undefined
    return page === undefined || page.isDestroyed() ? undefined : current
  }

  /** Closes the popup that is open, and answers whose it was. */
  const closeCurrent = (): string | undefined => {
    const open = current
    current = undefined
    if (open === undefined || open.popup.isDestroyed()) return undefined
    open.popup.destroy()
    return open.popup.extensionId
  }

  const othersInFront = (window: BaseWindow): boolean =>
    core.record.frontTab(window) === undefined && core.host.frontTracked?.(window) === true

  /** The tab and window a press acts on. Throws when there is nothing it may act on. */
  const target = (press: Press): { tab: WebContents | undefined, window: BaseWindow | undefined } => {
    const { window, tabId } = press
    if (window !== undefined && !window.isDestroyed()) {
      if (othersInFront(window)) throw new Error('Unable to get active tab')
      return { tab: core.record.frontTab(window), window }
    }
    const last = core.record.currentWindow()
    const tab = tabId >= 0 ? core.record.tabById(tabId) : last === undefined ? undefined : core.record.frontTab(last)
    if (tab === undefined) throw new Error('Unable to get active tab')
    const own = core.record.windowOf(tab)
    return { tab, window: own === undefined || own.isDestroyed() ? undefined : own }
  }

  const open = (press: Press, url: string, window: BaseWindow, tab: WebContents | undefined): void => {
    const { popupHost } = extensionPolicy()
    // No shell to put it in a window yet.
    if (popupHost === undefined) return
    const tabId = tab?.id ?? -1
    createPopup({
      session: core.session,
      extensionId: press.extensionId,
      url,
      parent: window,
      anchorRect: press.anchorRect,
      alignment: press.alignment,
      popupHost
    }, (popup) => {
      current = { popup, tabId }
      parents.set(popup.webContents, window)
      popup.onClosed(() => { if (current?.popup === popup) current = undefined })
      // A throw closes the popup: it must not load without what the browser puts on it.
      popupCreated(popup)
    })
  }

  const press = (made: Press): void => {
    const { extensionId, counted } = made
    if (closeCurrent() === extensionId) return
    const action = actionFor(extensionId)
    if (action === undefined) return
    const { tab, window } = target(made)
    if (counted) {
      if (tab !== undefined) extensionPolicy().recordInvocation(extensionId, tab)
      if (window !== undefined && extensionPolicy().takesClick(extensionId, tab, window)) return
    }
    const url = popupUrl(extensionId, valueFor(action, 'popup', tab?.id))
    if (url !== undefined) {
      if (window === undefined) throw new Error('Unable to get BrowserWindow from active tab')
      open(made, url, window, tab)
      return
    }
    const extension = core.session.extensions.getExtension(extensionId)
    if (tab !== undefined && extension != null) core.router.send(extensionId, 'browserAction.onClicked', details.asInvoked(extension, tab))
  }

  const watchToolbar = (toolbar: WebContents): void => {
    if (watched.has(toolbar) || toolbar.isDestroyed()) return
    watched.add(toolbar)
    // A press outside the popup takes its focus and closes it before the click arrives, which would open it again.
    toolbar.on('input-event', (_event, input) => {
      try {
        if (input.type === 'keyDown' || input.type === 'rawKeyDown') downOver.delete(toolbar)
        const pressed = input.type === 'touchStart' || (input.type === 'mouseDown' && ((input as { button?: string }).button ?? 'left') === 'left')
        // A tap follows the touch that began it, which may have closed the popup by then: it only ever adds.
        if (!pressed && input.type !== 'gestureTapDown') return
        const shown = openPopup()
        if (shown !== undefined && shown.popup.parent === core.host.windowOf?.(toolbar)) {
          downOver.set(toolbar, { extensionId: shown.popup.extensionId, at: Date.now() })
        } else if (pressed) {
          downOver.delete(toolbar)
        }
      } catch (error) {
        console.error('[extensions] could not read a toolbar\'s input:', error)
      }
    })
  }

  return {
    press,
    othersInFront,
    watchToolbar,
    closesPopup: (toolbar, extensionId) => {
      const down = downOver.get(toolbar)
      downOver.delete(toolbar)
      if (down?.extensionId !== extensionId || Date.now() - down.at > CLICK_MS) return false
      // Another press may have opened a different popup since: only this extension's is closed here.
      if (openPopup()?.popup.extensionId === extensionId) closeCurrent()
      return true
    },
    openPopup,
    popupParentOf: (contents) => {
      const parent = parents.get(contents)
      return parent === undefined || parent.isDestroyed() ? undefined : parent
    },
    closePopupOf: (extensionId) => {
      const open = current
      if (open?.popup.extensionId !== extensionId) return
      current = undefined
      // Asked from inside Electron's own event, where taking a view away ends the process.
      setImmediate(open.popup.destroy)
    }
  }
}
