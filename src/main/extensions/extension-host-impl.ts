// The shell callbacks the vendored library calls to act on Orivon's tabs and
// windows (createTab, selectTab, removeTab, assignTabDetails, createWindow,
// removeWindow, navigateTab). Every URL an extension hands over goes through
// extension-url-policy.ts first. The shell is reached through a getter: the
// library is constructed before the first window exists, and a callback made
// before then must reject cleanly.
import { screen, session } from 'electron'
import type { BaseWindow, Session, WebContents } from 'electron'
import type { ElectronChromeExtensions } from 'orivon:crx-extensions'
import { createShellWindow } from '../shell/window.js'
import { isPageWindow } from '../shell/page-window/open-page-window.js'
import { defaultWindowSize, MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from '../shell/window-frame.js'
import type { ShellServices } from '../shell/shell-services.js'
import type { SubsystemContext } from '../registry.js'
import { extensionOpenedUrl } from './extension-url-policy.js'
import { applyOrivonTabDetails } from './extension-tab-details.js'
import { markExtensionOpened, openExtensionTab } from './extension-opened-pages.js'
import { webContentReady } from '../startup/web-ready.js'
import { activateTabShowing } from './extension-options-tab.js'
import { sidePanelGestures } from './side-panel-gesture.js'
import { sidePanelPages, sidePanelWindowOf } from './side-panel-pages.js'
import { extensionPagePartition } from './profile-registry.js'
import { extensionWindowType, placeExtensionWindow, updatedBounds } from './extension-window-geometry.js'
import type { Rect } from './extension-window-geometry.js'

export interface ShellBridge { ctx: SubsystemContext, services: ShellServices }

/** What the library takes besides its license, session and preload path. */
export type HostImpl = Omit<ConstructorParameters<typeof ElectronChromeExtensions>[0], 'license' | 'session' | 'preloadPath'>

/** Held for exactly the duration of a shell-initiated selectTab/removeTab
 * call (extension-host.ts's `notifyShell`) -- what the selectTab/removeTab
 * callbacks below check to skip acting on their own shell's own
 * notification. */
export const shellInitiated = new Set<WebContents>()

/** True for the duration of a `chrome.tabs.create`/`chrome.tabs.update({active:true})`
 * call's own `activateTab` -- extension-host.ts's `tabActivated` reads this to skip
 * closing an open popup: a tab switch the EXTENSION itself just made (querying tabs,
 * then opening one from its own popup, per test/extensions/e2e-extensions-toolbar.test.ts) must not
 * close the very popup that asked for it, unlike a tab switch the PERSON makes by
 * clicking the tab strip. `createTab` and `selectTab` below are the only two ways an
 * extension can activate a tab, and neither recurses into the other. */
let tabActivationFromExtension = false

/** Who activated a tab, and where: the extension (when the library names it) and the window the tab is in. */
interface Activation { extensionId: string | undefined, window: BaseWindow }
let activating: Activation | undefined
let lastActivation: (Activation & { at: number }) | undefined

export function isExtensionActivatingTab (): boolean {
  return tabActivationFromExtension
}

/** How long after an extension activates a tab the keyboard is still on its way to that tab: the popup that
 * asked for it loses focus a moment after `activateTab` returns, not inside it. */
export const EXTENSION_FOCUS_HANDOVER_MS = 500

/** Whether `popup`'s own extension activated a tab in the popup's window within the last
 * `EXTENSION_FOCUS_HANDOVER_MS`, or is doing so now. An activation by another extension, or in another window,
 * is not the popup's own: its loss of focus is the person's. */
export function extensionJustActivatedTab (popup: { extensionId: string, parent: BaseWindow }, now: number = Date.now()): boolean {
  const own = (activation: Activation | undefined): activation is Activation =>
    activation !== undefined && activation.extensionId === popup.extensionId && activation.window === popup.parent
  if (tabActivationFromExtension && own(activating)) return true
  return own(lastActivation) && now - lastActivation.at < EXTENSION_FOCUS_HANDOVER_MS
}

/** `session.defaultSession.extensions.getExtension` answers `null` for an id
 * it does not hold (Electron's own contract), never `undefined` -- checked
 * against both, so a URL policy check bound to this never trivially passes. */
export function isLoadedExtension (id: string): boolean {
  return session.defaultSession.extensions.getExtension(id) != null
}

/** Runs `activate`, which activates a tab, as the extension's own doing (see `tabActivationFromExtension`). */
function activatingTab<T> (by: Activation, activate: () => T): T {
  tabActivationFromExtension = true
  activating = by
  try {
    return activate()
  } finally {
    tabActivationFromExtension = false
    activating = undefined
    lastActivation = { ...by, at: Date.now() }
  }
}

/** The shell windows an extension created as popups (`chrome.windows.create({ type: 'popup' })`): they report `type: 'popup'`. */
const popupWindows = new WeakSet<BaseWindow>()

/**
 * Where a window may sit, the primary display first. On Linux the display's bounds, not its work area: Chromium on X11 can
 * report a work area far shorter than the monitor (window-frame.ts's `createWindowFrame` has the measurement), and a clamp
 * to it would squash every popup.
 */
function displayAreas (): Rect[] {
  const primary = screen.getPrimaryDisplay()
  const others = screen.getAllDisplays().filter((display) => display.id !== primary.id)
  return [primary, ...others].map((display) => process.platform === 'linux' ? display.bounds : display.workArea)
}

const MINIMUM_WINDOW = { width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT }

/**
 * The window a call without a `windowId` means: the one the person is using among the ordinary windows, as Chrome's
 * "last focused normal window", so a tab does not open inside a wallet's popup. Only when every window is a popup does a
 * popup do.
 */
function windowFor (bridge: ShellBridge, windowId: number | undefined): BaseWindow | undefined {
  if (windowId !== undefined) return bridge.services.windows.all().find((w) => w.window.id === windowId)?.window
  const ordinary = bridge.services.windows.all().filter((w) => !w.window.isDestroyed() && !popupWindows.has(w.window) && !isPageWindow(w.window))
  return (ordinary.find((w) => w.window.isFocused()) ?? ordinary.at(-1) ?? bridge.services.windows.focused())?.window
}

/**
 * `callerOf` names the extension whose `chrome.tabs` call is running, when one is. `own` is the session the library instance
 * serves: a page of the extension that the instance opens is a tab of that session, so that it talks to the copy of the
 * extension the call came from and not to the default session's.
 */
export function buildHostImpl (getBridge: () => ShellBridge | undefined, callerOf: () => string | undefined = () => undefined, own: Session = session.defaultSession): HostImpl {
  const partitionOf = (target: string | undefined): string | undefined => extensionPagePartition(own, target)
  return {
  createTab: async (details) => {
    const bridge = getBridge()
    if (bridge === undefined) throw new Error('extensions: no shell attached yet')
    const target = details.url === undefined ? undefined : extensionOpenedUrl(details.url, isLoadedExtension)
    if (details.url !== undefined && target === undefined) {
      throw new Error(`extensions: refused to open ${details.url}`)
    }
    // The extension asks for the tab it opens, and before web pages may load there is none to answer with. Before the window is looked up: it may close meanwhile.
    if (target !== undefined) await webContentReady()
    const win = windowFor(bridge, details.windowId)
    if (win === undefined) throw new Error('extensions: no window to open a tab in')
    const shellWindow = bridge.services.windows.all().find((w) => w.window === win)
    if (shellWindow === undefined) throw new Error('extensions: window has no tabs')
    const active = details.active !== false
    const open = (): [WebContents, BaseWindow] => {
      const opened = openExtensionTab(shellWindow.tabs, target, partitionOf(target), active)
      if (opened === undefined) throw new Error('extensions: tab capacity reached')
      return [opened[1], win]
    }
    // A tab left behind changes nothing in front, so it is no activation by the extension.
    return active ? activatingTab({ extensionId: callerOf(), window: win }, open) : open()
  },

  // The library calls selectTab/removeTab for an extension-initiated
  // change (chrome.tabs.update({active:true})/chrome.tabs.remove()) AND
  // for the shell's own ElectronChromeExtensions.selectTab()/removeTab()
  // calls below (attachExtensionShell's tabActivated/tabClosed) -- the
  // shellInitiated guard there is what tells the two apart, so a tab the
  // shell itself just activated or closed is never re-activated/re-closed
  // here, recursively, before the shell's own call has returned.
  selectTab: (wc) => {
    if (shellInitiated.has(wc)) return
    const found = getBridge()?.services.windows.findTab(wc)
    if (found == null) return
    activatingTab({ extensionId: callerOf(), window: found.window.window }, () => { found.window.tabs.activateTab(found.tabId) })
  },

  removeTab: (wc) => {
    if (shellInitiated.has(wc)) return
    const found = getBridge()?.services.windows.findTab(wc)
    if (found != null) found.window.tabs.closeTab(found.tabId)
  },

  assignTabDetails: (details, wc) => {
    const found = getBridge()?.services.windows.findTab(wc)
    applyOrivonTabDetails(details, found == null ? null : found.window.tabs.faviconFor(found.tabId), found != null && found.window.tabs.record(found.tabId)?.pinned === true, found?.window.tabs.record(found.tabId)?.sleeping)
  },

  createWindow: async (details) => {
    const bridge = getBridge()
    if (bridge === undefined) throw new Error('extensions: no shell attached yet')
    const raw = details.url === undefined ? [] : Array.isArray(details.url) ? details.url : [details.url]
    const urls = raw
      .map((u) => extensionOpenedUrl(u, isLoadedExtension))
      .filter((u): u is string => u !== undefined)
    // In a private session every window is private already.
    if (details.incognito === true && !bridge.services.isPrivate) {
      // Chrome answers no window for this call. Nothing may open here instead: it would be signed in and recorded.
      if (urls.length < raw.length || urls.some((u) => !/^https?:/i.test(u))) throw new Error('extensions: a private window opens web addresses only')
      if (!bridge.services.profiles.openPrivate(urls)) throw new Error('extensions: could not open a private window')
      return undefined
    }
    const popup = extensionWindowType(details) === 'popup'
    // Its first tabs are pages, and the library asks the new window for them: it opens once web pages may load.
    if (urls.length > 0) await webContentReady()
    return createShellWindow(bridge.ctx, bridge.services, {
      place: placeExtensionWindow(details, displayAreas(), MINIMUM_WINDOW, defaultWindowSize(screen.getPrimaryDisplay().bounds)),
      ...(details.focused === false ? { inactive: true } : {}),
      // Before the first tab: the library hears of the window with that tab, and asks its type then.
      created: (win) => { if (popup) popupWindows.add(win) },
      first: (tabs) => { if (urls.length === 0) tabs.createTab(); else for (const u of urls) openExtensionTab(tabs, u, partitionOf(u)) }
    })
  },

  removeWindow: (win) => { if (!win.isDestroyed()) win.close() },

  windowType: (win) => popupWindows.has(win) || isPageWindow(win) ? 'popup' : 'normal',

  updateWindow: (win, props) => {
    if (win.isDestroyed()) return
    const bounds = updatedBounds(props, displayAreas(), MINIMUM_WINDOW, win.getBounds())
    if (bounds !== undefined) {
      // Chrome restores a window from fullscreen, maximized or minimized before it applies bounds.
      if (win.isFullScreen()) win.setFullScreen(false)
      if (win.isMaximized() || win.isMinimized()) win.restore()
      win.setBounds(bounds)
    }
    if (props.focused === true) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
    if (typeof props.drawAttention === 'boolean') win.flashFrame(props.drawAttention)
  },

  activateTabShowing: (url) => activateTabShowing(getBridge()?.services.windows.all() ?? [], url, own),

  // A toolbar's own page, or a side panel's page: the window each acts for.
  windowOf: (wc) => getBridge()?.services.windows.all().find((w) => w.chrome.webContents === wc)?.window ?? sidePanelWindowOf(wc),

  extensionContexts: (id) => sidePanelPages()
    .filter((page) => page.contents.getURL().startsWith(`chrome-extension://${id}/`))
    .map((page) => ({ contextType: 'SIDE_PANEL' as const, contents: page.contents, windowId: page.window.id })),

  // A click on one of the extension's own context-menu items is input the person made on it.
  menuItemClicked: (id) => { sidePanelGestures.record(id) },

  navigateTab: async (wc, url) => {
    const target = extensionOpenedUrl(url, isLoadedExtension)
    if (target === undefined) return
    // An extension loaded early in the start must not send a tab to a page before every enabled extension is loaded.
    await webContentReady()
    markExtensionOpened(wc, target)
    // Answered once the navigation is under way, as Chrome does: a load may take long, or fail. The code alone is logged, the message quotes the address.
    wc.loadURL(target).catch((error: unknown) => { console.error('[extensions] tabs.update could not load the page:', (error as { code?: string }).code) })
  }
  }
}
