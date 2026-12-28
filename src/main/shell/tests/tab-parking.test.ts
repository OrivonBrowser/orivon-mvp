import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { SubsystemContext } from '../../registry.js'
import { LOCAL_FILES_PARTITION } from '../../local-files/partition.js'
import { openWebContent } from '../../startup/web-ready.js'

// Web pages may load: tab-open-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

// A website's page keeps its sessionStorage in its view, so a tab that passes through an app and comes back to the
// website needs the view it left. tab-parking.ts parks that view as it parks an app's; these tests drive it through a
// TabManager with the same fake WebContents tabs.test.ts uses.
/** A tab's history as a list of URLs, which a test sets directly. Removing the active entry is refused, as Electron refuses it. */
interface FakeHistory {
  entries: string[]
  active: number
  canGoBack: () => boolean
  canGoForward: () => boolean
  getActiveIndex: () => number
  length: () => number
  getEntryAtIndex: (index: number) => { url: string }
  getAllEntries: () => Array<{ url: string, title: string }>
  removeEntryAtIndex: (index: number) => boolean
}

function makeFakeHistory (): FakeHistory {
  const history: FakeHistory = {
    entries: [],
    active: -1,
    canGoBack: () => false,
    canGoForward: () => false,
    getActiveIndex: () => history.active,
    length: () => history.entries.length,
    getEntryAtIndex: (index) => ({ url: history.entries[index] ?? '' }),
    getAllEntries: () => history.entries.map((url) => ({ url, title: '' })),
    removeEntryAtIndex: (index) => {
      if (index === history.active || index < 0 || index >= history.entries.length) return false
      history.entries.splice(index, 1)
      if (index < history.active) history.active--
      return true
    }
  }
  return history
}

interface FakeWebContents extends EventEmitter {
  loadURL: ReturnType<typeof vi.fn>
  isDestroyed: ReturnType<typeof vi.fn>
  isLoading: ReturnType<typeof vi.fn>
  getURL: ReturnType<typeof vi.fn>
  getTitle: ReturnType<typeof vi.fn>
  navigationHistory: FakeHistory
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  ipc: { on: ReturnType<typeof vi.fn> }
  close: ReturnType<typeof vi.fn>
  setAudioMuted: ReturnType<typeof vi.fn>
  isCurrentlyAudible: ReturnType<typeof vi.fn>
  opener?: unknown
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
  emitter.loadURL = vi.fn(async () => {})
  emitter.isDestroyed = vi.fn(() => destroyed)
  emitter.isLoading = vi.fn(() => false)
  emitter.getURL = vi.fn(() => '')
  emitter.getTitle = vi.fn(() => '')
  emitter.navigationHistory = makeFakeHistory()
  emitter.setWindowOpenHandler = vi.fn()
  emitter.ipc = { on: vi.fn() }
  emitter.close = vi.fn(() => { destroyed = true; emitter.emit('destroyed') })
  emitter.setAudioMuted = vi.fn()
  emitter.isCurrentlyAudible = vi.fn(() => false)
  return emitter
}

vi.mock('electron', () => ({
  nativeTheme: { shouldUseDarkColors: false },
  WebContentsView: vi.fn().mockImplementation(function (this: RecordedView, options: RecordedView['options']) {
    this.options = options
    this.webContents = makeFakeWebContents()
    this.setBounds = vi.fn()
    this.setVisible = vi.fn()
    this.setBackgroundColor = vi.fn()
    createdViews.push(this)
  })
}))

const { TabManager } = await import('../tabs.js')
const { parkKeyFor, retireView } = await import('../tab-parking.js')
const { appTabOrigins, appTabViews, dashboardViews } = await import('../tab-partition.js')

const fakeContentView = { children: [] as unknown[], addChildView: vi.fn(), removeChildView: vi.fn() }
const fakeBounds = { x: 0, y: 0, width: 800, height: 600 }
const DASHBOARD_URL = 'http://localhost:5999/newtab/'
const APP = 'https://app.example'
const SITE = 'https://site.example'

