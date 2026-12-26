import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { SubsystemContext } from '../../registry.js'
import { openWebContent } from '../../startup/web-ready.js'

// Web pages may load: tab-open-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

// A real EventEmitter stands in for the webContents, so the handlers wireView attaches are the ones tested.
interface FakeView {
  webContents: EventEmitter & Record<string, unknown>
  setBackgroundColor: ReturnType<typeof vi.fn>
  setVisible: ReturnType<typeof vi.fn>
  setBounds: ReturnType<typeof vi.fn>
}
const createdViews: FakeView[] = []

function fakeWebContents (): FakeView['webContents'] {
  const emitter = new EventEmitter() as FakeView['webContents']
  emitter['id'] = createdViews.length + 1
  emitter['loadURL'] = vi.fn(async () => {})
  emitter['isDestroyed'] = vi.fn(() => false)
  emitter['isLoading'] = vi.fn(() => false)
  emitter['getURL'] = vi.fn(() => '')
  emitter['getTitle'] = vi.fn(() => '')
  emitter['navigationHistory'] = { getActiveIndex: () => -1, length: () => 0, canGoBack: () => false, canGoForward: () => false }
  emitter['setWindowOpenHandler'] = vi.fn()
  emitter['ipc'] = { on: vi.fn() }
  emitter['close'] = vi.fn()
  // What wireView calls on a real page: without them each call logs an error, and a log written as the worker closes ends the run with a teardown error.
  emitter['setAudioMuted'] = vi.fn()
  emitter['isCurrentlyAudible'] = vi.fn(() => false)
  emitter.on('-run-dialog', () => {})
  return emitter
}

vi.mock('electron', () => ({
  nativeTheme: { shouldUseDarkColors: false },
  WebContentsView: vi.fn().mockImplementation(function (this: FakeView) {
    this.webContents = fakeWebContents()
    this.setBackgroundColor = vi.fn()
    this.setVisible = vi.fn()
    this.setBounds = vi.fn()
    createdViews.push(this)
  })
}))
vi.mock('../../browsing/favicon.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../browsing/favicon.js')>()
  return { ...actual, fetchFaviconDataUrlCached: vi.fn().mockResolvedValue(null) }
})

const { TabManager } = await import('../tabs.js')

const SHELL_PAGE = 'orivon-shell://renderer/newtab/index.html'
const DASHBOARD_URL = SHELL_PAGE

function newManager (dashboardUrl = DASHBOARD_URL): InstanceType<typeof TabManager> {
  const contentView = { children: [] as unknown[], addChildView: vi.fn(), removeChildView: vi.fn() }
  return new TabManager(contentView as never, () => ({ x: 0, y: 0, width: 800, height: 600 }), vi.fn(), dashboardUrl, {} as SubsystemContext)
}

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  createdViews.length = 0
  logged = vi.spyOn(console, 'error')
})

afterEach(() => {
  // A tab that logs here is wired against a stand-in missing something a page has; the log would also reach the run after the test is over.
  expect(logged.mock.calls).toEqual([])
  logged.mockRestore()
})

describe('a dashboard tab that navigates to a page of its own opaque origin', () => {
  it('stops being the dashboard on about:blank and on a data: page, and resets the view colour', () => {
    const manager = newManager()
    const id = manager.createTab()
    const view = createdViews[0] as FakeView
    view.setBackgroundColor.mockClear()

    view.webContents.emit('did-navigate', {}, 'about:blank')

    expect(manager.record(id)?.isDashboardTab).toBe(false)
    expect(view.setBackgroundColor).toHaveBeenCalledWith('#FFFFFF')

    const other = manager.createTab()
    ;(createdViews[1] as FakeView).webContents.emit('did-navigate', {}, 'data:text/html,x')
    expect(manager.record(other)?.isDashboardTab).toBe(false)
  })

  it('stays the dashboard when only its query or hash changes', () => {
    const manager = newManager()
    const id = manager.createTab()
    const view = createdViews[0] as FakeView

    view.webContents.emit('did-navigate', {}, `${DASHBOARD_URL}?q=1#top`)

    expect(manager.record(id)?.isDashboardTab).toBe(true)
  })
})

