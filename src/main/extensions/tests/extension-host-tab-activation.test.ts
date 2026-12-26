import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaseWindow, WebContents } from 'electron'
import type { ShellServices } from '../../shell/shell-services.js'
import type { SubsystemContext } from '../../registry.js'
import { openWebContent } from '../../startup/web-ready.js'

// Web pages may load: the web-ready tests are the ones that hold the gate shut.
openWebContent()

// Same mocking shape as extension-host.test.ts's own header: every module
// extension-host.ts imports at module scope is mocked, and the mocked
// 'orivon:crx-extensions' class exposes spies for every method
// attachExtensionShell's own tabLifecycle callbacks call, so this suite can
// drive those callbacks directly and assert what the (fake) library was
// told, without a real ElectronChromeExtensions or a real BrowserWindow.

let capturedOptions: any
let lastInstance: any

const getExtension = vi.fn<(id: string) => unknown>()
const appOn = vi.fn()

vi.mock('electron', () => ({
  app: { on: appOn },
  ipcMain: { on: vi.fn() },
  session: {
    defaultSession: {
      isDefault: true,
      extensions: { getExtension, addListener: vi.fn(), setMaxListeners: vi.fn(), getMaxListeners: () => 10 },
      serviceWorkers: { on: vi.fn() },
      webRequest: { onBeforeRequest: vi.fn(), onBeforeSendHeaders: vi.fn(), onHeadersReceived: vi.fn() }
    },
    fromPartition: vi.fn()
  }
}))

vi.mock('orivon:crx-extensions', () => ({
  ElectronChromeExtensions: class {
    static handleCRXProtocol = vi.fn()
    static fromSession (target: any) { return target?.isDefault === true ? lastInstance : undefined }
    on = vi.fn()
    addTab = vi.fn()
    removeTab = vi.fn()
    moveTab = vi.fn()
    getContextMenuItems = vi.fn(() => [{ label: 'Translate' }])
    selectTab = vi.fn()
    clearActiveTab = vi.fn()
    constructor (opts: any) {
      capturedOptions = opts
      lastInstance = this
    }
  }
}))

vi.mock('orivon:crx-extensions-partition', () => ({ setSessionPartitionResolver: vi.fn() }))
vi.mock('orivon:crx-extensions-router', () => ({
  callingExtensionId: vi.fn(),
  setRemoteMessageSenderCheck: vi.fn(),
  setMessageSenderIdCheck: vi.fn(),
  setEventListenerFilter: vi.fn(),
  isSandboxPageUrl: vi.fn()
}))
vi.mock('orivon:crx-extensions-cookies', () => ({ setCookieHostAccessCheck: vi.fn() }))
vi.mock('orivon:crx-extensions-tabs', () => ({ setUrlPatternMatcher: vi.fn(), setTabUrlAccessCheck: vi.fn(), setTabHostAccessCheck: vi.fn() }))
vi.mock('orivon:crx-extensions-browser-action', () => ({ setTabCaptureInvocationRecorder: vi.fn(), setPopupHost: vi.fn(), setOpenPopupAnchor: vi.fn() }))
vi.mock('orivon:crx-extensions-tab-capture', () => ({
  setTabCaptureInvocationCheck: vi.fn(),
  setTabCaptureGrantRecorder: vi.fn(),
  setTabCaptureConsumedCheck: vi.fn(),
  setTabCaptureStateListener: vi.fn()
}))

const { createExtensionHost, attachExtensionShell } = await import('../extension-host.js')
const { session: mockedSession } = await import('electron')

const internalPageOf = vi.fn((_contents: unknown): string | undefined => undefined)

