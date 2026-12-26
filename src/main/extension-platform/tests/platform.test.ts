import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeTab, FakeWindow } from './fakes.js'

const spies = vi.hoisted(() => ({
  record: { add: vi.fn(), move: vi.fn(), remove: vi.fn(), select: vi.fn(), clearFront: vi.fn() },
  icon: vi.fn((_address: URL) => new Response('png')),
  navigation: { targetCreated: vi.fn() },
  menus: { pageItems: vi.fn(() => ['item']) },
  popup: undefined as undefined | ((popup: unknown) => void),
  named: vi.fn()
}))

vi.mock('electron', () => ({}))
vi.mock('../tab-record.js', () => ({ createTabRecord: () => spies.record }))
vi.mock('../message-router.js', () => ({ createMessageRouter: () => ({}) }))
vi.mock('../caller-window.js', () => ({ createCallerWindow: () => () => undefined }))
vi.mock('../policy.js', () => ({ extensionPolicy: () => ({ sessionNamed: spies.named }) }))
vi.mock('../apis/action.js', () => ({
  installAction: (_c: unknown, _d: unknown, _m: unknown, popup: (p: unknown) => void) => { spies.popup = popup; return { icon: spies.icon, popupParentOf: () => undefined } }
}))
vi.mock('../apis/commands.js', () => ({ installCommands: () => ({}) }))
vi.mock('../apis/context-menus.js', () => ({ installContextMenus: () => spies.menus }))
vi.mock('../apis/cookies.js', () => ({ installCookies: () => {} }))
vi.mock('../apis/notifications.js', () => ({ installNotifications: () => {} }))
vi.mock('../apis/offscreen.js', () => ({ installOffscreen: () => ({}) }))
vi.mock('../apis/runtime.js', () => ({ installRuntime: () => {} }))
vi.mock('../apis/tab-capture.js', () => ({ installTabCapture: () => {} }))
vi.mock('../apis/tabs.js', () => ({ installTabs: () => ({}) }))
vi.mock('../apis/web-navigation.js', () => ({ installWebNavigation: () => spies.navigation }))
vi.mock('../apis/windows.js', () => ({ installWindows: () => {} }))

const { ExtensionPlatform } = await import('../platform.js')

function fakeSession () {
  let handler: ((request: { url: string }) => Promise<Response>) | undefined
  return {
    registerPreloadScript: vi.fn(),
    protocol: {
      isProtocolHandled: vi.fn(() => handler !== undefined),
      unhandle: vi.fn(() => { handler = undefined }),
      handle: vi.fn((_scheme: string, run: typeof handler) => { handler = run })
    },
    ask: async (url: string) => await handler!({ url })
  }
}

const make = (session = fakeSession(), preloadPath = process.execPath) =>
  ({ session, platform: new ExtensionPlatform({ session: session as never, preloadPath }) })

beforeEach(() => { vi.clearAllMocks() })

describe('one platform a session', () => {
  it('is found by its session, and a second one is refused', () => {
    const { session, platform } = make()
    expect(ExtensionPlatform.of(session as never)).toBe(platform)
    expect(ExtensionPlatform.of(fakeSession() as never)).toBeUndefined()
    expect(() => make(session)).toThrow(/already/)
  })

  it('registers the script for pages and for workers', () => {
    const { session } = make()
    expect(session.registerPreloadScript.mock.calls.map((c) => c[0].type)).toEqual(['frame', 'service-worker'])
    expect(session.registerPreloadScript.mock.calls.every((c) => c[0].filePath === process.execPath)).toBe(true)
  })

  it('logs a missing script and a refused registration, and does not throw', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = fakeSession()
    session.registerPreloadScript.mockImplementation(() => { throw new Error('refused') })
    expect(() => make(session, '/nowhere/preload.js')).not.toThrow()
    expect(error).toHaveBeenCalledTimes(3)
    error.mockRestore()
  })

  it('refuses a tab of another session wherever one is taken', () => {
    const { session, platform } = make()
    const other = new FakeTab({}) as any
    const window = new FakeWindow() as any
    for (const call of [() => platform.addTab(other, window), () => platform.moveTab(other, window), () => platform.removeTab(other), () => platform.selectTab(other)]) {
      expect(call).toThrow(TypeError)
    }
    for (const spy of [spies.record.add, spies.record.move, spies.record.remove, spies.record.select]) expect(spy).not.toHaveBeenCalled()
    expect(platform.getContextMenuItems(other, {} as never)).toEqual([])
    const own = new FakeTab(session) as any
    platform.addTab(own, window)
    expect(spies.record.add).toHaveBeenCalledWith(own, window)
    expect(platform.getContextMenuItems(own, {} as never)).toEqual(['item'])
    platform.clearActiveTab(window)
    expect(spies.record.clearFront).toHaveBeenCalledWith(window)
  })

  it('takes the removal of a destroyed tab without reading it', () => {
    const { session, platform } = make()
    const tab = new FakeTab(session) as any
    tab.vanish()
    expect(() => platform.removeTab(tab)).not.toThrow()
    expect(platform.getContextMenuItems(tab, {} as never)).toEqual([])
  })

  it('announces a popup to every listener', () => {
    const { platform } = make()
    const seen: unknown[] = []
    platform.onPopupCreated((p) => seen.push(['a', p]))
    platform.onPopupCreated((p) => seen.push(['b', p]))
    spies.popup!('popup')
    expect(seen).toEqual([['a', 'popup'], ['b', 'popup']])
  })
})

describe('the icons of the toolbar', () => {
  it('replaces an earlier handler, and answers for the session asked for', async () => {
    const toolbar = fakeSession()
    ExtensionPlatform.serveIcons(toolbar as never)
    ExtensionPlatform.serveIcons(toolbar as never)
    expect(toolbar.protocol.unhandle).toHaveBeenCalledTimes(1)
    expect((await toolbar.ask('crx://extension-icon/id/16/2')).status).toBe(404)
    const { session } = make()
    spies.named.mockReturnValue(session)
    const answer = await toolbar.ask('crx://extension-icon/id/16/2?partition=named')
    expect(await answer.text()).toBe('png')
    expect(spies.named).toHaveBeenCalledWith('named')
    expect(spies.icon.mock.calls[0]![0].pathname).toBe('/id/16/2')
    spies.named.mockReturnValue(fakeSession())
    expect((await toolbar.ask('crx://extension-icon/id/16/2?partition=empty')).status).toBe(404)
    expect((await toolbar.ask('not a url')).status).toBe(404)
  })

  it('answers its own session where none is named', async () => {
    const toolbar = fakeSession()
    make(toolbar)
    ExtensionPlatform.serveIcons(toolbar as never)
    expect((await toolbar.ask('crx://extension-icon/id/16/2')).status).toBe(200)
    expect(spies.named).not.toHaveBeenCalled()
  })
})