function newManager (ctx: SubsystemContext): InstanceType<typeof TabManager> {
  return new TabManager(fakeContentView as never, () => fakeBounds, vi.fn(), DASHBOARD_URL, ctx)
}

/** The origins given are registered apps with no partition of their own: they run in the session websites run in. */
function ctxWithApps (...origins: string[]): SubsystemContext {
  const known = (origin: string): boolean => origins.includes(origin)
  return { broker: { app: { isRegisteredSync: known, hasGrantsSync: known }, dropOrigin: async () => {}, endVisit: async () => {} } } as unknown as SubsystemContext
}

function viewAt (index: number): RecordedView {
  return createdViews[index] as RecordedView
}

beforeEach(() => {
  createdViews.length = 0
  fakeContentView.addChildView.mockClear()
  fakeContentView.removeChildView.mockClear()
})

describe('parkKeyFor -- which parked view a retiring view is kept as', () => {
  it('gives a website in the default session the one key a tab keeps a website under', () => {
    expect(parkKeyFor(undefined, false, 'https://site.example', true)).toBe('site:')
    expect(parkKeyFor(undefined, false, null, true)).toBe('site:')
  })

  it('gives a registered app in the default session its own origin, never the website key', () => {
    expect(parkKeyFor(undefined, true, APP, true)).toBe(`app:${APP}`)
    expect(parkKeyFor(undefined, true, 'https://other.example', true)).not.toBe(parkKeyFor(undefined, true, APP, true))
    expect(parkKeyFor(undefined, true, null, true)).toBeUndefined()
  })

  it('keeps a view of a session of its own under that session', () => {
    expect(parkKeyFor('persist:app-abc', true, APP, true)).toBe('persist:app-abc')
    expect(parkKeyFor('persist:route-xyz', false, SITE, true)).toBe('persist:route-xyz')
  })

  it('keeps no view of a local file, the shared local session included', () => {
    expect(parkKeyFor(LOCAL_FILES_PARTITION, false, null, true)).toBeUndefined()
  })

  it('keeps no website view that is not one to keep', () => {
    expect(parkKeyFor(undefined, false, SITE, false)).toBeUndefined()
  })
})