function buildShell (ctx: SubsystemContext = {} as unknown as SubsystemContext): {
  services: ShellServices
  subscribed: { tabCreated: any, tabActivated: any, tabClosed: any, tabClosing: any, viewReplaced: any }
  findTab: ReturnType<typeof vi.fn>
  shellWindow: any
} {
  const win = { id: 1, isDestroyed: () => false } as unknown as BaseWindow
  const shellWindow = { window: win, tabs: { openTrusted: vi.fn(), activeWebContents: (): unknown => undefined }, chrome: { webContents: { isDestroyed: () => false, executeJavaScript: vi.fn(async () => undefined) } } }
  const findTab = vi.fn()
  let subscribed: any
  const services = {
    windows: {
      all: () => [shellWindow],
      focused: () => shellWindow,
      findTab
    },
    tabLifecycle: { subscribe: (cbs: any) => { subscribed = cbs } },
    internalPages: { pageOf: internalPageOf },
    settings: { onChange: () => () => {} }
  } as unknown as ShellServices
  attachExtensionShell(ctx, services, {} as any)
  return { services, subscribed, findTab, shellWindow }
}

function fakeWc (session: unknown): WebContents {
  return { session, isDestroyed: () => false } as unknown as WebContents
}

describe('extension-host: tabActivated on an untracked tab (an orivon: page or a granted app)', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
  })

  it('clears the library\'s active tab for that window instead of leaving it stale', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed, findTab, shellWindow } = buildShell()

    const untracked = fakeWc({ different: true })
    findTab.mockReturnValue({ window: shellWindow, tabId: 'x' })

    subscribed.tabActivated(untracked)

    expect(lastInstance.clearActiveTab).toHaveBeenCalledWith(shellWindow.window)
    expect(lastInstance.selectTab).not.toHaveBeenCalled()
  })

  it('still calls selectTab for a tracked tab (the ordinary case)', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed } = buildShell()

    // session.defaultSession is the mocked object itself; tabCreated only
    // tracks a wc whose .session === session.defaultSession.
    const wc = { session: mockedSession.defaultSession, isDestroyed: () => false } as unknown as WebContents
    subscribed.tabCreated(wc, { id: 1 } as unknown as BaseWindow)

    subscribed.tabActivated(wc)

    expect(lastInstance.selectTab).toHaveBeenCalledWith(wc)
    expect(lastInstance.clearActiveTab).not.toHaveBeenCalled()
  })
})

describe('extension-host: tabActivated for a tab whose window was destroyed', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
  })

  it('tells the library nothing: no tab is in front of a window that ended', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed, findTab, shellWindow } = buildShell()
    const wc = { session: mockedSession.defaultSession, isDestroyed: () => false } as unknown as WebContents
    subscribed.tabCreated(wc, shellWindow.window)
    findTab.mockReturnValue({ window: shellWindow, tabId: 'x' })
    shellWindow.window.isDestroyed = () => true

    expect(() => { subscribed.tabActivated(wc) }).not.toThrow()

    expect(lastInstance.selectTab).not.toHaveBeenCalled()
    expect(lastInstance.clearActiveTab).not.toHaveBeenCalled()
  })
})

describe('extension-host: frontTracked, which lets a popup open with no tab', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
  })

  it('is true for a window whose front page is a tab an instance tracks, false for any other page, and false for a window it does not know', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed, shellWindow } = buildShell()
    const front: { current: WebContents | undefined } = { current: undefined }
    shellWindow.tabs.activeWebContents = () => front.current
    const tracked = { session: mockedSession.defaultSession, isDestroyed: () => false } as unknown as WebContents
    subscribed.tabCreated(tracked, shellWindow.window)

    front.current = tracked
    expect(capturedOptions.frontTracked(shellWindow.window)).toBe(true)
    front.current = fakeWc({ different: true })
    expect(capturedOptions.frontTracked(shellWindow.window)).toBe(false)
    front.current = undefined
    expect(capturedOptions.frontTracked(shellWindow.window)).toBe(false)
    expect(capturedOptions.frontTracked({ id: 99 })).toBe(false)
  })
})

