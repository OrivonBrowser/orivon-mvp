import { BrowserWindow, webContents } from 'electron'
import { EventEmitter } from 'node:events'
import type { ContextMenuType } from './api/common'
import type { ChromeExtensionImpl } from './impl'
import type { ExtensionEvent } from './router'

export class ExtensionStore extends EventEmitter {
  /**
   * Orivon patch: the session extensions run in, when the constructor is
   * given one (index.ts passes its own `session` option) -- used only by
   * createTab below to refuse a webContents from a DIFFERENT session, the
   * same check ElectronChromeExtensions.addTab's own checkWebContentsArgument
   * already applies to a host-initiated addTab call. `createTab` is the one
   * path that never went through that check: an extension's own
   * chrome.tabs.create({url}) of a granted app's URL is opened by the host's
   * own createTab impl in that app's OWN session (its own partition), and
   * without this, it was still added to this store, handing the extension a
   * tab id it could update/reload/insertCSS into and receive webNavigation
   * events for, in a session no permission of its own ever covered.
   */
  private readonly session?: Electron.Session | undefined

  /** Tabs observed by the extensions system. */
  tabs = new Set<Electron.WebContents>()

  /** Windows observed by the extensions system. */
  windows = new Set<Electron.BaseWindow>()

  lastFocusedWindowId?: number
  /** Orivon patch (UPSTREAM.md patch 90): the last focused window that is no popup, where a new tab goes. */
  private lastNormalWindowId?: number

  /**
   * Map of tabs to their parent window.
   *
   * It's not possible to access the parent of a BrowserView so we must manage
   * this ourselves.
   */
  tabToWindow = new WeakMap<Electron.WebContents, Electron.BaseWindow>()

  /** Map of windows to their active tab. */
  private windowToActiveTab = new WeakMap<Electron.BaseWindow, Electron.WebContents>()

  tabDetailsCache = new Map<number, Partial<chrome.tabs.Tab>>()

  urlOverrides: Record<string, string> = {}

  constructor(public impl: ChromeExtensionImpl, session?: Electron.Session) {
    super()
    this.session = session
  }

  getWindowById(windowId: number) {
    return Array.from(this.windows).find(
      (window) => !window.isDestroyed() && window.id === windowId,
    )
  }

  getLastFocusedWindow() {
    return this.lastFocusedWindowId ? this.getWindowById(this.lastFocusedWindowId) : null
  }

  getCurrentWindow() {
    return this.getLastFocusedWindow()
  }

  addWindow(window: Electron.BaseWindow) {
    if (this.windows.has(window)) return

    this.windows.add(window)

    if (typeof this.lastFocusedWindowId !== 'number') {
      this.lastFocusedWindowId = window.id
    }
    if (this.lastNormalWindowId === undefined) this.noteFocus(window)

    this.emit('window-added', window)
  }

  async createWindow(event: ExtensionEvent, details: chrome.windows.CreateData) {
    if (typeof this.impl.createWindow !== 'function') {
      throw new Error('createWindow is not implemented')
    }

    const win = await this.impl.createWindow(details)

    // Orivon patch (UPSTREAM.md patch 84).
    if (win) this.addWindow(win)

    return win
  }

  async removeWindow(window: Electron.BaseWindow) {
    if (!this.windows.has(window)) return

    this.windows.delete(window)

    if (typeof this.impl.removeWindow === 'function') {
      await this.impl.removeWindow(window)
    } else {
      window.destroy()
    }
  }

  getTabById(tabId: number) {
    return Array.from(this.tabs).find((tab) => !tab.isDestroyed() && tab.id === tabId)
  }

  addTab(tab: Electron.WebContents, window: Electron.BaseWindow) {
    if (this.tabs.has(tab)) return

    this.tabs.add(tab)
    this.tabToWindow.set(tab, window)
    this.addWindow(window)

    const activeTab = this.getActiveTabFromWebContents(tab)
    if (!activeTab) {
      this.setActiveTab(tab)
    }

    this.emit('tab-added', tab)
  }

  removeTab(tab: Electron.WebContents) {
    if (!this.tabs.has(tab)) return

    const tabId = tab.id
    const win = this.tabToWindow.get(tab)!

    this.tabs.delete(tab)
    this.tabToWindow.delete(tab)

    // Orivon patch (UPSTREAM.md patch 65): a removed tab is no longer its window's active one,
    // so a tab added next (a replacement view, a parked page coming back) becomes it.
    if (this.windowToActiveTab.get(win) === tab) {
      this.windowToActiveTab.delete(win)
      this.emit('active-tab-changed', undefined, win)
    }

    // Clear window if it has no remaining tabs
    const windowHasTabs = Array.from(this.tabs).find((tab) => this.tabToWindow.get(tab) === win)
    if (!windowHasTabs) {
      this.windows.delete(win)
    }

    if (typeof this.impl.removeTab === 'function') {
      this.impl.removeTab(tab, win)
    }

    this.emit('tab-removed', tabId)
  }

