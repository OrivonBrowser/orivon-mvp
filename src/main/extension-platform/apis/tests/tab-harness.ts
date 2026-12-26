// A tab record, a router and tabs that stand in for the browser: the record tells its notices in the order the real one
// does.
import type { BaseWindow, Extension, WebContents } from 'electron'
import { vi } from 'vitest'
import { hostAccessFor, apiOrHostAccessFor, mayInsertCss } from '../../../extensions/extension-host-access.js'
import { matchesExtensionUrlPattern } from '../../../extensions/url-pattern.js'
import { setExtensionPolicy } from '../../policy.js'
import type { CallHandler, ExtensionCall, HostCallbacks, PlatformCore, RecordNotices, TabRecord } from '../../types.js'
import { installTabs } from '../tabs.js'

export const EXTENSION_ID = 'a'.repeat(32)

export function usePolicy (): void {
  setExtensionPolicy({
    matchesPattern: matchesExtensionUrlPattern,
    maySeeTab: (manifest, url, id, tabId) => apiOrHostAccessFor(id, manifest, 'tabs', url, tabId),
    mayStyleTab: (manifest, url, id, tabId) => mayInsertCss(id, manifest, url, tabId) && hostAccessFor(id, manifest, url, tabId)
  })
}

export function extension (permissions: string[] = [], hosts: string[] = []): Extension {
  return {
    id: EXTENSION_ID,
    url: `chrome-extension://${EXTENSION_ID}/`,
    manifest: { manifest_version: 3, name: 'x', version: '1.0.0', permissions, host_permissions: hosts }
  } as unknown as Extension
}

let nextId = 1

export interface FakeWindow {
  id: number
  isDestroyed: () => boolean
  getSize: () => number[]
  gone: () => void
}

export function fakeWindow (): FakeWindow {
  let destroyed = false
  const id = nextId++
  return {
    get id (): number {
      if (destroyed) throw new TypeError('Object has been destroyed')
      return id
    },
    isDestroyed: () => destroyed,
    getSize: () => [800, 600],
    gone: () => { destroyed = true }
  }
}

export interface PageState {
  /** The document the main frame holds. */
  committed: string
  /** What getURL names. */
  url: string
  title: string
  loading: boolean
}

export function fakeTab (url = 'https://a.example/', over: Partial<PageState> = {}) {
  const state: PageState = { committed: url, url, title: 'T', loading: false, ...over }
  const listeners = new Map<string, Array<(...args: any[]) => void>>()
  let destroyed = false
  const id = nextId++
  const tab = {
    state,
    get id (): number {
      if (destroyed) throw new TypeError('Object has been destroyed')
      return id
    },
    tabId: id,
    audioMuted: false,
    isDestroyed: () => destroyed,
    isCurrentlyAudible: () => false,
    isLoading: () => state.loading,
    getTitle: () => state.title,
    getURL: () => state.url,
    get mainFrame () { return { url: state.committed } },
    on: (name: string, fn: (...args: any[]) => void) => { listeners.set(name, [...(listeners.get(name) ?? []), fn]) },
    listenerCount: (name: string) => listeners.get(name)?.length ?? 0,
    emit: (name: string, ...args: unknown[]) => { for (const fn of listeners.get(name) ?? []) fn({}, ...args) },
    destroy: () => {
      destroyed = true
      for (const fn of listeners.get('destroyed') ?? []) fn()
    },
    setAudioMuted: (muted: boolean) => { tab.audioMuted = muted },
    insertCSS: vi.fn(async () => 'key'),
    loadURL: vi.fn(async () => {}),
    reload: vi.fn(),
    reloadIgnoringCache: vi.fn(),
    navigationHistory: { goBack: vi.fn(), goForward: vi.fn() }
  }
  return tab
}

export type FakeTab = ReturnType<typeof fakeTab>

