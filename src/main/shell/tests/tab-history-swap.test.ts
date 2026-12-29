import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { SubsystemContext } from '../../registry.js'
import { openWebContent } from '../../startup/web-ready.js'

// Web pages may load: tab-open-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

// A tab whose view is swapped for one of the same session keeps its back and
// forward list in the new view; a swap across partitions keeps it on the tab
// (tab-outer-history.ts), where Back and Forward past the view still reach it.
// The swap itself is driven the way the real one happens: Chromium's
// `did-navigate` on the old view, or the address bar.
interface FakeHistory {
  entries: Array<{ url: string, title: string }>
  active: number
  restore: ReturnType<typeof vi.fn>
  getAllEntries: () => Array<{ url: string, title: string, pageState?: string }>
  getActiveIndex: () => number
  canGoBack: () => boolean
  canGoForward: () => boolean
  length: () => number
  getEntryAtIndex: (index: number) => { url: string }
  removeEntryAtIndex: (index: number) => boolean
}

interface FakeWebContents extends EventEmitter {
  loadURL: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  reload: ReturnType<typeof vi.fn>
  isDestroyed: ReturnType<typeof vi.fn>
  isLoading: ReturnType<typeof vi.fn>
  getURL: ReturnType<typeof vi.fn>
  getTitle: ReturnType<typeof vi.fn>
  navigationHistory: FakeHistory
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  ipc: { on: ReturnType<typeof vi.fn> }
  close: ReturnType<typeof vi.fn>
  setAudioMuted: ReturnType<typeof vi.fn>
  mainFrame: object
}

interface RecordedView {
  options: { webPreferences?: Record<string, unknown> }
  webContents: FakeWebContents
  setBounds: ReturnType<typeof vi.fn>
  setVisible: ReturnType<typeof vi.fn>
  setBackgroundColor: ReturnType<typeof vi.fn>
}
const createdViews: RecordedView[] = []

function makeFakeWebContents (): FakeWebContents {
  const emitter = new EventEmitter() as FakeWebContents
  let destroyed = false
  const history: FakeHistory = {
    entries: [],
    active: -1,
    restore: vi.fn(async () => {}),
    getAllEntries: () => history.entries.map((entry) => ({ ...entry, pageState: 'form values and a POST body' })),
    getActiveIndex: () => history.active,
    canGoBack: () => history.active > 0,
    canGoForward: () => false,
    length: () => history.entries.length,
    getEntryAtIndex: (index) => ({ url: history.entries[index]?.url ?? '' }),
    removeEntryAtIndex: (index) => {
      if (index === history.active || index < 0 || index >= history.entries.length) return false
      history.entries.splice(index, 1)
      if (index < history.active) history.active--
      return true
    }
  }
  emitter.navigationHistory = history
  emitter.loadURL = vi.fn(async () => {})
  emitter.stop = vi.fn()
  emitter.reload = vi.fn()
  emitter.isDestroyed = vi.fn(() => destroyed)
  emitter.isLoading = vi.fn(() => false)
  emitter.getURL = vi.fn(() => '')
  emitter.getTitle = vi.fn(() => '')
  emitter.setWindowOpenHandler = vi.fn()
  emitter.ipc = { on: vi.fn() }
  emitter.close = vi.fn(() => { destroyed = true; emitter.emit('destroyed') })
  emitter.setAudioMuted = vi.fn()
  emitter.mainFrame = {}
  return emitter
}

vi.mock('electron', () => ({
  WebContentsView: vi.fn().mockImplementation(function (this: RecordedView, options: RecordedView['options']) {
    this.options = options
    this.webContents = makeFakeWebContents()
    this.setBounds = vi.fn()
    this.setVisible = vi.fn()
    this.setBackgroundColor = vi.fn()
    createdViews.push(this)
  })
}))

const { served } = vi.hoisted(() => ({ served: new Set<string>() }))
// Its fake pages have no session to hold a header handler on.
const loadForPage = vi.hoisted(() => vi.fn())
vi.mock('../page-started-load.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../page-started-load.js')>(), loadForPage }))
vi.mock('../../../loader/electron/serve.js', () => ({
  isOriginServedFromCacheSync: (origin: string) => served.has(origin)
}))

const { TabManager } = await import('../tabs.js')
const { noteDocumentResponse } = await import('../page-referrer-policy.js')
const { takeNavigationNote } = await import('../initiator-referrer.js')

const fakeContentView = { children: [] as unknown[], addChildView: vi.fn(), removeChildView: vi.fn() }
const fakeBounds = { x: 0, y: 0, width: 800, height: 600 }

