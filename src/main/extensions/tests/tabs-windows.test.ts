import { beforeEach, describe, expect, it, vi } from 'vitest'

// The real ExtensionStore and TabsAPI over fake windows and tabs: which window a
// chrome.tabs call means, which tab is active in each window, and the events a tab's
// coming and going announce (UPSTREAM.md patch 65).
const popupParents = new Map<unknown, unknown>()
vi.mock('electron', () => ({
  BrowserWindow: {
    fromWebContents: (wc: unknown) => (popupParents.has(wc) ? { getParentWindow: () => popupParents.get(wc) } : null),
    getAllWindows: () => []
  },
  BaseWindow: { getAllWindows: () => [] },
  webContents: { fromId: () => ({}) },
  nativeImage: {}
}))

const { ExtensionStore } = await import('../../../../vendor/electron-chrome-extensions/src/browser/store.js')
const { TabsAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/tabs.js')
const { WindowsAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/windows.js')

let nextId = 1
function fakeWindow (): any {
  return { id: nextId++, isDestroyed: () => false, getSize: () => [800, 600], on: vi.fn(), once: vi.fn() }
}

function fakeTab (): any {
  const handlers = new Map<string, Array<() => void>>()
  const tab: any = {
    id: nextId++,
    isDestroyed: () => false,
    isCurrentlyAudible: () => false,
    audioMuted: false,
    isLoading: () => false,
    getTitle: () => 'T',
    getURL: () => 'https://a.example/',
    getType: () => 'window',
    favicon: undefined,
    on: (name: string, fn: () => void) => { handlers.set(name, [...(handlers.get(name) ?? []), fn]) },
    once: (name: string, fn: () => void) => { handlers.set(name, [...(handlers.get(name) ?? []), fn]) },
    off: vi.fn(),
    destroy: () => { for (const fn of handlers.get('destroyed') ?? []) fn() }
  }
  return tab
}

function setup (impl: Record<string, unknown> = {}): { store: any, tabs: any, call: (name: string, event: unknown, ...args: unknown[]) => any, events: Array<[string, ...unknown[]]>, handlers: Map<string, (...args: any[]) => unknown> } {
  const handlers = new Map<string, (...args: any[]) => unknown>()
  const events: Array<[string, ...unknown[]]> = []
  const router = {
    apiHandler: () => (name: string, fn: (...args: any[]) => unknown) => { handlers.set(name, fn) },
    broadcastEvent: (name: string, ...args: unknown[]) => { events.push([name, ...args]) }
  }
  const store = new ExtensionStore(impl as never)
  const tabs = new TabsAPI({ router, store, session: {} } as never)
  return { store, tabs, events, handlers, call: (name, event, ...args) => handlers.get(name)?.(event, ...args) }
}

const extensionEvent = (sender: unknown = {}): any => ({ type: 'frame', sender, extension: { id: 'x', manifest: {} } })

beforeEach(() => { popupParents.clear() })

describe('chrome.tabs.query with a window filter', () => {
  function twoWindows (): { a: any, b: any, tabA: any, tabB: any, ctl: ReturnType<typeof setup> } {
    const ctl = setup()
    const a = fakeWindow()
    const b = fakeWindow()
    const tabA = fakeTab()
    const tabB = fakeTab()
    ctl.store.addTab(tabA, a)
    ctl.store.addTab(tabB, b)
    return { a, b, tabA, tabB, ctl }
  }

  it('answers the window a popup hangs under for currentWindow, not the last focused one', () => {
    const { a, b, tabA, tabB, ctl } = twoWindows()
    ctl.store.lastFocusedWindowId = a.id
    const popup = {}
    popupParents.set(popup, b)
    const result = ctl.call('tabs.query', extensionEvent(popup), { active: true, currentWindow: true })
    expect(result.map((t: any) => t.id)).toEqual([tabB.id])
    expect(tabA.id).not.toBe(tabB.id)
  })

  it('answers the window of the tab the call comes from', () => {
    const { b, tabA, ctl } = twoWindows()
    ctl.store.lastFocusedWindowId = b.id
    const result = ctl.call('tabs.query', extensionEvent(tabA), { currentWindow: true })
    expect(result.map((t: any) => t.id)).toEqual([tabA.id])
  })

  it('falls back to the last focused window for a caller with no window of its own', () => {
    const { b, tabB, ctl } = twoWindows()
    ctl.store.lastFocusedWindowId = b.id
    const result = ctl.call('tabs.query', extensionEvent(), { currentWindow: true })
    expect(result.map((t: any) => t.id)).toEqual([tabB.id])
  })

  it('keeps the tabs outside the window for currentWindow false', () => {
    const { b, tabA, ctl } = twoWindows()
    ctl.store.lastFocusedWindowId = b.id
    const result = ctl.call('tabs.query', extensionEvent(), { currentWindow: false })
    expect(result.map((t: any) => t.id)).toEqual([tabA.id])
  })

  it('answers the last focused window for lastFocusedWindow', () => {
    const { a, tabA, ctl } = twoWindows()
    ctl.store.lastFocusedWindowId = a.id
    const result = ctl.call('tabs.query', extensionEvent(), { lastFocusedWindow: true })
    expect(result.map((t: any) => t.id)).toEqual([tabA.id])
  })
})

describe('the window of a side panel page (UPSTREAM.md patch 70)', () => {
  function withPanel (): { a: any, b: any, tabA: any, tabB: any, panel: object, ctl: ReturnType<typeof setup>, current: () => any } {
    const panel = {}
    const owners = new Map<unknown, unknown>()
    const ctl = setup({ windowOf: (wc: unknown) => owners.get(wc) })
    const a = fakeWindow()
    const b = fakeWindow()
    const tabA = fakeTab()
    const tabB = fakeTab()
    ctl.store.addTab(tabA, a)
    ctl.store.addTab(tabB, b)
    ctl.store.lastFocusedWindowId = a.id
    owners.set(panel, b)
    const handlers = new Map<string, (...args: any[]) => unknown>()
    const router = { apiHandler: () => (name: string, fn: (...args: any[]) => unknown) => { handlers.set(name, fn) } }
    const session = { isPersistent: () => true }
    new WindowsAPI({ router, store: ctl.store, session } as never)
    for (const window of [a, b]) Object.assign(window, { isFocused: () => false, getPosition: () => [0, 0], isMaximized: () => false, isMinimized: () => false, isFullScreen: () => false, isAlwaysOnTop: () => false })
    return { a, b, tabA, tabB, panel, ctl, current: () => handlers.get('windows.getCurrent')?.(extensionEvent(panel), {}) }
  }

  it('is the window chrome.tabs.query means by currentWindow, not the last focused one', () => {
    const { tabB, panel, ctl } = withPanel()
    const result = ctl.call('tabs.query', extensionEvent(panel), { active: true, currentWindow: true })
    expect(result.map((t: any) => t.id)).toEqual([tabB.id])
  })

  it('is the window chrome.windows.getCurrent answers', () => {
    const { b, current } = withPanel()
    expect(current().id).toBe(b.id)
  })

  it('leaves a caller the host knows no window for on the last focused window', () => {
    const { a, ctl } = withPanel()
    const result = ctl.call('tabs.query', extensionEvent({}), { active: true, currentWindow: true })
    expect(result).toHaveLength(1)
    expect(ctl.store.lastFocusedWindowId).toBe(a.id)
  })
})

describe('which tab is active in each window', () => {
  it('leaves the active tab of another window active when a tab is activated', () => {
    const { store, tabs, call } = setup()
    const a = fakeWindow()
    const b = fakeWindow()
    const tabA = fakeTab()
    const tabB = fakeTab()
    const tabB2 = fakeTab()
    store.addTab(tabA, a)
    store.addTab(tabB, b)
    store.addTab(tabB2, b)
    tabs.onActivated(tabB2.id)
    const active = call('tabs.query', extensionEvent(), { active: true }).map((t: any) => t.id)
    expect(active.sort()).toEqual([tabA.id, tabB2.id].sort())
  })

  it('reports no tab active in a window the host says has none in front (UPSTREAM.md patch 76)', () => {
    const { store, call } = setup()
    const win = fakeWindow()
    const other = fakeWindow()
    const tab = fakeTab()
    const elsewhere = fakeTab()
    store.addTab(tab, win)
    store.addTab(elsewhere, other)
    call('tabs.query', extensionEvent(), {})
    store.clearActiveTab(win)
    expect(call('tabs.query', extensionEvent(), { active: true }).map((t: any) => t.id)).toEqual([elsewhere.id])
    expect(call('tabs.query', extensionEvent(), { active: false }).map((t: any) => t.id)).toEqual([tab.id])
  })

  it('gives the front place to a tab added after the window had none in front, with the old one inactive', () => {
    const { store, tabs, call } = setup()
    const win = fakeWindow()
    const old = fakeTab()
    const fresh = fakeTab()
    store.addTab(old, win)
    store.clearActiveTab(win)
    store.addTab(fresh, win)
    tabs.onActivated(fresh.id)
    expect(call('tabs.query', extensionEvent(), { active: true }).map((t: any) => t.id)).toEqual([fresh.id])
  })

  it('keeps the front tab when another opens behind it, and says nothing of the new one', () => {
    const { store, events } = setup()
    const win = fakeWindow()
    const front = fakeTab()
    const behind = fakeTab()
    store.addTab(front, win)
    events.length = 0
    store.addTab(behind, win)
    expect(store.getActiveTabFromWindow(win)).toBe(front)
    expect(events.filter((e) => e[0] === 'tabs.onActivated')).toEqual([])
  })

  it('announces the first tab of a window as activated', () => {
    const { store, events } = setup()
    const win = fakeWindow()
    const first = fakeTab()
    store.addTab(first, win)
    expect(events.filter((e) => e[0] === 'tabs.onActivated')).toEqual([['tabs.onActivated', { tabId: first.id, windowId: win.id }]])
  })

  it('hands the front place to a view that replaces the front tab, and to a page that comes back', () => {
    const { store, events } = setup()
    const win = fakeWindow()
    const app = fakeTab()
    const site = fakeTab()
    store.addTab(app, win)
    store.removeTab(app)
    store.addTab(site, win)
    expect(store.getActiveTabFromWindow(win)).toBe(site)
    store.removeTab(site)
    store.addTab(app, win)
    expect(store.getActiveTabFromWindow(win)).toBe(app)
    expect(events.filter((e) => e[0] === 'tabs.onActivated').at(-1)).toEqual(['tabs.onActivated', { tabId: app.id, windowId: win.id }])
  })
})

describe('a window that ended with no close (UPSTREAM.md patch 77)', () => {
  /** What Electron does to a destroyed window: every read of it, its id included, throws. */
  function endWindow (win: any): void {
    win.isDestroyed = () => true
    Object.defineProperty(win, 'id', { get: () => { throw new TypeError('Object has been destroyed') } })
  }

  it('brings no tab of it to the front, announces nothing, and does not throw', () => {
    const { store, tabs, call, events } = setup()
    const win = fakeWindow()
    const front = fakeTab()
    const behind = fakeTab()
    store.addTab(front, win)
    store.addTab(behind, win)
    call('tabs.query', extensionEvent(), {})
    events.length = 0
    endWindow(win)

    expect(() => { tabs.onActivated(behind.id) }).not.toThrow()
    expect(() => { store.setActiveTab(behind) }).not.toThrow()

    expect(events.filter((e) => e[0] === 'tabs.onActivated')).toEqual([])
  })

  it('answers no window for its tabs', () => {
    const { store } = setup()
    const win = fakeWindow()
    const tab = fakeTab()
    store.addTab(tab, win)
    expect(store.liveWindowOf(tab)).toBe(win)

    endWindow(win)

    expect(store.liveWindowOf(tab)).toBeUndefined()
  })
})

describe('chrome.tabs.remove', () => {
  it('announces the removal once, with the window the tab was in', () => {
    const { store, call, events } = setup({ removeTab: (tab: any) => { tab.destroy() } })
    const win = fakeWindow()
    const tab = fakeTab()
    store.addTab(tab, win)
    call('tabs.remove', extensionEvent(), tab.id)
    const removed = events.filter((e) => e[0] === 'tabs.onRemoved')
    expect(removed).toEqual([['tabs.onRemoved', tab.id, { windowId: win.id, isWindowClosing: false }]])
  })
})

describe('a tab handed to another window', () => {
  it('keeps its window id current and says it was detached and attached', () => {
    const { store, call, events } = setup()
    const a = fakeWindow()
    const b = fakeWindow()
    const tab = fakeTab()
    const other = fakeTab()
    store.addTab(tab, a)
    store.addTab(other, b)
    events.length = 0
    store.moveTab(tab, b)
    expect(call('tabs.get', extensionEvent(), tab.id).windowId).toBe(b.id)
    expect(call('tabs.query', extensionEvent(), { windowId: b.id }).map((t: any) => t.id).sort()).toEqual([tab.id, other.id].sort())
    expect(events.filter((e) => e[0] === 'tabs.onDetached' || e[0] === 'tabs.onAttached')).toEqual([
      ['tabs.onDetached', tab.id, { oldWindowId: a.id, oldPosition: 0 }],
      ['tabs.onAttached', tab.id, { newWindowId: b.id, newPosition: 0 }]
    ])
  })

  it('does not drop what an extension set for the tab', () => {
    const { store } = setup()
    const removed = vi.fn()
    store.on('tab-removed', removed)
    const a = fakeWindow()
    const b = fakeWindow()
    const tab = fakeTab()
    store.addTab(tab, a)
    store.moveTab(tab, b)
    expect(removed).not.toHaveBeenCalled()
  })
})

describe('the windows an extension can tell apart (UPSTREAM.md patch 75)', () => {
  function withWindows (types: Map<unknown, 'normal' | 'popup'>) {
    const updated: unknown[] = []
    const ctl = setup({ windowType: (w: unknown) => types.get(w) ?? 'normal', updateWindow: (_w: unknown, props: unknown) => { updated.push(props) } })
    const normal = fakeWindow()
    const popup = fakeWindow()
    types.set(popup, 'popup')
    ctl.store.addTab(fakeTab(), normal)
    ctl.store.addTab(fakeTab(), popup)
    const handlers = new Map<string, (...args: any[]) => any>()
    const router = { apiHandler: () => (name: string, fn: (...args: any[]) => unknown) => { handlers.set(name, fn) }, broadcastEvent: vi.fn() }
    new WindowsAPI({ router, store: ctl.store, session: { isPersistent: () => true } } as never)
    for (const [i, window] of [normal, popup].entries()) {
      Object.assign(window, {
        isFocused: () => false, getPosition: () => [0, 0], isMaximized: () => false, isMinimized: () => false, isFullScreen: () => false,
        isAlwaysOnTop: () => false, maximize: vi.fn(), minimize: vi.fn(), restore: vi.fn()
      })
      void i
    }
    ctl.store.lastFocusedWindowId = popup.id
    return { normal, popup, updated, call: (name: string, ...args: unknown[]) => handlers.get(name)?.(extensionEvent(), ...args) }
  }

  it('reports the type the host gives, and normal where it gives none', () => {
    const { normal, popup, call } = withWindows(new Map())
    expect(call('windows.get', normal.id).type).toBe('normal')
    expect(call('windows.get', popup.id).type).toBe('popup')
    expect(call('windows.getAll').map((w: any) => w.type).sort()).toEqual(['normal', 'popup'])
  })

  it('lists only the windows of the types asked for', () => {
    const { normal, popup, call } = withWindows(new Map())
    expect(call('windows.getAll', { windowTypes: ['popup'] }).map((w: any) => w.id)).toEqual([popup.id])
    expect(call('windows.getAll', { windowTypes: ['normal'] }).map((w: any) => w.id)).toEqual([normal.id])
    expect(call('windows.getAll', { windowTypes: ['normal', 'popup'] })).toHaveLength(2)
    expect(call('windows.getAll', { windowTypes: [] })).toHaveLength(2)
  })

  it('answers the last focused window of the types asked for', () => {
    const { normal, popup, call } = withWindows(new Map())
    expect(call('windows.getLastFocused').id).toBe(popup.id)
    expect(call('windows.getLastFocused', { windowTypes: ['popup'] }).id).toBe(popup.id)
    expect(call('windows.getLastFocused', { windowTypes: ['normal'] }).id).toBe(normal.id)
  })

  describe('windows.update', () => {
    it.each([
      [{ state: 'maximized', left: 10 }],
      [{ state: 'minimized', width: 600 }],
      [{ state: 'fullscreen', top: 0 }],
      [{ state: 'minimized', focused: true }],
      [{ state: 'maximized', focused: false }],
      [{ state: 'fullscreen', focused: false }]
    ])('refuses %j, and changes nothing', async (props) => {
      const { normal, updated, call } = withWindows(new Map())
      await expect(call('windows.update', normal.id, props)).rejects.toThrow(/Invalid value for/)
      expect(normal.maximize).not.toHaveBeenCalled()
      expect(normal.minimize).not.toHaveBeenCalled()
      expect(updated).toEqual([])
    })

    it.each([
      [{ state: 'normal', left: 10, top: 20 }],
      [{ state: 'maximized', focused: true }],
      [{ state: 'minimized', focused: false }],
      [{ left: 10, focused: true, drawAttention: true }]
    ])('accepts %j', async (props) => {
      const { normal, updated, call } = withWindows(new Map())
      await call('windows.update', normal.id, props)
      expect(updated).toEqual([props])
    })
  })
})

describe('chrome.windows answers', () => {
  function movable (): any {
    const handlers = new Map<string, () => void>()
    const state = { focused: false, position: [0, 0], size: [800, 600] }
    return Object.assign(fakeWindow(), {
      state,
      handlers,
      on: (name: string, fn: () => void) => { handlers.set(name, fn) },
      getPosition: () => state.position,
      getSize: () => state.size,
      isFocused: () => state.focused,
      isMaximized: () => false,
      isMinimized: () => false,
      isFullScreen: () => false,
      isAlwaysOnTop: () => false
    })
  }

  function withWindows (): { ctl: ReturnType<typeof setup>, win: any, tab: any } {
    const ctl = setup()
    new WindowsAPI({ router: { apiHandler: () => (name: string, fn: (...args: any[]) => unknown) => { ctl.handlers.set(name, fn) }, broadcastEvent: (name: string, ...args: unknown[]) => { ctl.events.push([name, ...args]) } }, store: ctl.store, session: { isPersistent: () => true } } as never)
    const win = movable()
    const tab = fakeTab()
    ctl.store.addTab(tab, win)
    return { ctl, win, tab }
  }

  it('lists the tabs, the focus and the bounds a window has now', () => {
    const { ctl, win, tab } = withWindows()
    Object.assign(win.state, { focused: true, position: [5, 6], size: [300, 200] })
    const [first] = ctl.call('windows.getAll', extensionEvent(), { populate: true })
    expect(first).toMatchObject({ focused: true, left: 5, top: 6, width: 300, height: 200 })
    expect(first.tabs.map((t: any) => t.id)).toEqual([tab.id])
  })

  it('leaves out a window that is destroyed', () => {
    const { ctl, win } = withWindows()
    win.isDestroyed = () => true
    expect(ctl.call('windows.getAll', extensionEvent())).toEqual([])
  })

  it('announces new bounds on a resize and on a move', () => {
    const { ctl, win } = withWindows()
    win.state.size = [100, 100]
    win.handlers.get('resize')?.()
    win.state.position = [9, 9]
    win.handlers.get('move')?.()
    const changes = ctl.events.filter(([name]) => name === 'windows.onBoundsChanged').map(([, details]) => details)
    expect(changes).toMatchObject([{ width: 100 }, { left: 9 }])
  })
})