export function fakeRecord (host: HostCallbacks = {}) {
  const tabs: FakeTab[] = []
  const owner = new Map<FakeTab, FakeWindow>()
  const front = new Map<FakeWindow, FakeTab>()
  const listeners = new Map<string, Array<(...args: any[]) => void>>()
  const state: { current?: FakeWindow, ordinary?: FakeWindow } = {}
  const tell = <K extends keyof RecordNotices>(notice: K, ...args: unknown[]): void => {
    for (const fn of listeners.get(notice) ?? []) fn(...args)
  }
  const windows = (): FakeWindow[] => [...new Set(owner.values())].filter((w) => !w.isDestroyed())
  const takeFront = (window: FakeWindow, tab: FakeTab | undefined): void => {
    if (tab === undefined) front.delete(window)
    else front.set(window, tab)
    tell('front-changed', window, tab)
  }
  const add = (tab: FakeTab, window: FakeWindow): void => {
    if (tabs.includes(tab)) return
    const known = windows().includes(window)
    tabs.push(tab)
    owner.set(tab, window)
    state.current ??= window
    state.ordinary ??= window
    if (!known) tell('window-added', window)
    if (front.get(window) === undefined) takeFront(window, tab)
    tell('tab-added', tab, window)
  }
  const select = (tab: FakeTab): void => {
    const window = owner.get(tab)
    if (window === undefined || window.isDestroyed() || front.get(window) === tab) return
    takeFront(window, tab)
  }
  const remove = (tab: FakeTab, closing = false): void => {
    const window = owner.get(tab)
    if (window === undefined || !tabs.includes(tab)) return
    tabs.splice(tabs.indexOf(tab), 1)
    owner.delete(tab)
    const windowId = window.isDestroyed() ? -1 : window.id
    if (front.get(window) === tab) takeFront(window, undefined)
    host.removeTab?.(tab as unknown as WebContents, window as unknown as BaseWindow)
    tell('tab-removed', tab.tabId, windowId, closing)
  }
  const move = (tab: FakeTab, to: FakeWindow): void => {
    const from = owner.get(tab)
    if (from === undefined || from === to) return
    owner.set(tab, to)
    if (front.get(from) === tab) takeFront(from, undefined)
    if (front.get(to) === undefined) takeFront(to, tab)
    tell('tab-moved', tab, { id: from.id }, to)
  }
  const created: Array<Record<string, unknown>> = []
  const record = {
    tabs: () => [...tabs],
    windows,
    tabById: (id: number) => tabs.find((tab) => tab.tabId === id && !tab.isDestroyed()),
    windowById: (id: number) => windows().find((w) => w.id === id),
    windowOf: (tab: FakeTab) => {
      const window = owner.get(tab)
      return window?.isDestroyed() === true ? undefined : window
    },
    frontTab: (window: FakeWindow) => window.isDestroyed() ? undefined : front.get(window),
    currentWindow: () => state.current,
    lastOrdinaryWindow: () => state.ordinary,
    add,
    move,
    remove,
    select,
    clearFront: (window: FakeWindow) => { if (front.has(window)) takeFront(window, undefined) },
    focusWindow: (window: FakeWindow) => { state.current = window },
    createTab: async (details: Record<string, unknown>) => {
      created.push(details)
      const tab = fakeTab((details['url'] as string | undefined) ?? 'https://new.example/')
      add(tab, state.current ?? fakeWindow())
      return tab
    },
    createWindow: async () => undefined,
    removeWindow: () => {},
    on: (notice: string, fn: (...args: any[]) => void) => { listeners.set(notice, [...(listeners.get(notice) ?? []), fn]) }
  }
  return { record, state, created }
}

export function setup (options: { host?: HostCallbacks, permissions?: string[], hosts?: string[] } = {}) {
  usePolicy()
  const host = options.host ?? {}
  const handlers = new Map<string, CallHandler>()
  const events: Array<[string, ...any[]]> = []
  const router = {
    handle: (name: string, run: CallHandler) => { handlers.set(name, run) },
    handleToolbar: () => {},
    send: (_id: string | undefined, name: string, ...args: unknown[]) => { events.push([name, ...args]) }
  }
  const { record, state, created } = fakeRecord(host)
  const windowsOfPages = new Map<unknown, FakeWindow>()
  const core = { session: {}, host, record: record as unknown as TabRecord, router } as unknown as PlatformCore
  const details = installTabs(core, (call) => windowsOfPages.get(call.sender) as unknown as BaseWindow | undefined)
  const asked = extension(options.permissions ?? ['tabs'], options.hosts)
  const call = (name: string, ...args: unknown[]): any => callFrom({}, name, ...args)
  const callFrom = (sender: unknown, name: string, ...args: unknown[]): any =>
    handlers.get(name)?.({ type: 'frame', sender, extension: asked } as unknown as ExtensionCall, ...args)
  const named = (name: string): any[][] => events.filter((event) => event[0] === name).map((event) => event.slice(1))
  const add = (tab: FakeTab, window: FakeWindow): void => { record.add(tab, window) }
  return { record, state, created, events, named, call, callFrom, details, extension: asked, windowsOfPages, add, handlers }
}
