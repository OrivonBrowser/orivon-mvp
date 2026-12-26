// A session, a tab record and a router that exist only in memory, around the real `installAction`.
import { vi } from 'vitest'
import { resetExtensionPolicy, setExtensionPolicy, type ExtensionPolicy } from '../../policy.js'
import type { ContextMenus, ExtensionPopup, PlatformCore, PopupRequest, TabDetailsSource, ToolbarActions } from '../../types.js'
import { installAction } from '../action.js'

export const A = 'a'.repeat(32)
export const B = 'b'.repeat(32)
export const ANCHOR = { x: 1, y: 2, width: 3, height: 4 }

export interface FakePopup extends ExtensionPopup { readonly request: PopupRequest }

/** Every popup made since the last rig, newest last. */
export const popups: FakePopup[] = []

/** Stands for `popup/popup.ts`. */
export function fakeCreatePopup (request: PopupRequest, created: (popup: ExtensionPopup) => void): ExtensionPopup {
  let destroyed = false
  const closed: Array<() => void> = []
  const popup: FakePopup = {
    request,
    extensionId: request.extensionId,
    webContents: { isDestroyed: () => destroyed } as never,
    get parent () { return destroyed ? undefined : request.parent },
    isDestroyed: () => destroyed,
    destroy: () => {
      if (destroyed) return
      destroyed = true
      for (const listener of closed) listener()
    },
    onClosed: (listener) => { closed.push(listener) }
  }
  popups.push(popup)
  created(popup)
  return popup
}

type Listener = (...args: any[]) => void
export function emitter (): { on: (name: string, run: Listener) => void, once: (name: string, run: Listener) => void, emit: (name: string, ...args: unknown[]) => void, count: (name: string) => number } {
  const heard = new Map<string, Listener[]>()
  const on = (name: string, run: Listener): void => { heard.set(name, [...heard.get(name) ?? [], run]) }
  return { on, once: on, emit: (name, ...args) => { for (const run of heard.get(name) ?? []) run(...args) }, count: (name) => heard.get(name)?.length ?? 0 }
}

export const fakeWindow = (id: number): any => {
  const window = { id, destroyed: false, isDestroyed: () => window.destroyed, getSize: () => [800, 600] }
  return window
}

export function fakeContents (id: number): any {
  const events = emitter()
  const contents = { id, destroyed: false, isDestroyed: () => contents.destroyed, send: vi.fn(), ...events }
  return contents
}

export function extensionOf (id: string, manifest: Record<string, unknown> = {}, name = id[0] === 'a' ? 'Alpha' : 'Beta'): any {
  return { id, name, path: `/extensions/${id}`, manifest: { manifest_version: 3, name, version: '1', action: {}, ...manifest } }
}

export function rig (options: { extensions?: any[], policy?: Partial<ExtensionPolicy> } = {}): any {
  resetExtensionPolicy()
  popups.length = 0
  const extensions = new Map<string, any>((options.extensions ?? [extensionOf(A), extensionOf(B)]).map((each) => [each.id, each]))
  const sessionEvents = emitter()
  const session: any = { extensions: { ...sessionEvents, getExtension: (id: string) => extensions.get(id) ?? null } }

  const windows = new Map<number, any>()
  const tabs = new Map<number, any>()
  const front = new Map<unknown, any>()
  const windowOfTab = new Map<unknown, any>()
  const notices = emitter()
  const state = { current: undefined as any, frontTracked: false }
  const record: any = {
    on: notices.on,
    tabById: (id: number) => tabs.get(id),
    windowById: (id: number) => windows.get(id),
    windowOf: (tab: unknown) => windowOfTab.get(tab),
    frontTab: (window: unknown) => front.get(window),
    currentWindow: () => state.current,
    createTab: vi.fn(async () => undefined)
  }

  const handlers = new Map<string, (call: any, ...args: any[]) => any>()
  const toolbarCalls = new Map<string, (sender: any, ...args: any[]) => any>()
  const router: any = {
    handle: (name: string, run: any) => { handlers.set(name, run) },
    handleToolbar: (name: string, run: any) => { toolbarCalls.set(name, run) },
    send: vi.fn()
  }

  const toolbarWindows = new Map<unknown, any>()
  const host = { windowOf: (contents: unknown) => toolbarWindows.get(contents), frontTracked: () => state.frontTracked }
  const core: PlatformCore = { session, host, record, router }
  const details: TabDetailsSource = { asInvoked: vi.fn((_extension: unknown, tab: any) => ({ id: tab.id })) } as never
  const menus: Pick<ContextMenus, 'actionItems'> = { actionItems: vi.fn(() => []) }
  const popupCreated = vi.fn()
  if (options.policy !== undefined) setExtensionPolicy(options.policy)
  const actions: ToolbarActions = installAction(core, details, menus, popupCreated)

  const window = (id: number): any => {
    const made = fakeWindow(id)
    windows.set(id, made)
    state.current ??= made
    return made
  }
  const main = window(1)
  const toolbar = fakeContents(100)
  toolbarWindows.set(toolbar, main)
  const tab = (id: number, at: any = main): any => {
    const made = fakeContents(id)
    tabs.set(id, made)
    windowOfTab.set(made, at)
    front.set(at, made)
    notices.emit('tab-added', made, at)
    return made
  }
  const call = (name: string, detail?: unknown, id = A): any =>
    handlers.get(`browserAction.${name}`)!({ type: 'frame', sender: {}, extension: extensions.get(id) ?? extensionOf(id) }, detail)
  const toolbarCall = (name: string, value?: unknown, sender: any = toolbar): any => toolbarCalls.get(name)!(sender, value)
  const press = (value: object = {}, sender: any = toolbar): any =>
    toolbarCall('press', { kind: 'click', extensionId: A, tabId: -1, anchor: ANCHOR, ...value }, sender)

  return { actions, session, sessionEvents, extensions, record, router, handlers, toolbarCalls, state, front, notices, host, toolbarWindows, details, menus, popupCreated, main, toolbar, window, tab, call, toolbarCall, press }
}