describe('extension-host: a tab opened behind the page in front', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
  })

  it('is not taken as the tab in front when no instance tracks that page, though it is announced before its window holds it', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed, findTab, shellWindow } = buildShell()
    findTab.mockReturnValue(null)
    shellWindow.tabs.activeWebContents = () => fakeWc({ different: true })

    subscribed.tabCreated(fakeWc(mockedSession.defaultSession), shellWindow.window)

    expect(lastInstance.clearActiveTab).toHaveBeenCalledWith(shellWindow.window)
  })

  it('leaves the library\'s front tab alone behind a page it tracks', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed, shellWindow } = buildShell()
    const first = fakeWc(mockedSession.defaultSession)
    shellWindow.tabs.activeWebContents = () => first
    subscribed.tabCreated(first, shellWindow.window)

    subscribed.tabCreated(fakeWc(mockedSession.defaultSession), shellWindow.window)

    expect(lastInstance.clearActiveTab).not.toHaveBeenCalled()
  })
})

describe('extension-host: viewReplaced adds the new tab before removing the old one', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
  })

  it('so a one-tab window is never seen as empty in between (store.ts\'s own "clear window if it has no remaining tabs" cleanup, which would otherwise delete and re-add the window)', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed } = buildShell()

    const defaultSession = mockedSession.defaultSession
    const oldWc = { session: defaultSession, isDestroyed: () => false } as unknown as WebContents
    const newWc = { session: defaultSession, isDestroyed: () => false } as unknown as WebContents
    const win = { id: 1 } as unknown as BaseWindow

    subscribed.tabCreated(oldWc, win)
    subscribed.viewReplaced(oldWc, newWc, win)

    expect(lastInstance.addTab).toHaveBeenCalledWith(newWc, win)
    expect(lastInstance.removeTab).toHaveBeenCalledWith(oldWc)
    const addOrder = lastInstance.addTab.mock.invocationCallOrder[0]
    const removeOrder = lastInstance.removeTab.mock.invocationCallOrder[0]
    expect(addOrder).toBeLessThan(removeOrder)
  })
})

describe('extension-host: viewReplaced for a tab behind the one in front (a tab put to sleep)', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
  })

  it('does not bring the replaced tab to the front, and tells the library which tab still is', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed, findTab } = buildShell()
    const defaultSession = mockedSession.defaultSession
    const wc = (): WebContents => ({ session: defaultSession, isDestroyed: () => false }) as unknown as WebContents
    const front = wc()
    const oldWc = wc()
    const newWc = wc()
    const activateTab = vi.fn()
    findTab.mockImplementation((contents: WebContents) => ({ window: { tabs: { activeWebContents: () => front, activateTab } }, tabId: contents === newWc ? 'replaced' : 'other' }))
    const win = { id: 1 } as unknown as BaseWindow
    subscribed.tabCreated(front, win)
    subscribed.tabCreated(oldWc, win)
    // The library calls the shell back as it takes the tab in, as it does when a tab is added.
    lastInstance.addTab.mockImplementation((added: WebContents) => { capturedOptions.selectTab(added) })

    subscribed.viewReplaced(oldWc, newWc, win)

    expect(activateTab).not.toHaveBeenCalled()
    expect(lastInstance.selectTab).toHaveBeenCalledWith(front)
  })
})

