// Policy for the windows an extension owns that Orivon did not create: the
// browserAction popup and an MV2 background page. Both otherwise get
// Electron's default for `window.open()`, a raw, unpoliced BrowserWindow.
import { app } from 'electron'
import type { BaseWindow, Session, WebContents } from 'electron'
import type { ExtensionPlatform } from '../extension-platform/platform.js'
import type { ShellServices } from '../shell/shell-services.js'
import { extensionOpenedUrl, type IsLoadedExtension } from './extension-url-policy.js'
import { keepOnOwnExtension, mayOpenExtensionPage } from './extension-popup-navigation.js'
import { openExtensionTab } from './extension-opened-pages.js'
import { sidePanelWindowOf } from './side-panel-pages.js'
import { extensionPagePartition } from './profile-registry.js'

export interface PopupPolicyDeps {
  /** undefined until the first window exists. */
  readonly services: () => ShellServices | undefined
  readonly isLoaded: IsLoadedExtension
}

/** The one open browserAction popup, if any: the platform destroys a previous
 * popup before it creates another, so there is never more than one to track. */
let currentPopup: {
  isDestroyed: () => boolean
  destroy: () => void
  readonly parent?: BaseWindow | undefined
  readonly webContents: WebContents
  readonly onClosed: (listener: () => void) => void
} | undefined

/** The shell window the open popup was opened over, when `contents` is that popup's page. */
export function parentOf (contents: WebContents): BaseWindow | undefined {
  if (currentPopup === undefined || currentPopup.isDestroyed()) return undefined
  return currentPopup.webContents === contents ? currentPopup.parent : undefined
}

/** Chrome closes an open popup the moment the PERSON switches tabs; the
 * caller decides whether a given switch is theirs. */
export function closeCurrentPopup (): void {
  if (currentPopup !== undefined && !currentPopup.isDestroyed()) currentPopup.destroy()
}

/** Opens `url` as a tracked tab, under the address policy a tab an extension opens goes through. An extension page is
 * asked about by `mayOpenExtensionPage` first: this tab is opened by the browser, which no web boundary then checks. */
function openAsTab (contents: WebContents, url: string, referrer: string, deps: PopupPolicyDeps): void {
  const services = deps.services()
  if (services === undefined) return
  // A popup's or a side panel's own page opens its tab beside the window it belongs to; a background page has no window of its own.
  const win = parentOf(contents) ?? sidePanelWindowOf(contents) ?? services.windows.focused()?.window
  const target = extensionOpenedUrl(url, deps.isLoaded)
  if (target?.startsWith('chrome-extension://') === true && !mayOpenExtensionPage(contents.getURL(), referrer, target,
    (id) => (contents.session.extensions.getExtension(id)?.manifest as { web_accessible_resources?: unknown } | undefined)?.web_accessible_resources)) return
  const shellWindow = win === undefined ? undefined : services.windows.all().find((w) => w.window === win)
  if (shellWindow !== undefined && target !== undefined) openExtensionTab(shellWindow.tabs, target, extensionPagePartition(contents.session, target))
}

/** Routes `window.open()`/`target=_blank` out of an extension popup or
 * MV2 background page through `openAsTab`, instead of letting Electron's own default -- a
 * raw, unpoliced BrowserWindow -- through. Always denies the native window
 * Electron would otherwise open: whatever this opens, it opens itself, as a
 * tracked tab. */
export function setupWindowOpenPolicy (contents: WebContents, deps: PopupPolicyDeps): void {
  contents.setWindowOpenHandler(({ url, referrer }) => {
    openAsTab(contents, url, referrer.url, deps)
    return { action: 'deny' }
  })
}

/** A popup and a background page show no address: they stay on their own extension's pages, and a link out opens as a tab. */
function lockNavigation (contents: WebContents, deps: PopupPolicyDeps): void {
  const keepInside = keepOnOwnExtension(() => contents.getURL(), (target) => { openAsTab(contents, target, '', deps) })
  contents.on('will-navigate', (event, target) => { keepInside(event, target) })
  contents.on('will-redirect', (event, target) => { keepInside(event, target) })
}

/** Gives every popup and MV2 background page the window-open policy above
 * the moment Electron creates it, and closes a popup when the tab it was
 * opened over navigates away. `onPopupCreated` runs synchronously right after
 * the popup's own view is constructed, before its page has had a chance to
 * load and call window.open() itself. */
export function installPopupPolicy (host: ExtensionPlatform, deps: PopupPolicyDeps): void {
  host.onPopupCreated((popup) => {
    setupWindowOpenPolicy(popup.webContents, deps)
    lockNavigation(popup.webContents, deps)

    // Chrome closes a popup the moment the tab it was opened over switches
    // or navigates away -- neither is something the platform knows about, so it is wired here from
    // the shell's own events instead. `closeCurrentPopup` is the tab-switch
    // half; the active tab's navigation is watched directly, since
    // tabLifecycle has no per-navigation event of its own (tab-lifecycle.ts's
    // own doc: created/activated/closed/view-replaced only).
    currentPopup = popup
    const services = deps.services()
    const shellWindow = popup.parent === undefined || services === undefined
      ? undefined
      : services.windows.all().find((w) => w.window === popup.parent)
    const activeTabWc = shellWindow?.tabs.activeWebContents()
    // Only a real navigation of the tab's OWN top document: an ad iframe
    // reloading, or the page's own history.pushState/replaceState (a
    // same-document navigation, changing nothing the popup was anchored
    // to), must not close it -- Chrome doesn't, and any web page holding
    // an ad iframe or calling pushState could otherwise close a person's
    // still-open password-manager popup out from under them. `.on`, not
    // `.once`: a one-shot listener would already be consumed by the first
    // (filtered-out) subframe/same-document event, silently going deaf to
    // the real navigation that should have closed the popup.
    const closePopup = (details: { isMainFrame: boolean, isSameDocument: boolean }): void => {
      if (!details.isMainFrame || details.isSameDocument) return
      // A turn later: taking a view away from inside Electron's own event ends the process.
      setImmediate(() => { if (!popup.isDestroyed()) popup.destroy() })
    }
    activeTabWc?.on('did-start-navigation', closePopup)
    // The popup's own end, not its page's: a crashed page is never closed, so it sends no `destroyed`.
    popup.onClosed(() => {
      if (currentPopup === popup) currentPopup = undefined
      activeTabWc?.removeListener('did-start-navigation', closePopup)
    })
  })
}

/** Gives the MV2 background page of every session `isExtensionSession` names the window-open policy above. */
export function installBackgroundPagePolicy (deps: PopupPolicyDeps, isExtensionSession: (target: Session) => boolean): void {
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() === 'backgroundPage' && isExtensionSession(contents.session)) {
      setupWindowOpenPolicy(contents, deps)
      lockNavigation(contents, deps)
    }
  })
}