  /**
   * Orivon patch (UPSTREAM.md patch 65): a tracked tab goes to another window and stays the same
   * tab, unlike removeTab then addTab, which also drops what an extension set for it (its badge).
   */
  moveTab(tab: Electron.WebContents, window: Electron.BaseWindow) {
    const from = this.tabToWindow.get(tab)
    if (!this.tabs.has(tab) || !from || from === window) return

    this.tabToWindow.set(tab, window)
    this.addWindow(window)

    if (this.windowToActiveTab.get(from) === tab) {
      this.windowToActiveTab.delete(from)
      this.emit('active-tab-changed', undefined, from)
    }

    const fromHasTabs = Array.from(this.tabs).find((other) => this.tabToWindow.get(other) === from)
    if (!fromHasTabs) {
      this.windows.delete(from)
    }

    if (!this.getActiveTabFromWindow(window)) {
      this.setActiveTab(tab)
    }

    this.emit('tab-moved', tab, from, window)
  }

  noteFocus(window: Electron.BaseWindow) {
    if (this.impl.windowType?.(window) !== 'popup') this.lastNormalWindowId = window.id
  }

  async createTab(details: chrome.tabs.CreateProperties) {
    if (typeof this.impl.createTab !== 'function') {
      throw new Error('createTab is not implemented')
    }

    // Orivon patch (UPSTREAM.md patch 90): with no such window left, the host's own rule decides.
    const last = this.lastNormalWindowId
    if (!details.windowId && last !== undefined && this.getWindowById(last)) {
      details.windowId = last
    }

    const result = await this.impl.createTab(details)

    if (!Array.isArray(result)) {
      throw new Error('createTab must return an array of [tab, window]')
    }

    const [tab, window] = result

    if (typeof tab !== 'object' || !webContents.fromId(tab.id)) {
      throw new Error('createTab must return a WebContents')
    } else if (typeof window !== 'object') {
      throw new Error('createTab must return a BrowserWindow')
    } else if (this.session !== undefined && tab.session !== this.session) {
      // Orivon patch: this doc's own header. The tab stays open for the
      // person -- only the extension's own request is refused -- so this
      // throws rather than closing anything.
      throw new Error('createTab must return a WebContents in the extensions session')
    }

    this.addTab(tab, window)

    return tab
  }

  /**
   * Orivon patch (UPSTREAM.md patch 77): the window a tab is in while that window still exists. A window
   * that ended with no `close` (its display went away, `destroy()`) stays in `tabToWindow`, and reading
   * anything from it, its `id` included, throws; for the library such a tab is in no window.
   */
  liveWindowOf(tab: Electron.WebContents): Electron.BaseWindow | undefined {
    const win = this.tabToWindow.get(tab)
    return win?.isDestroyed() ? undefined : win
  }

  getActiveTabFromWindow(win: Electron.BaseWindow) {
    const activeTab = win && !win.isDestroyed() && this.windowToActiveTab.get(win)
    return (activeTab && !activeTab.isDestroyed() && activeTab) || undefined
  }

  getActiveTabFromWebContents(wc: Electron.WebContents): Electron.WebContents | undefined {
    const win = this.liveWindowOf(wc) || BrowserWindow.fromWebContents(wc)
    const activeTab = win ? this.getActiveTabFromWindow(win) : undefined
    return activeTab
  }

  getActiveTabOfCurrentWindow() {
    const win = this.getCurrentWindow()
    return win ? this.getActiveTabFromWindow(win) : undefined
  }

  /**
   * Orivon patch: tells the library no tracked tab is the one visible in
   * `window` right now. The shell can activate a tab this library never
   * learned about at all (an internal `orivon:` page, or an app opened in
   * its own partition, both outside `addTab`'s reach) -- without this, the
   * library's own idea of the active tab stays pointed at whatever tracked
   * tab was active before, so a toolbar click or `tabs.query({active:
   * true})` acts on a tab the person is no longer looking at. Chrome's own
   * rule is either/or: a window's active tab is one specific tab or none,
   * never a stale one.
   */
  clearActiveTab(window: Electron.BaseWindow) {
    if (!this.windowToActiveTab.has(window)) return
    this.windowToActiveTab.delete(window)
    // Orivon patch (UPSTREAM.md patch 76): the details of this window's tabs say none is in front, as
    // `chrome.tabs.query({ active: true })` reads them.
    this.tabDetailsCache.forEach((details) => {
      if (details.windowId === window.id) details.active = false
    })
    this.emit('active-tab-changed', undefined, window)
  }

  setActiveTab(tab: Electron.WebContents) {
    const win = this.tabToWindow.get(tab)
    if (!win) {
      throw new Error('Active tab has no parent window')
    }
    // Orivon patch (UPSTREAM.md patch 77): nothing is in front of a window that ended.
    if (win.isDestroyed()) return

    const prevActiveTab = this.getActiveTabFromWebContents(tab)

    this.windowToActiveTab.set(win, tab)

    if (tab.id !== prevActiveTab?.id) {
      this.emit('active-tab-changed', tab, win)

      if (typeof this.impl.selectTab === 'function') {
        this.impl.selectTab(tab, win)
      }
    }
  }

  buildMenuItems(extensionId: string, menuType: ContextMenuType): Electron.MenuItem[] {
    // This function is overwritten by ContextMenusAPI
    return []
  }

  async requestPermissions(
    extension: Electron.Extension,
    permissions: chrome.permissions.Permissions,
  ) {
    if (typeof this.impl.requestPermissions !== 'function') {
      // Orivon patch (UPSTREAM.md patch 56): was `return true`. A host that
      // supplies no prompt grants nothing.
      return false
    }
    const result: unknown = await this.impl.requestPermissions(extension, permissions)
    return typeof result === 'boolean' ? result : false
  }
}
