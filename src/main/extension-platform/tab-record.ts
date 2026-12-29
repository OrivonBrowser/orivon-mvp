// The tabs and windows of one session, and which tab is in front of each window. A tab or window of Electron may be
// destroyed without a word: nothing here reads one without asking first, and ids are kept from when it was recorded.
import { webContents } from 'electron'
import type { BaseWindow, Session, WebContents } from 'electron'
import { createNotices } from './record-notices.js'
import type { CreateTabDetails, CreateWindowDetails, HostCallbacks, TabRecord } from './types.js'
import { createWindowList } from './window-list.js'

/** `chrome.windows.WINDOW_ID_CURRENT`, which names no window of its own. */
const CURRENT_WINDOW = -2

interface Entry {
  readonly id: number
  window: BaseWindow
}

export function createTabRecord (session: Session, host: HostCallbacks): TabRecord {
  const tabs = new Map<WebContents, Entry>()
  const front = new Map<BaseWindow, WebContents>()
  const watched = new WeakSet<WebContents>()
  const notices = createNotices()
  const windows = createWindowList(host, notices, (window) => { front.delete(window) })

  const liveWindow = (window: BaseWindow | undefined): BaseWindow | undefined =>
    window === undefined || window.isDestroyed() ? undefined : window
  const liveTab = (tab: WebContents | undefined): WebContents | undefined =>
    tab === undefined || tab.isDestroyed() ? undefined : tab
  const frontTab = (window: BaseWindow): WebContents | undefined =>
    window.isDestroyed() ? undefined : liveTab(front.get(window))

  /** The shell's part of a change that is made already: its failure is the shell's to log, not the change's to undo. */
  function tellShell (run: (() => void) | undefined): void {
    try {
      run?.()
    } catch (error) {
      console.error('[extensions] the shell could not follow a tab:', error)
    }
  }

  function bringToFront (tab: WebContents, window: BaseWindow): void {
    front.set(window, tab)
    tellShell(() => host.selectTab?.(tab, window))
    // The shell may have moved the front on while it was told; that change was noticed then.
    if (front.get(window) === tab) notices.tell('front-changed', window, tab)
  }

  function leaveFront (tab: WebContents, window: BaseWindow): void {
    if (front.get(window) !== tab) return
    front.delete(window)
    if (!window.isDestroyed()) notices.tell('front-changed', window, undefined)
  }

  function forgetIfEmpty (window: BaseWindow): void {
    for (const entry of tabs.values()) if (entry.window === window) return
    front.delete(window)
    windows.forget(window)
  }

  function drop (tab: WebContents): void {
    const entry = tabs.get(tab)
    if (entry === undefined) return
    const { id, window } = entry
    const windowId = windows.idOf(window)
    const closing = windows.isClosing(window)
    tabs.delete(tab)
    leaveFront(tab, window)
    forgetIfEmpty(window)
    // A destroyed tab is closed already, and the shell must not be handed one.
    if (!tab.isDestroyed()) tellShell(() => host.removeTab?.(tab, window))
    notices.tell('tab-removed', id, windowId, closing)
  }

  function add (tab: WebContents, window: BaseWindow): void {
    if (tabs.has(tab) || tab.isDestroyed() || window.isDestroyed()) return
    tabs.set(tab, { id: tab.id, window })
    if (!watched.has(tab)) {
      watched.add(tab)
      tab.once('destroyed', () => {
        try {
          drop(tab)
        } catch (error) {
          console.error('[extensions] could not drop a destroyed tab:', error)
        }
      })
    }
    windows.record(window)
    if (frontTab(window) === undefined) bringToFront(tab, window)
    if (tabs.has(tab)) notices.tell('tab-added', tab, window)
  }

  function move (tab: WebContents, window: BaseWindow): void {
    const entry = tabs.get(tab)
    if (entry === undefined || entry.window === window || window.isDestroyed() || tab.isDestroyed()) return
    const from = entry.window
    const fromId = windows.idOf(from)
    entry.window = window
    windows.record(window)
    leaveFront(tab, from)
    forgetIfEmpty(from)
    if (frontTab(window) === undefined) bringToFront(tab, window)
    notices.tell('tab-moved', tab, { id: fromId }, window)
  }

  function select (tab: WebContents): void {
    const window = liveWindow(tabs.get(tab)?.window)
    if (window === undefined || tab.isDestroyed() || front.get(window) === tab) return
    bringToFront(tab, window)
  }

  async function createTab (details: CreateTabDetails): Promise<WebContents> {
    if (host.createTab === undefined) throw new Error('createTab is not implemented')
    const request = { ...details }
    if (request.windowId === undefined || request.windowId === 0 || request.windowId === CURRENT_WINDOW) {
      const window = windows.lastOrdinary()
      if (window === undefined) delete request.windowId
      else request.windowId = windows.idOf(window)
    }
    const made: unknown = await host.createTab(request)
    if (!Array.isArray(made)) throw new Error('createTab must return an array of [tab, window]')
    const [tab, window] = made as [WebContents | null | undefined, BaseWindow | null | undefined]
    if (typeof tab !== 'object' || tab === null || tab.isDestroyed() || webContents.fromId(tab.id) === undefined) {
      throw new Error('createTab must return a WebContents')
    }
    if (typeof window !== 'object' || window === null || window.isDestroyed()) throw new Error('createTab must return a BrowserWindow')
    // The tab stays open for the person; the extension gets no id of it.
    if (tab.session !== session) throw new Error('createTab must return a WebContents in the extensions session')
    add(tab, window)
    return tab
  }

  async function createWindow (details: CreateWindowDetails): Promise<BaseWindow | undefined> {
    if (host.createWindow === undefined) throw new Error('createWindow is not implemented')
    const window = liveWindow(await host.createWindow(details) ?? undefined)
    if (window !== undefined) windows.record(window)
    return window
  }

  return {
    tabs: () => [...tabs.keys()].filter((tab) => !tab.isDestroyed()),
    windows: windows.all,
    tabById: (id) => {
      for (const [tab, entry] of tabs) if (entry.id === id) return liveTab(tab)
      return undefined
    },
    windowById: windows.byId,
    windowOf: (tab) => liveWindow(tabs.get(tab)?.window),
    frontTab,
    currentWindow: windows.current,
    lastOrdinaryWindow: windows.lastOrdinary,
    add,
    move,
    remove: drop,
    select,
    clearFront: (window) => {
      if (window.isDestroyed() || !front.delete(window)) return
      notices.tell('front-changed', window, undefined)
    },
    focusWindow: windows.focus,
    createTab,
    createWindow,
    // It leaves the record when it closes, not now: a close can be held back.
    removeWindow: (window) => {
      if (!windows.has(window) || window.isDestroyed()) return
      if (host.removeWindow !== undefined) host.removeWindow(window)
      else window.destroy()
    },
    on: notices.on
  }
}
