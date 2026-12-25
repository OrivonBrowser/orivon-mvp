import { describe, expect, it, vi } from 'vitest'
import { createApiContext, installExtensionApis, type ExtensionApiDeps } from '../api-context.js'
import type { ExtensionApiModule } from '../api-types.js'
import { createExtensionPrefsStore } from '../../extension-prefs-runner.js'
import { eventListenerFilter } from '../../extension-event-filter.js'
import { installPermissionCheck } from '../../extension-permission-check.js'

vi.mock('electron', () => ({ session: { defaultSession: { extensions: { getExtension: () => ({ manifest: { permissions: [] } }) } } } }))

const ID = 'a'.repeat(32)

function fakeDeps (over: Partial<ExtensionApiDeps> = {}) {
  const handlers = new Map<string, { run: (...a: any[]) => unknown, opts: Record<string, unknown> }>()
  const sendEvent = vi.fn()
  const host = {
    getRouter: () => ({
      apiHandler: () => (name: string, run: (...a: any[]) => unknown, opts: Record<string, unknown>) => { handlers.set(name, { run, opts }) },
      sendEvent
    })
  }
  const deps: ExtensionApiDeps = {
    host: host as never,
    hostFor: () => undefined,
    session: { extensions: { getExtension: (id: string) => (id === ID ? { manifest: { manifest_version: 3, name: 'x', version: '1.0.0', host_permissions: ['https://a.example/*'] } } : null) } } as never,
    userDataPath: '/data',
    shell: () => undefined,
    extensions: () => undefined,
    prefs: createExtensionPrefsStore(null),
    held: () => true,
    webContentsFromId: () => undefined,
    visibleTab: () => true,
    popupParent: () => undefined,
    ...over
  }
  return { deps, handlers, sendEvent }
}

const MODULE: ExtensionApiModule = { name: 'ns', permission: 'ns-perm', install: () => {} }

describe('createApiContext: handle', () => {
  it('registers on the router with the module permission by default', () => {
    const { deps, handlers } = fakeDeps()
    const run = vi.fn()
    createApiContext(deps, MODULE).handle('ns.get', run)
    expect(handlers.get('ns.get')).toEqual({ run, opts: { permission: 'ns-perm' } })
  })

  it('lets one handler name its own permission, or none at all', () => {
    const { deps, handlers } = fakeDeps()
    const ctx = createApiContext(deps, MODULE)
    ctx.handle('ns.a', vi.fn(), { permission: 'other' })
    ctx.handle('ns.b', vi.fn(), { permission: undefined })
    expect(handlers.get('ns.a')?.opts).toEqual({ permission: 'other' })
    expect(handlers.get('ns.b')?.opts).toEqual({})
  })

  it('registers a module with no permission without one', () => {
    const { deps, handlers } = fakeDeps()
    createApiContext(deps, { name: 'open', install: () => {} }).handle('open.x', vi.fn())
    expect(handlers.get('open.x')?.opts).toEqual({})
  })

  it('sends events through the router', () => {
    const { deps, sendEvent } = fakeDeps()
    createApiContext(deps, MODULE).sendEvent(ID, 'ns.onX', 1, 2)
    expect(sendEvent).toHaveBeenCalledWith(ID, 'ns.onX', 1, 2)
  })
})

describe('createApiContext: tab lookup', () => {
  function shellWith (contents: object | undefined, found: object | null) {
    const windows = { findTab: vi.fn(() => found), focused: vi.fn(), all: vi.fn(() => []) }
    return { deps: fakeDeps({ shell: () => ({ windows }) as never, webContentsFromId: () => contents as never }).deps, windows }
  }

  it('resolves a library tab id to its contents, window and shell tab id', () => {
    const contents = { isDestroyed: () => false }
    const window = { name: 'w' }
    const { deps } = shellWith(contents, { window, tabId: 't1' })
    expect(createApiContext(deps, MODULE).tab(5)).toEqual({ contents, window, id: 't1' })
  })

  it('refuses anything that is not a non-negative integer, and a destroyed or untracked tab', () => {
    const { deps } = shellWith({ isDestroyed: () => false }, null)
    const ctx = createApiContext(deps, MODULE)
    for (const bad of ['5', -1, 1.5, NaN, null, undefined, {}]) expect(ctx.tab(bad)).toBeUndefined()
    expect(ctx.tab(5)).toBeUndefined()
    expect(createApiContext(shellWith({ isDestroyed: () => true }, { window: {}, tabId: 't' }).deps, MODULE).tab(5)).toBeUndefined()
  })

  it('answers undefined before the first window exists', () => {
    const ctx = createApiContext(fakeDeps().deps, MODULE)
    expect(ctx.tab(1)).toBeUndefined()
    expect(ctx.activeTab()).toBeUndefined()
  })

  it('finds the active tab of the focused window, or of the window with that id', () => {
    const active = { isDestroyed: () => false }
    const entry = (id: number) => ({ window: { id, isDestroyed: () => false }, tabs: { activeWebContents: () => active } })
    const first = entry(1)
    const second = entry(2)
    const windows = {
      all: () => [first, second],
      focused: () => second,
      findTab: (c: unknown) => (c === active ? { window: second, tabId: 'tx' } : null)
    }
    const ctx = createApiContext(fakeDeps({ shell: () => ({ windows }) as never }).deps, MODULE)
    expect(ctx.activeTab()?.window).toBe(second)
    expect(ctx.activeTab(-2)?.id).toBe('tx')
    expect(ctx.activeTab(1)?.contents).toBe(active)
    expect(ctx.activeTab(99)).toBeUndefined()
  })
})