describe('retireView -- a retiring view is parked or closed', () => {
  function fakeView (): { view: RecordedView['webContents'], shell: never } {
    const webContents = makeFakeWebContents()
    return { view: webContents, shell: { webContents } as never }
  }
  function fakeRecord (): { host: { devtools: undefined }, parkedViews: Map<string, unknown> } {
    return { host: { devtools: undefined }, parkedViews: new Map<string, unknown>() }
  }

  it('parks a website view of the default session on a blank page', () => {
    const { view, shell } = fakeView()
    const record = fakeRecord()

    retireView(record as never, shell, undefined, false)

    expect(record.parkedViews.get('site:')).toBe(shell)
    expect(view.loadURL).toHaveBeenCalledWith('about:blank')
    expect(view.close).not.toHaveBeenCalled()
  })

  it('closes a website view that holds a link to its opener: parked, it would hand the link to the next page', () => {
    const { view, shell } = fakeView()
    view.opener = {}
    const record = fakeRecord()

    retireView(record as never, shell, undefined, false)

    expect(record.parkedViews.size).toBe(0)
    expect(view.close).toHaveBeenCalledTimes(1)
  })

  it('closes an app view that holds a link to its opener, under a partition of its own and under its origin', () => {
    for (const partition of ['persist:app-abc', undefined]) {
      const { view, shell } = fakeView()
      view.opener = {}
      appTabViews.add(shell)
      appTabOrigins.set(shell, APP)
      const record = fakeRecord()

      retireView(record as never, shell, partition, false)

      expect(record.parkedViews.size).toBe(0)
      expect(view.loadURL).not.toHaveBeenCalled()
      expect(view.close).toHaveBeenCalledTimes(1)
    }
  })

  it('closes a view that shows the new-tab page, and parks one built for it that has loaded a website since', () => {
    const shows = fakeView()
    const loaded = fakeView()
    dashboardViews.add(shows.shell)
    dashboardViews.add(loaded.shell)
    const record = fakeRecord()

    retireView(record as never, shows.shell, undefined, true)
    expect(record.parkedViews.size).toBe(0)
    expect(shows.view.close).toHaveBeenCalledTimes(1)

    retireView(record as never, loaded.shell, undefined, false)
    expect(record.parkedViews.get('site:')).toBe(loaded.shell)
    expect(loaded.view.close).not.toHaveBeenCalled()
  })

  it('closes a view of a local file', () => {
    const { view, shell } = fakeView()
    const record = fakeRecord()

    retireView(record as never, shell, LOCAL_FILES_PARTITION, false)

    expect(record.parkedViews.size).toBe(0)
    expect(view.close).toHaveBeenCalledTimes(1)
  })

  it('closes a view of an internal page', () => {
    const { view, shell } = fakeView()
    const record = fakeRecord()

    retireView(record as never, shell, 'orivon-internal', false)

    expect(record.parkedViews.size).toBe(0)
    expect(view.close).toHaveBeenCalledTimes(1)
  })

  it('parks an app view under its origin and a website view under the website key, side by side', () => {
    const app = fakeView()
    appTabViews.add(app.shell)
    appTabOrigins.set(app.shell, APP)
    const site = fakeView()
    const record = fakeRecord()

    retireView(record as never, app.shell, undefined, false)
    retireView(record as never, site.shell, undefined, false)

    expect([...record.parkedViews.keys()].sort()).toEqual([`app:${APP}`, 'site:'])
    expect(record.parkedViews.get(`app:${APP}`)).toBe(app.shell)
    expect(record.parkedViews.get('site:')).toBe(site.shell)
  })

  it('closes the view it finds under the key it parks under, so a tab never holds two website views', () => {
    const first = fakeView()
    const second = fakeView()
    const record = fakeRecord()

    retireView(record as never, first.shell, undefined, false)
    retireView(record as never, second.shell, undefined, false)

    expect(first.view.close).toHaveBeenCalledTimes(1)
    expect(record.parkedViews.get('site:')).toBe(second.shell)
    expect(record.parkedViews.size).toBe(1)
  })
})