describe('extension-host: window-open policy for popups and MV2 background pages', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
    appOn.mockClear()
  })

  it('sets a window-open handler on a browserAction popup, denying and never letting Electron open a raw window', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    buildShell()

    const onPopupCreated = lastInstance.on.mock.calls.find((call: any[]) => call[0] === 'browser-action-popup-created')?.[1]
    expect(onPopupCreated).toBeInstanceOf(Function)

    const setWindowOpenHandler = vi.fn()
    const once = vi.fn()
    const isDestroyed = vi.fn(() => false)
    const destroy = vi.fn()
    onPopupCreated({ webContents: { setWindowOpenHandler, once, on: vi.fn() }, isDestroyed, destroy })

    expect(setWindowOpenHandler).toHaveBeenCalledTimes(1)
    const handler = setWindowOpenHandler.mock.calls[0]?.[0]
    expect(handler({ url: 'https://example.com/', referrer: { url: '' } })).toEqual({ action: 'deny' })
    // The popup-lifecycle wiring (tab switch/navigation closing it) also
    // registers a one-shot cleanup on the popup's own webContents
    // 'destroyed' -- this fake models enough of a real WebContents for
    // that registration to succeed, the same as setWindowOpenHandler above.
    expect(once).toHaveBeenCalledWith('destroyed', expect.any(Function))
  })

  it('opens what a popup\'s page opens in the window the popup hangs under, not the newest or the focused one', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const older = { window: { id: 1 }, tabs: { openTrusted: vi.fn(() => undefined), activeWebContents: () => undefined } }
    const newest = { window: { id: 2 }, tabs: { openTrusted: vi.fn(() => undefined), activeWebContents: () => undefined } }
    const services = {
      windows: { all: () => [older, newest], focused: () => newest, findTab: vi.fn() },
      tabLifecycle: { subscribe: vi.fn() },
      settings: { onChange: () => () => {} }
    } as unknown as ShellServices
    attachExtensionShell({} as unknown as SubsystemContext, services, {} as any)
    getExtension.mockImplementation((id: string) => (id === 'abcdefghijklmnopabcdefghijklmnop' ? {} : null))

    const onPopupCreated = lastInstance.on.mock.calls.find((call: any[]) => call[0] === 'browser-action-popup-created')?.[1]
    const setWindowOpenHandler = vi.fn()
    const popupPage = { setWindowOpenHandler, once: vi.fn(), on: vi.fn(), getURL: () => 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html' }
    onPopupCreated({ webContents: popupPage, parent: older.window, isDestroyed: () => false, destroy: vi.fn() })
    setWindowOpenHandler.mock.calls[0]?.[0]({ url: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/help.html', referrer: { url: '' } })

    expect(older.tabs.openTrusted).toHaveBeenCalledTimes(1)
    expect(newest.tabs.openTrusted).not.toHaveBeenCalled()
  })

  it('sets the same policy on a background page\'s own webContents, never an ordinary tab\'s', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    buildShell()

    const handlers = appOn.mock.calls.filter((call: any[]) => call[0] === 'web-contents-created').map((call: any[]) => call[1])
    expect(handlers.length).toBeGreaterThan(0)
    const onWebContentsCreated = (...args: unknown[]): void => { for (const handler of handlers) handler(...args) }

    const bgSetHandler = vi.fn()
    onWebContentsCreated(undefined, {
      session: mockedSession.defaultSession,
      getType: () => 'backgroundPage',
      on: vi.fn(),
      setWindowOpenHandler: bgSetHandler
    })
    expect(bgSetHandler).toHaveBeenCalledTimes(1)

    const tabSetHandler = vi.fn()
    onWebContentsCreated(undefined, {
      session: mockedSession.defaultSession,
      getType: () => 'window',
      on: vi.fn(),
      setWindowOpenHandler: tabSetHandler
    })
    expect(tabSetHandler).not.toHaveBeenCalled()
  })
})

describe('extension-host: a tab handed to another window', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
  })

  it('is moved in the library, never removed and added again', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed } = buildShell()
    const wc = { session: mockedSession.defaultSession, isDestroyed: () => false } as unknown as WebContents
    const from = { id: 1 } as unknown as BaseWindow
    const to = { id: 2 } as unknown as BaseWindow
    subscribed.tabCreated(wc, from)

    subscribed.tabClosing({ reason: 'moved', record: { view: { webContents: wc } } })
    subscribed.tabClosed(wc)
    subscribed.tabCreated(wc, to)

    expect(lastInstance.removeTab).not.toHaveBeenCalled()
    expect(lastInstance.addTab).toHaveBeenCalledTimes(1)
    expect(lastInstance.moveTab).toHaveBeenCalledWith(wc, to)
  })

  it('is still removed when it is closed, and added when it is new', () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed } = buildShell()
    const wc = { session: mockedSession.defaultSession, isDestroyed: () => false } as unknown as WebContents
    const win = { id: 1 } as unknown as BaseWindow
    subscribed.tabCreated(wc, win)
    subscribed.tabClosing({ reason: 'closed', record: { view: { webContents: wc } } })
    subscribed.tabClosed(wc)
    expect(lastInstance.removeTab).toHaveBeenCalledWith(wc)
    expect(lastInstance.moveTab).not.toHaveBeenCalled()
  })
})