describe('createApiContext: canSee', () => {
  const page = (url: string, loading?: string): never => ({ id: 1, mainFrame: { url }, getURL: () => loading ?? url }) as never

  it('canSee asks the host access of the tab current URL for that extension', () => {
    const ctx = createApiContext(fakeDeps().deps, MODULE)
    expect(ctx.canSee(ID, page('https://a.example/x'))).toBe(true)
    expect(ctx.canSee(ID, page('https://b.example/x'))).toBe(false)
    expect(ctx.canSee('b'.repeat(32), page('https://a.example/x'))).toBe(false)
  })

  it('judges the document the tab holds, not the address it is still loading', () => {
    const ctx = createApiContext(fakeDeps().deps, MODULE)
    expect(ctx.canSee(ID, page('https://b.example/x', 'https://a.example/x'))).toBe(false)
    expect(ctx.canSee(ID, page('https://a.example/x', 'https://b.example/x'))).toBe(true)
  })
})

describe('installExtensionApis', () => {
  it('installs every module once, each with its own context', () => {
    const { deps, handlers } = fakeDeps()
    const one = vi.fn((ctx: { handle: (n: string, r: () => void) => void }) => { ctx.handle('one.x', () => {}) })
    const two = vi.fn((ctx: { handle: (n: string, r: () => void) => void }) => { ctx.handle('two.x', () => {}) })
    installExtensionApis(deps, [{ name: 'one', permission: 'p1', install: one }, { name: 'two', install: two }])
    expect(one).toHaveBeenCalledTimes(1)
    expect(two).toHaveBeenCalledTimes(1)
    expect(handlers.get('one.x')?.opts).toEqual({ permission: 'p1' })
    expect(handlers.get('two.x')?.opts).toEqual({})
  })

  it('makes the event filter require the module permission for its namespace', () => {
    const prefs = createExtensionPrefsStore(null)
    installPermissionCheck({ stripped: () => [], manifestPermissions: () => undefined, prefs }, () => {})
    const { deps } = fakeDeps({ prefs })
    installExtensionApis(deps, [{ name: 'gated', permission: 'gated-perm', install: () => {} }])
    expect(eventListenerFilter(ID, 'gated.onX', [1])).toBeUndefined()
    prefs.update(ID, { granted: { permissions: ['gated-perm'], origins: [] } })
    expect(eventListenerFilter(ID, 'gated.onX', [1])).toEqual([1])
  })
})

describe('createApiContext: onShell', () => {
  it('runs at once with the shell when it exists, and not at all before', () => {
    const run = vi.fn()
    createApiContext(fakeDeps().deps, MODULE).onShell(run)
    expect(run).not.toHaveBeenCalled()
    const shell = { name: 'shell' }
    createApiContext(fakeDeps({ shell: () => shell as never }).deps, MODULE).onShell(run)
    expect(run).toHaveBeenCalledWith(shell)
  })

  it('hands the wait to the host\'s own registration when one is given', () => {
    const onShell = vi.fn()
    const run = vi.fn()
    createApiContext(fakeDeps({ onShell }).deps, MODULE).onShell(run)
    expect(onShell).toHaveBeenCalledWith(run)
  })
})

describe('createApiContext: callerWindow', () => {
  const winA = { id: 1 }
  const winB = { id: 2 }
  const shellA = { window: winA }
  const shellB = { window: winB }
  const sender = {}
  const frameEvent = { type: 'frame', sender, extension: { id: ID, manifest: {} } } as never

  function ctxWith (found: object | null, popupParent: object | undefined) {
    const windows = { findTab: vi.fn(() => found), focused: vi.fn(() => shellB), all: vi.fn(() => [shellA, shellB]) }
    return createApiContext(fakeDeps({ shell: () => ({ windows }) as never, popupParent: () => popupParent as never }).deps, MODULE)
  }

  it('is the window an open popup hangs under, whichever window was opened last', () => {
    expect(ctxWith(null, winA).callerWindow(frameEvent)).toBe(shellA)
  })

  it('is the window holding the tab the call runs in', () => {
    expect(ctxWith({ window: shellA, tabId: 't' }, undefined).callerWindow(frameEvent)).toBe(shellA)
  })

  it('is undefined for a worker, a page with no window of its own, or before any window', () => {
    expect(ctxWith(null, undefined).callerWindow(frameEvent)).toBeUndefined()
    expect(ctxWith(null, winA).callerWindow({ type: 'service-worker', sender: undefined, extension: { id: ID, manifest: {} } })).toBeUndefined()
    expect(createApiContext(fakeDeps().deps, MODULE).callerWindow(frameEvent)).toBeUndefined()
  })
})

describe('createApiContext: visibleTab', () => {
  it('is the answer of the one rule the host gives, and asks nothing about grants', () => {
    const asked: unknown[] = []
    const tab = { id: 9 }
    const ctx = createApiContext(fakeDeps({ visibleTab: (contents) => { asked.push(contents); return false } }).deps, MODULE)
    expect(ctx.visibleTab(tab as never)).toBe(false)
    expect(asked).toEqual([tab])
  })
})