function managerWith (registered: Set<string>): InstanceType<typeof TabManager> {
  const known = (origin: string): boolean => registered.has(origin)
  const ctx = { broker: { dropOrigin: async () => {}, endVisit: async () => {}, app: { isRegisteredSync: known, hasGrantsSync: (origin: string) => served.has(origin) && known(origin) } } } as unknown as SubsystemContext
  return new TabManager(fakeContentView as never, () => fakeBounds, vi.fn(), 'http://localhost:5999/newtab/', ctx)
}

beforeEach(() => {
  createdViews.length = 0
  served.clear()
})

const APP = 'http://127.0.0.1:8874'

describe('a swap within one session carries the back and forward list', () => {
  it('a page newly registered as an app, with no partition of its own, keeps its history in the rebuilt view', () => {
    const registered = new Set<string>()
    const manager = managerWith(registered)
    manager.createTab(`${APP}/`)
    const oldView = createdViews[0] as RecordedView
    oldView.webContents.navigationHistory.entries = [{ url: 'https://start.example/', title: 'Start' }, { url: `${APP}/`, title: 'App' }]
    oldView.webContents.navigationHistory.active = 1

    registered.add(APP)
    oldView.webContents.emit('did-navigate', {}, `${APP}/`)

    expect(createdViews).toHaveLength(2)
    const newView = createdViews[1] as RecordedView
    expect(newView.webContents.navigationHistory.restore).toHaveBeenCalledExactlyOnceWith({
      entries: [{ url: 'https://start.example/', title: 'Start' }, { url: `${APP}/`, title: 'App' }],
      index: 1
    })
    expect(newView.webContents.reload).toHaveBeenCalledOnce()
    expect(newView.webContents.loadURL).not.toHaveBeenCalled()
  })

  it('carries only addresses and titles, never an entry\'s saved page state', () => {
    const registered = new Set<string>()
    const manager = managerWith(registered)
    manager.createTab(`${APP}/`)
    const oldView = createdViews[0] as RecordedView
    oldView.webContents.navigationHistory.entries = [{ url: 'https://start.example/', title: 'Start' }, { url: `${APP}/`, title: 'App' }]
    oldView.webContents.navigationHistory.active = 1

    registered.add(APP)
    oldView.webContents.emit('did-navigate', {}, `${APP}/`)

    const restored = (createdViews[1] as RecordedView).webContents.navigationHistory.restore.mock.calls[0]?.[0] as { entries: object[] }
    for (const entry of restored.entries) expect(entry).not.toHaveProperty('pageState')
  })

  it('a tab with a single page loads the address as before', () => {
    const registered = new Set<string>()
    const manager = managerWith(registered)
    manager.createTab(`${APP}/`)
    const oldView = createdViews[0] as RecordedView
    oldView.webContents.navigationHistory.entries = [{ url: `${APP}/`, title: 'App' }]
    oldView.webContents.navigationHistory.active = 0

    registered.add(APP)
    oldView.webContents.emit('did-navigate', {}, `${APP}/`)

    const newView = createdViews[1] as RecordedView
    expect(newView.webContents.loadURL).toHaveBeenCalledWith(`${APP}/`)
    expect(newView.webContents.navigationHistory.restore).not.toHaveBeenCalled()
  })
})

describe('a swap made before the address has committed', () => {
  it('keeps the pages behind the one being left, and loads the address after them', () => {
    const registered = new Set<string>([APP])
    const manager = managerWith(registered)
    const id = manager.createTab(`${APP}/`)
    const oldView = createdViews[0] as RecordedView
    oldView.webContents.navigationHistory.entries = [{ url: 'https://before.example/', title: 'Before' }, { url: `${APP}/`, title: 'App' }]
    oldView.webContents.navigationHistory.active = 1

    manager.navigate(id, 'https://plain.example/')

    const newView = createdViews[1] as RecordedView
    expect(newView.webContents.navigationHistory.restore).toHaveBeenCalledExactlyOnceWith({
      entries: [{ url: 'https://before.example/', title: 'Before' }, { url: `${APP}/`, title: 'App' }],
      index: 1
    })
    expect(newView.webContents.loadURL).toHaveBeenCalledWith('https://plain.example/')
    expect(newView.webContents.reload).not.toHaveBeenCalled()
  })

  it('drops the pages ahead of the one being left, as any new address does', () => {
    const registered = new Set<string>([APP])
    const manager = managerWith(registered)
    const id = manager.createTab(`${APP}/`)
    const oldView = createdViews[0] as RecordedView
    oldView.webContents.navigationHistory.entries = [{ url: `${APP}/`, title: 'App' }, { url: `${APP}/two`, title: 'Two' }]
    oldView.webContents.navigationHistory.active = 0

    manager.navigate(id, 'https://plain.example/')

    const restored = (createdViews[1] as RecordedView).webContents.navigationHistory.restore.mock.calls[0]?.[0] as { entries: object[], index: number }
    expect(restored.entries).toEqual([{ url: `${APP}/`, title: 'App' }])
    expect(restored.index).toBe(0)
  })

  it('a tab with no committed page yet just loads the address', () => {
    const registered = new Set<string>([APP])
    const manager = managerWith(registered)
    const id = manager.createTab(`${APP}/`)

    manager.navigate(id, 'https://plain.example/')

    const newView = createdViews[1] as RecordedView
    expect(newView.webContents.loadURL).toHaveBeenCalledWith('https://plain.example/')
    expect(newView.webContents.navigationHistory.restore).not.toHaveBeenCalled()
  })
})