describe('extension-host: what extensions add to a page\'s right-click menu', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
  })

  it('comes from the library for an ordinary tab, and from nowhere for a tab it does not track', async () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed } = buildShell()
    const { pageMenuItems } = await import('../../shell/page-menu-items.js')
    const tracked = { session: mockedSession.defaultSession, isDestroyed: () => false, getURL: () => 'https://a.example/' } as unknown as WebContents
    const untracked = { session: {}, isDestroyed: () => false, getURL: () => 'https://a.example/' } as unknown as WebContents
    subscribed.tabCreated(tracked, { id: 1 } as unknown as BaseWindow)
    const params = { x: 1, y: 2 } as never

    expect(pageMenuItems(tracked, params)).toEqual([{ label: 'Translate' }])
    expect(lastInstance.getContextMenuItems).toHaveBeenCalledWith(tracked, params)
    expect(pageMenuItems(untracked, params)).toEqual([])
  })

  it('comes from the library for a tab whose site holds Orivon permissions, as for any other', async () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const granted = { broker: { app: { hasGrantsSync: () => true } } } as unknown as SubsystemContext
    const { subscribed } = buildShell(granted)
    const { pageMenuItems } = await import('../../shell/page-menu-items.js')
    const tab = { session: mockedSession.defaultSession, isDestroyed: () => false, getURL: () => 'https://granted.example/' } as unknown as WebContents
    subscribed.tabCreated(tab, { id: 1 } as unknown as BaseWindow)

    expect(pageMenuItems(tab, { x: 1, y: 2 } as never)).toEqual([{ label: 'Translate' }])
  })
})

describe('extension-host: isVisibleExtensionTab, the one rule for a tab an extension can see', () => {
  beforeEach(() => {
    capturedOptions = undefined
    lastInstance = undefined
    getExtension.mockReset()
    internalPageOf.mockReset().mockReturnValue(undefined)
  })

  // The origin of every tab below holds Orivon grants: the rule asks the library's own store and the internal pages, nothing else.
  const granted = { broker: { app: { hasGrantsSync: () => true } } } as unknown as SubsystemContext
  const tabIn = (session: unknown): WebContents => ({ session, isDestroyed: () => false, getURL: () => 'https://granted.example/' }) as unknown as WebContents

  it('is true for a tab the library tracks, a granted site\'s included', async () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed } = buildShell(granted)
    const { isVisibleExtensionTab } = await import('../extension-host.js')
    const tab = tabIn(mockedSession.defaultSession)
    subscribed.tabCreated(tab, { id: 1 } as unknown as BaseWindow)
    expect(isVisibleExtensionTab(tab)).toBe(true)
  })

  it('is false for a tab in a session with no extensions, which the library never learns of', async () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed } = buildShell(granted)
    const { isVisibleExtensionTab } = await import('../extension-host.js')
    const tab = tabIn({ different: true })
    subscribed.tabCreated(tab, { id: 1 } as unknown as BaseWindow)
    expect(isVisibleExtensionTab(tab)).toBe(false)
  })

  it('is false for an Orivon page, tracked or not', async () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { subscribed } = buildShell(granted)
    const { isVisibleExtensionTab } = await import('../extension-host.js')
    const tab = tabIn(mockedSession.defaultSession)
    subscribed.tabCreated(tab, { id: 1 } as unknown as BaseWindow)
    internalPageOf.mockReturnValue('settings')
    expect(isVisibleExtensionTab(tab)).toBe(false)
  })
})
