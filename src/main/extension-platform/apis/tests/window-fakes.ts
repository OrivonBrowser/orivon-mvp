// A record, a router and windows without a browser, for the tests of `chrome.windows` and `chrome.webNavigation`.
import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import type { CallHandler, ExtensionCall, HandlerOptions, HostCallbacks, PlatformCore, TabDetails, TabDetailsSource } from '../../types.js'

let nextId = 1

export function fakeWindow (): any {
  const events = new EventEmitter()
  const state = { focused: false, destroyed: false, maximized: false, minimized: false, fullscreen: false, position: [0, 0], size: [800, 600] }
  const id = nextId++
  const window: any = Object.assign(events, {
    state,
    isDestroyed: () => state.destroyed,
    isFocused: () => state.focused,
    getPosition: () => state.position,
    getSize: () => state.size,
    isMaximized: () => state.maximized,
    isMinimized: () => state.minimized,
    isFullScreen: () => state.fullscreen,
    isAlwaysOnTop: () => false,
    maximize: vi.fn(),
    minimize: vi.fn(),
    restore: vi.fn(),
    setFullScreen: vi.fn(),
    end: () => { state.destroyed = true; events.emit('closed') }
  })
  Object.defineProperty(window, 'id', { get: () => { if (state.destroyed) throw new TypeError('Object has been destroyed'); return id } })
  return window
}

export function fakeTab (url = 'https://a.example/'): any {
  return Object.assign(new EventEmitter(), { id: nextId++, url, isDestroyed: () => false })
}

export function setup (host: HostCallbacks = {}) {
  const tabs = new Map<any, any>()
  const windows: any[] = []
  const notices = new EventEmitter()
  const handlers = new Map<string, { run: CallHandler, permission: string | undefined }>()
  const events: Array<[string, any]> = []
  const current: { window: any, caller: any } = { window: undefined, caller: undefined }

  const record = {
    tabs: () => [...tabs.keys()],
    windows: () => windows.filter((window) => !window.isDestroyed()),
    tabById: (id: number) => [...tabs.keys()].find((tab) => tab.id === id),
    windowById: (id: number) => windows.find((window) => !window.isDestroyed() && window.id === id),
    windowOf: (tab: any) => tabs.get(tab),
    currentWindow: () => current.window,
    createWindow: vi.fn(async (details: unknown) => await host.createWindow?.(details as never)),
    removeWindow: vi.fn((window: any) => {
      windows.splice(windows.indexOf(window), 1)
      if (host.removeWindow === undefined) window.end()
      else host.removeWindow(window)
    }),
    on: (name: string, listener: (...args: any[]) => void) => { notices.on(name, listener) }
  }
  const router = {
    handle: (name: string, run: CallHandler, options?: HandlerOptions) => { handlers.set(name, { run, permission: options?.permission }) },
    send: (_extensionId: string | undefined, event: string, value: unknown) => { events.push([event, value]) }
  }
  const core = { session: { isPersistent: () => true }, host, record, router } as unknown as PlatformCore

  // An extension holding `tabs` sees everything; any other sees no address and no title.
  const known = new Map<any, TabDetails>()
  const details = {
    cached: (tab: any) => known.get(tab),
    seenBy: (extension: any, tab: TabDetails) => extension.manifest.permissions.includes('tabs') ? { ...tab } : { id: tab.id }
  } as unknown as TabDetailsSource

  const caller = (permissions: string[] = []): ExtensionCall =>
    ({ type: 'frame', sender: {}, extension: { id: 'x', url: 'chrome-extension://x/', manifest: { permissions } } }) as never

  return {
    core,
    details,
    record,
    windows,
    events,
    handlers,
    current,
    callerWindow: () => current.caller,
    call: (name: string, ...args: unknown[]): any => handlers.get(name)?.run(caller(), ...args),
    callWith: (permissions: string[], name: string, ...args: unknown[]): any => handlers.get(name)?.run(caller(permissions), ...args),
    sent: (name: string): any[] => events.filter(([event]) => event === name).map(([, value]) => value),
    /** As the record does it: the window is told of before the tab's details exist. */
    add: (window: any, tab: any = fakeTab()) => {
      const fresh = !windows.includes(window)
      tabs.set(tab, window)
      if (fresh) { windows.push(window); notices.emit('window-added', window) }
      known.set(tab, { id: tab.id, url: tab.url, title: 'Secret' } as TabDetails)
      return tab
    },
    notice: (name: string, ...args: unknown[]) => { notices.emit(name, ...args) }
  }
}