describe('a swap across partitions keeps the list on the tab', () => {
  const page = (url: string): { url: string, title: string } => ({ url, title: url })
  /** The view commits `entries[active]`, as Chromium reports it. */
  const commit = (view: RecordedView, urls: string[], active: number): void => {
    view.webContents.navigationHistory.entries = urls.map(page)
    view.webContents.navigationHistory.active = active
    view.webContents.emit('did-navigate', {}, urls[active])
  }
  const partitionOf = (view: RecordedView): unknown => view.options.webPreferences?.partition

  it('entering an app that has a partition of its own loads its address in a view with no history, and Back still reaches the page before', () => {
    const registered = new Set<string>([APP])
    served.add(APP)
    const manager = managerWith(registered)
    manager.createTab('https://start.example/')
    const oldView = createdViews[0] as RecordedView
    oldView.webContents.navigationHistory.entries = [{ url: 'https://before.example/', title: 'Before' }, { url: `${APP}/`, title: 'App' }]
    oldView.webContents.navigationHistory.active = 1

    oldView.webContents.emit('did-navigate', {}, `${APP}/`)

    const newView = createdViews[1] as RecordedView
    expect(newView.webContents.loadURL).toHaveBeenCalledWith(`${APP}/`)
    expect(newView.webContents.navigationHistory.restore).not.toHaveBeenCalled()
    expect(manager.getState().tabs[0]?.canGoBack).toBe(true)
  })

  it('steps Back out of the app\'s view to the site before it, in that site\'s session, and Forward into the app\'s kept view again', () => {
    served.add(APP)
    const manager = managerWith(new Set([APP]))
    const id = manager.createTab('https://site.example/a')
    const site = createdViews[0] as RecordedView
    commit(site, ['https://site.example/a', 'https://site.example/b'], 1)
    manager.navigate(id, `${APP}/start`)
    const app = createdViews[1] as RecordedView
    commit(app, [`${APP}/start`], 0)
    expect(manager.getState().tabs[0]?.canGoBack).toBe(true)

    manager.back(id)
    // The site's own view was kept when the tab entered the app, and Back gives it back.
    const back = site
    expect(manager.activeWebContents()).toBe(site.webContents)
    expect(back.webContents.loadURL).toHaveBeenLastCalledWith('https://site.example/b')
    expect(partitionOf(back)).toBeUndefined()
    expect(manager.getState().tabs[0]?.canGoForward).toBe(true)
    // It still holds the pages it had and the blank one it was kept on, and is left holding the page it returns to alone.
    commit(back, ['https://site.example/a', 'https://site.example/b', 'about:blank', 'https://site.example/b'], 3)
    expect(back.webContents.navigationHistory.entries).toEqual([page('https://site.example/b')])

    // The page before is in the same session: it loads in the same view, which then holds it alone.
    manager.back(id)
    expect(createdViews).toHaveLength(2)
    expect(back.webContents.loadURL).toHaveBeenLastCalledWith('https://site.example/a')
    commit(back, ['https://site.example/b', 'https://site.example/a'], 1)
    expect(back.webContents.navigationHistory.entries).toEqual([page('https://site.example/a')])
    expect(manager.getState().tabs[0]?.canGoBack).toBe(false)

    manager.forward(id)
    commit(back, ['https://site.example/a', 'https://site.example/b'], 1)
    manager.forward(id)
    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(app.webContents)
    expect(app.webContents.loadURL).toHaveBeenLastCalledWith(`${APP}/start`)
    commit(app, [`${APP}/start`, 'about:blank', `${APP}/start`], 2)
    expect(app.webContents.navigationHistory.entries).toEqual([page(`${APP}/start`)])
    expect(manager.getState().tabs[0]).toMatchObject({ canGoBack: true, canGoForward: false })
  })

  it('leaves the lists as they were when the page refuses the step, and a link clicked afterwards is a new page', async () => {
    served.add(APP)
    const manager = managerWith(new Set([APP]))
    const id = manager.createTab('https://site.example/a')
    commit(createdViews[0] as RecordedView, ['https://site.example/a', 'https://site.example/b'], 1)
    manager.navigate(id, `${APP}/start`)
    commit(createdViews[1] as RecordedView, [`${APP}/start`], 0)
    manager.back(id)
    const back = createdViews[0] as RecordedView
    commit(back, ['https://site.example/a', 'https://site.example/b', 'about:blank', 'https://site.example/b'], 3)

    // Back to a, in the same view; the page asks "Leave this page?" and the person stays: the load never commits.
    back.webContents.loadURL.mockRejectedValueOnce(new Error('ERR_ABORTED (-3)'))
    manager.back(id)
    expect(back.webContents.loadURL).toHaveBeenLastCalledWith('https://site.example/a')
    await new Promise((resolve) => { setImmediate(resolve) })

    commit(back, ['https://site.example/b', 'https://site.example/c'], 1)
    expect(back.webContents.navigationHistory.entries).toEqual([page('https://site.example/b'), page('https://site.example/c')])
    expect(manager.getState().tabs[0]).toMatchObject({ canGoBack: true, canGoForward: false })
  })

  it('ends the pages ahead when the tab goes to a new page instead of Forward', () => {
    served.add(APP)
    const manager = managerWith(new Set([APP]))
    const id = manager.createTab('https://site.example/a')
    commit(createdViews[0] as RecordedView, ['https://site.example/a'], 0)
    manager.navigate(id, `${APP}/start`)
    commit(createdViews[1] as RecordedView, [`${APP}/start`], 0)
    manager.back(id)
    const back = createdViews[0] as RecordedView
    commit(back, ['https://site.example/a', 'about:blank', 'https://site.example/a'], 2)
    expect(manager.getState().tabs[0]?.canGoForward).toBe(true)

    commit(back, ['https://site.example/a', 'https://site.example/c'], 1)
    expect(manager.getState().tabs[0]?.canGoForward).toBe(false)
  })
})