// An http:// address, as the dashboard has in dev mode: the case where the address alone proves nothing.
describe.each([['built', DASHBOARD_URL], ['dev', 'http://127.0.0.1:5173/newtab/']])('Back reaching the new-tab page (%s)', (_mode, dashboardUrl) => {
  it('makes the tab the new tab again in the view made for it', () => {
    const manager = newManager(dashboardUrl)
    const id = manager.createTab()
    const view = createdViews[0] as FakeView

    view.webContents.emit('did-navigate', {}, 'https://a.example/')
    expect(manager.record(id)?.isDashboardTab).toBe(false)

    view.webContents.emit('did-navigate', {}, dashboardUrl)
    expect(manager.record(id)?.isDashboardTab).toBe(true)
    expect(manager.record(id)?.partition).toBeUndefined()
  })

  it('leaves a tab of any other view an ordinary page at that address', () => {
    const manager = newManager(dashboardUrl)
    const id = manager.createTab('https://a.example/')

    ;(createdViews[0] as FakeView).webContents.emit('did-navigate', {}, dashboardUrl)

    expect(manager.record(id)?.isDashboardTab).toBe(false)
  })
})

describe('makeDashboardView', () => {
  it('marks the view for its first load, whichever route made it', async () => {
    const { makeDashboardView } = await import('../tab-view.js')
    const { isFirstDashboardLoad } = await import('../../pages/dashboard-first-load.js')
    const view = makeDashboardView(DASHBOARD_URL) as unknown as FakeView
    expect(isFirstDashboardLoad(view.webContents['id'] as number)).toBe(true)
  })
})

describe('a tab asked to go to the shell\'s own scheme', () => {
  const emit = (view: FakeView, name: string, url: string): ReturnType<typeof vi.fn> => {
    const preventDefault = vi.fn()
    view.webContents.emit(name, { url, preventDefault })
    return preventDefault
  }

  it('refuses a navigation and a redirect to it, and lets the web through', () => {
    const manager = newManager()
    manager.createTab('https://a.example/')
    const view = createdViews[0] as FakeView

    for (const name of ['will-frame-navigate', 'will-redirect']) {
      expect(emit(view, name, SHELL_PAGE), name).toHaveBeenCalled()
      expect(emit(view, name, 'orivon-shell://renderer/index.html?x=1'), name).toHaveBeenCalled()
      expect(emit(view, name, 'https://b.example/'), name).not.toHaveBeenCalled()
    }
  })
})

describe('a tab whose page is replaced by an error page', () => {
  it('ends the visit of the origin it left', () => {
    const dropOrigin = vi.fn(async () => {})
    const endVisit = vi.fn(async () => {})
    const broker = { dropOrigin, endVisit, app: { isRegisteredSync: () => false, hasGrantsSync: () => false } }
    const contentView = { children: [] as unknown[], addChildView: vi.fn(), removeChildView: vi.fn() }
    const manager = new TabManager(contentView as never, () => ({ x: 0, y: 0, width: 800, height: 600 }), vi.fn(), DASHBOARD_URL, { broker } as unknown as SubsystemContext)
    manager.createTab('https://visit.example/')
    const view = createdViews[0] as FakeView
    view.webContents.emit('did-navigate', {}, 'https://visit.example/')

    // A cancelled load leaves the page where it was.
    view.webContents.emit('did-fail-load', {}, -3, '', 'https://gone.example/', true)
    expect(dropOrigin).not.toHaveBeenCalled()

    view.webContents['getURL'] = vi.fn(() => 'https://gone.example/')
    view.webContents.emit('did-fail-load', {}, -105, '', 'https://gone.example/', true)
    expect(dropOrigin).toHaveBeenCalledWith('https://visit.example')
    expect(endVisit).toHaveBeenCalledWith('https://visit.example')
  })
})