describe('TabManager -- a website the tab leaves for an app is kept for the tab\'s return to a website', () => {
  /** A tab on a website that has gone to an app: [0] is the website's kept view, [1] the app's. */
  function leftForApp (): { manager: InstanceType<typeof TabManager>, id: string, site: RecordedView, app: RecordedView } {
    const manager = newManager(ctxWithApps(APP))
    const id = manager.createTab(`${SITE}/start`)
    manager.navigate(id, `${APP}/consent`)
    return { manager, id, site: viewAt(0), app: viewAt(1) }
  }

  it('keeps the website\'s view when the tab moves to an app, emptied and off the window', () => {
    const { manager, site, app } = leftForApp()

    expect(site.webContents.close).not.toHaveBeenCalled()
    expect(site.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
    expect(fakeContentView.removeChildView).toHaveBeenCalledWith(site)
    expect(manager.activeWebContents()).toBe(app.webContents)
    expect(additionalArgumentsOf(app)).toEqual(['--orivon-app-tab'])
  })

  it('shows the kept view again when the app sends the tab back to the website, and keeps the app\'s', () => {
    const { manager, site, app } = leftForApp()

    app.webContents.emit('did-navigate', {}, `${SITE}/return`)

    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(site.webContents)
    expect(site.webContents.loadURL).toHaveBeenLastCalledWith(`${SITE}/return`)
    expect(fakeContentView.addChildView).toHaveBeenLastCalledWith(site)
    expect(app.webContents.close).not.toHaveBeenCalled()
    expect(app.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
  })

  it('hands the kept view to any website the tab next reaches, as one view serves every website in a tab', () => {
    const { manager, id, site } = leftForApp()

    manager.navigate(id, 'https://elsewhere.example/')

    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(site.webContents)
  })

  it('leaves the kept website view alone while the tab moves from one app to another, and still gives it back for the next website', () => {
    const manager = newManager(ctxWithApps(APP, 'https://other-app.example'))
    const id = manager.createTab(`${SITE}/start`)
    manager.navigate(id, `${APP}/consent`)
    manager.navigate(id, 'https://other-app.example/')

    expect(viewAt(0).webContents.close).not.toHaveBeenCalled()
    expect(viewAt(0).webContents.loadURL).toHaveBeenLastCalledWith('about:blank')

    manager.navigate(id, 'https://elsewhere.example/')

    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(viewAt(0).webContents)
  })

  it('leaves the website\'s view holding only the page it came back to, and keeps the pages before it as the tab\'s Back', () => {
    const { manager, site, app } = leftForApp()
    app.webContents.navigationHistory.entries = [`${APP}/consent`, `${SITE}/return`]
    app.webContents.navigationHistory.active = 1
    app.webContents.emit('did-navigate', {}, `${SITE}/return`)

    const history = site.webContents.navigationHistory
    // The blank page the view was parked on can commit after the tab is back: it is not the page it came back for.
    history.entries = [`${SITE}/start`, 'about:blank']
    history.active = 1
    site.webContents.emit('did-navigate', {}, 'about:blank')
    expect(history.entries).toHaveLength(2)

    history.entries = [`${SITE}/start`, 'about:blank', `${SITE}/return`]
    history.active = 2
    site.webContents.emit('did-navigate', {}, `${SITE}/return`)

    expect(history.entries).toEqual([`${SITE}/return`])
    expect(history.active).toBe(0)
    expect(manager.getState().tabs[0]?.canGoBack).toBe(true)
  })

  it('closes the kept website view when the tab closes', () => {
    const { manager, id, site, app } = leftForApp()

    manager.closeTab(id)

    expect(site.webContents.close).toHaveBeenCalledTimes(1)
    expect(app.webContents.close).toHaveBeenCalledTimes(1)
  })

  it('does not forget the tab when the kept website view is destroyed', () => {
    const { manager, id, site } = leftForApp()

    site.webContents.emit('destroyed')

    expect(manager.getState().tabs.map((t) => t.id)).toEqual([id])
  })

  it('closes the new-tab page\'s view rather than keeping it, when the tab goes from the new tab to an app', () => {
    const manager = newManager(ctxWithApps(APP))
    const id = manager.createTab()
    manager.navigate(id, `${APP}/consent`)

    expect(viewAt(0).webContents.close).toHaveBeenCalledTimes(1)
    manager.navigate(id, `${SITE}/`)
    expect(createdViews).toHaveLength(3)
  })

  it('keeps the view a new tab loaded a website in, which is where a typed address first goes', () => {
    const manager = newManager(ctxWithApps(APP))
    const id = manager.createTab()
    manager.navigate(id, `${SITE}/start`)
    viewAt(0).webContents.emit('did-navigate', {}, `${SITE}/start`)
    manager.navigate(id, `${APP}/consent`)

    expect(createdViews).toHaveLength(2)
    expect(viewAt(0).webContents.close).not.toHaveBeenCalled()
    viewAt(1).webContents.emit('did-navigate', {}, `${SITE}/return`)
    expect(manager.activeWebContents()).toBe(viewAt(0).webContents)
  })

  it('closes a website view that has an opener, as before', () => {
    const manager = newManager(ctxWithApps(APP))
    const id = manager.createTab(`${SITE}/start`)
    viewAt(0).webContents.opener = {}
    manager.navigate(id, `${APP}/consent`)

    expect(viewAt(0).webContents.close).toHaveBeenCalledTimes(1)
  })
})

function additionalArgumentsOf (view: RecordedView): string[] | undefined {
  return view.options.webPreferences?.['additionalArguments'] as string[] | undefined
}