describe('a page\'s navigation that committed before the tab moved', () => {
  it('is loaded again taking the cookies the page\'s own load would', () => {
    const registered = new Set<string>()
    const manager = managerWith(registered)
    manager.createTab('https://news.example/')
    const oldView = createdViews[0] as RecordedView
    const event = { url: `${APP}/`, isMainFrame: true, defaultPrevented: false, initiator: { url: 'https://news.example/', parent: null }, preventDefault: vi.fn() }
    oldView.webContents.emit('will-navigate', event)
    registered.add(APP)
    loadForPage.mockClear()
    oldView.webContents.emit('did-navigate', {}, `${APP}/`)
    expect(loadForPage).toHaveBeenCalledExactlyOnceWith(createdViews[1]?.webContents, 'https://news.example/', `${APP}/`)
  })
})

describe('a page navigation stopped to move the tab into an app\'s own session', () => {
  const FROM = 'https://site.example/'
  /** What the page's preload sent as the navigation began, a script's. */
  const report = { href: FROM, documentUrl: FROM, metaPolicies: [], destination: `${APP}/`, source: { kind: 'script' } }

  function leave (answer: unknown): RecordedView {
    served.add(APP)
    const manager = managerWith(new Set([APP]))
    manager.createTab(FROM)
    const oldView = createdViews[0] as RecordedView
    noteDocumentResponse(oldView.webContents as never, FROM, {})
    takeNavigationNote(oldView.webContents as never, oldView.webContents.mainFrame, answer)
    const event = { url: `${APP}/`, isMainFrame: true, defaultPrevented: false, initiator: { url: FROM, parent: null }, preventDefault: vi.fn() }
    oldView.webContents.emit('will-navigate', event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    return oldView
  }

  it('is loaded again with the referrer the page would have sent', async () => {
    leave(report)
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    expect((createdViews[1] as RecordedView).webContents.loadURL).toHaveBeenCalledExactlyOnceWith(`${APP}/`, { httpReferrer: { url: FROM, policy: 'default' } })
  })

  it('is loaded again with none when the page cannot say what started it', async () => {
    leave({ ...report, source: undefined })
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    expect((createdViews[1] as RecordedView).webContents.loadURL).toHaveBeenCalledExactlyOnceWith(`${APP}/`)
  })

  it('is loaded again with none when the page named another navigation', async () => {
    leave({ ...report, destination: 'https://elsewhere.example/' })
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    expect((createdViews[1] as RecordedView).webContents.loadURL).toHaveBeenCalledExactlyOnceWith(`${APP}/`)
  })
})
