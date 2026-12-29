import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { SubsystemContext } from '../../registry.js'
import { openWebContent } from '../../startup/web-ready.js'
import type { TabRecord } from '../tab-types.js'

// Web pages may load: tab-open-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

// A view swap made after its page has committed (tab-view.ts, `did-navigate`) loads the page again in another view. These tests
// drive that swap through a TabManager with the fake WebContents tab-parking.test.ts uses, and read what the new view is given:
// the referrer the first load carried, and the sessionStorage of the page being left.
interface FakeWebContents extends EventEmitter {
  loadURL: ReturnType<typeof vi.fn>
  isDestroyed: ReturnType<typeof vi.fn>
  isLoading: ReturnType<typeof vi.fn>
  getURL: ReturnType<typeof vi.fn>
  getTitle: ReturnType<typeof vi.fn>
  navigationHistory: { entries: string[], active: number, [key: string]: unknown }
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  ipc: { on: ReturnType<typeof vi.fn> }
  close: ReturnType<typeof vi.fn<() => void>>
  setAudioMuted: ReturnType<typeof vi.fn>
  isCurrentlyAudible: ReturnType<typeof vi.fn>
  send: ReturnType<typeof vi.fn>
  mainFrame: { url: string }
  opener: { url: string } | null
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
  const history = {
    entries: [] as string[],
    active: -1,
    canGoBack: () => false,
    canGoForward: () => false,
    getActiveIndex: () => history.active,
    length: () => history.entries.length,
    getEntryAtIndex: (index: number) => ({ url: history.entries[index] ?? '' }),
    getAllEntries: () => history.entries.map((url) => ({ url, title: '' })),
    removeEntryAtIndex: () => false
  }
  emitter.loadURL = vi.fn(async () => {})
  emitter.isDestroyed = vi.fn(() => destroyed)
  emitter.isLoading = vi.fn(() => false)
  emitter.getURL = vi.fn(() => '')
  emitter.getTitle = vi.fn(() => '')
  emitter.navigationHistory = history
  emitter.setWindowOpenHandler = vi.fn()
  emitter.ipc = { on: vi.fn() }
  emitter.close = vi.fn(() => { destroyed = true; emitter.emit('destroyed') })
  emitter.setAudioMuted = vi.fn()
  emitter.isCurrentlyAudible = vi.fn(() => false)
  emitter.send = vi.fn()
  emitter.mainFrame = { url: '' }
  emitter.opener = null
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

const loadForPage = vi.hoisted(() => vi.fn())
vi.mock('../page-started-load.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../page-started-load.js')>(), loadForPage }))

const { TabManager } = await import('../tabs.js')
const { WebContentsView } = await import('electron')
const { noteDocumentRequest } = await import('../page-referrer-policy.js')
const { starterOf } = await import('../page-started-load.js')
const { repartitionView } = await import('../tab-parking.js')
const { setSiteRoutes } = await import('../../route/site-routes.js')
const { READ_TIMEOUT_MS, SESSION_STORAGE_CARRY_FLAG, SESSION_STORAGE_READ_CHANNEL, takeHeldStorage, takeStorageReport } = await import('../session-storage-handoff.js')

const fakeContentView = { children: [] as unknown[], addChildView: vi.fn(), removeChildView: vi.fn() }
const fakeBounds = { x: 0, y: 0, width: 800, height: 600 }
const DASHBOARD_URL = 'http://localhost:5999/newtab/'
const APP = 'https://app.example'
const SITE = 'https://site.example'

/** The origins in `known` are registered apps with no partition of their own; the set may grow while a test runs, as a site is let in. */
function newManager (known: Set<string>): InstanceType<typeof TabManager> {
  const isKnown = (origin: string): boolean => known.has(origin)
  const ctx = { broker: { app: { isRegisteredSync: isKnown, hasGrantsSync: isKnown }, dropOrigin: async () => {}, endVisit: async () => {} } } as unknown as SubsystemContext
  return new TabManager(fakeContentView as never, () => fakeBounds, vi.fn(), DASHBOARD_URL, ctx)
}

const viewAt = (index: number): RecordedView => createdViews[index] as RecordedView
const argsOf = (view: RecordedView): string[] | undefined => view.options.webPreferences?.['additionalArguments'] as string[] | undefined

/** Makes the page the view shows a committed one at `url`. */
function showing (view: RecordedView, url: string): void {
  view.webContents.getURL.mockReturnValue(url)
  view.webContents.mainFrame.url = url
}

/** What the page being left answers to the read main sent it. */
function answer (view: RecordedView, entries: unknown): void {
  const id = (view.webContents.send.mock.calls.at(-1) as [string, number])[1]
  takeStorageReport(view.webContents as never, view.webContents.mainFrame, { id, entries })
}

beforeEach(() => {
  createdViews.length = 0
  fakeContentView.addChildView.mockClear()
  fakeContentView.removeChildView.mockClear()
})
afterEach(() => { vi.useRealTimers(); setSiteRoutes(undefined) })

describe('a swap that stands in for a navigation a page started', () => {
  const NEWS = 'https://news.example/a'
  const onApp = (): { id: string, record: TabRecord } => {
    loadForPage.mockReset()
    const manager = newManager(new Set([APP]))
    const id = manager.createTab(`${APP}/home`)
    showing(viewAt(0), `${APP}/home`)
    return { id, record: manager.record(id) as TabRecord }
  }

  it('is marked as that page\'s load in the view it is made in', () => {
    const { id, record } = onApp()
    repartitionView(id, record, `${SITE}/x`, 'persist:other', false, undefined, true, NEWS)
    expect(loadForPage).toHaveBeenCalledExactlyOnceWith(viewAt(1).webContents, NEWS, `${SITE}/x`)
  })

  it('is marked too when the swap waits for the old page to hand over its storage, and never before it is made', async () => {
    const { id, record } = onApp()
    repartitionView(id, record, `${APP}/next`, undefined, false, undefined, true, NEWS)
    expect(createdViews).toHaveLength(1)
    expect(loadForPage).not.toHaveBeenCalled()
    answer(viewAt(0), [])
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    expect(loadForPage).toHaveBeenCalledExactlyOnceWith(viewAt(1).webContents, NEWS, `${APP}/next`)
  })

  it('is not marked when no page started it', () => {
    const { id, record } = onApp()
    repartitionView(id, record, `${SITE}/x`, 'persist:other')
    expect(loadForPage).not.toHaveBeenCalled()
  })
})

describe('a swap after the page committed sends the referrer its request carried', () => {
  /** A tab on a website that has gone to an app: [0] is the website's kept view, [1] the app's. */
  function leftForApp (): { manager: InstanceType<typeof TabManager>, app: RecordedView, site: RecordedView } {
    const manager = newManager(new Set([APP]))
    const id = manager.createTab(`${SITE}/start`)
    manager.navigate(id, `${APP}/consent`)
    return { manager, app: viewAt(1), site: viewAt(0) }
  }

  it('loads the page again with the origin the app\'s page sent across origins', () => {
    const { app, site } = leftForApp()
    noteDocumentRequest(app.webContents as never, `${SITE}/return`, { Referer: `${APP}/` })
    app.webContents.emit('did-navigate', {}, `${SITE}/return`)
    expect(site.webContents.loadURL).toHaveBeenLastCalledWith(`${SITE}/return`, { httpReferrer: { url: `${APP}/`, policy: 'default' } })
  })

  it('loads the whole address when the page asked for it and was sent it', () => {
    const { app, site } = leftForApp()
    noteDocumentRequest(app.webContents as never, `${SITE}/return`, { Referer: `${APP}/consent` })
    app.webContents.emit('did-navigate', {}, `${SITE}/return`)
    expect(site.webContents.loadURL).toHaveBeenLastCalledWith(`${SITE}/return`, { httpReferrer: { url: `${APP}/consent`, policy: 'unsafe-url' } })
  })

  it('is the load of the page that started it, and only while that navigation is the one that committed', () => {
    const { manager, app, site } = leftForApp()
    loadForPage.mockReset()
    app.webContents.emit('will-navigate', { url: `${SITE}/return`, isMainFrame: true, defaultPrevented: false, initiator: { url: `${APP}/consent`, parent: null }, preventDefault: () => {} })
    app.webContents.emit('did-navigate', {}, `${SITE}/return`)
    expect(loadForPage).toHaveBeenCalledExactlyOnceWith(site.webContents, `${APP}/consent`, `${SITE}/return`)
    expect(starterOf(app.webContents as never)).toBeUndefined()
    expect(manager.activeWebContents()).toBe(site.webContents)
  })

  it('is no page\'s load when the browser started it', () => {
    const { app } = leftForApp()
    loadForPage.mockReset()
    app.webContents.emit('did-navigate', {}, `${SITE}/return`)
    expect(loadForPage).not.toHaveBeenCalled()
  })

  it('loads it with no referrer when the request sent none: a page that asked for none is not given one', () => {
    const { app, site } = leftForApp()
    noteDocumentRequest(app.webContents as never, `${SITE}/return`, { Accept: '*/*' })
    app.webContents.emit('did-navigate', {}, `${SITE}/return`)
    expect(site.webContents.loadURL).toHaveBeenLastCalledWith(`${SITE}/return`)
  })

  it('loads it with no referrer when the request was never seen', () => {
    const { app, site } = leftForApp()
    app.webContents.emit('did-navigate', {}, `${SITE}/return`)
    expect(site.webContents.loadURL).toHaveBeenLastCalledWith(`${SITE}/return`)
  })

  it('carries the pages before it and loads the committed one last with the referrer, in a tab with a history', () => {
    const { app, site } = leftForApp()
    app.webContents.navigationHistory.entries = [`${SITE}/start`, `${APP}/consent`, `${SITE}/return`]
    app.webContents.navigationHistory.active = 2
    noteDocumentRequest(app.webContents as never, `${SITE}/return`, { Referer: `${APP}/` })
    app.webContents.emit('did-navigate', {}, `${SITE}/return`)
    expect(site.webContents.loadURL).toHaveBeenLastCalledWith(`${SITE}/return`, { httpReferrer: { url: `${APP}/`, policy: 'default' } })
  })
})

describe('a swap after the page committed carries its sessionStorage to the view that replaces it', () => {
  /** A tab on a website that is then let in as an app: [0] is the website's view, showing `page`. */
  function letIn (): { manager: InstanceType<typeof TabManager>, known: Set<string>, site: RecordedView, page: string } {
    const known = new Set<string>()
    const manager = newManager(known)
    manager.createTab(`${SITE}/start`)
    const site = viewAt(0)
    const page = `${SITE}/start`
    showing(site, page)
    known.add(SITE)
    return { manager, known, site, page }
  }

  it('reads it from the page, then swaps in a view built to take it, holding it for the first document of the origin', async () => {
    const { manager, site, page } = letIn()
    site.webContents.emit('did-navigate', {}, page)
    expect(site.webContents.send).toHaveBeenCalledWith(SESSION_STORAGE_READ_CHANNEL, expect.any(Number))
    // Nothing has moved while the page is being asked.
    expect(createdViews).toHaveLength(1)
    expect(manager.activeWebContents()).toBe(site.webContents)

    answer(site, [['challenge', 'one']])
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    const next = viewAt(1)
    expect(manager.activeWebContents()).toBe(next.webContents)
    expect(argsOf(next)).toEqual(['--orivon-app-tab', SESSION_STORAGE_CARRY_FLAG])
    showing(next, page)
    expect(takeHeldStorage(next.webContents as never, next.webContents.mainFrame)).toEqual([['challenge', 'one']])
    expect(takeHeldStorage(next.webContents as never, next.webContents.mainFrame)).toBeNull()
    expect(next.webContents.loadURL).toHaveBeenCalledWith(page)
  })

  it('passes the referrer of the first load with it', async () => {
    const { site, page } = letIn()
    noteDocumentRequest(site.webContents as never, page, { Referer: 'https://elsewhere.example/' })
    site.webContents.emit('did-navigate', {}, page)
    answer(site, [['challenge', 'one']])
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    expect(viewAt(1).webContents.loadURL).toHaveBeenCalledWith(page, { httpReferrer: { url: 'https://elsewhere.example/', policy: 'default' } })
  })

  it('swaps with no flag for a view that has nothing to take when the page holds nothing', async () => {
    const { site, page } = letIn()
    site.webContents.emit('did-navigate', {}, page)
    answer(site, [])
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    expect(argsOf(viewAt(1))).toEqual(['--orivon-app-tab'])
  })

  it('swaps without it, after the wait, when the page does not answer, and a late answer changes nothing', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { site, page } = letIn()
    site.webContents.emit('did-navigate', {}, page)
    expect(createdViews).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS)
    expect(createdViews).toHaveLength(2)
    expect(argsOf(viewAt(1))).toEqual(['--orivon-app-tab'])
    answer(site, [['challenge', 'late']])
    expect(takeHeldStorage(viewAt(1).webContents as never, viewAt(1).webContents.mainFrame)).toBeNull()
  })

  it('refuses a report past the limit Chromium keeps and swaps without it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { site, page } = letIn()
    site.webContents.emit('did-navigate', {}, page)
    answer(site, [['big', 'v'.repeat(5 * 1024 * 1024 + 1)]])
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    expect(argsOf(viewAt(1))).toEqual(['--orivon-app-tab'])
  })

  it('makes no swap when the tab has moved on while the page was being asked', async () => {
    const { manager, site, page } = letIn()
    site.webContents.emit('did-navigate', {}, page)
    const [, asked] = site.webContents.send.mock.calls.at(-1) as [string, number]
    showing(site, `${SITE}/elsewhere`)
    site.webContents.emit('did-navigate', {}, `${SITE}/elsewhere`)
    takeStorageReport(site.webContents as never, site.webContents.mainFrame, { id: asked, entries: [['challenge', 'one']] })
    await Promise.resolve()
    await Promise.resolve()
    expect(createdViews).toHaveLength(1)
    expect(manager.activeWebContents()).toBe(site.webContents)
  })

  it('logs a swap that fails once the page has answered, leaves the tab on the view it had, and rejects nothing', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { manager, site, page } = letIn()
    site.webContents.emit('did-navigate', {}, page)
    vi.mocked(WebContentsView).mockImplementationOnce(function () { throw new Error('no view') })
    answer(site, [['challenge', 'one']])
    await vi.waitFor(() => { expect(logged).toHaveBeenCalledWith(expect.stringContaining('failed'), expect.any(Error)) })
    expect(manager.activeWebContents()).toBe(site.webContents)
    expect(createdViews).toHaveLength(1)
    logged.mockRestore()
  })

  it('makes no swap when the view was closed while the page was being asked', async () => {
    const { site, page } = letIn()
    site.webContents.emit('did-navigate', {}, page)
    answer(site, [['challenge', 'one']])
    site.webContents.close()
    await Promise.resolve()
    await Promise.resolve()
    expect(createdViews).toHaveLength(1)
  })

  it('does the same for the address of the page typed again, the page keeping the referrer it was loaded with', async () => {
    const known = new Set<string>()
    const manager = newManager(known)
    const id = manager.createTab(`${SITE}/start`)
    const site = viewAt(0)
    showing(site, `${SITE}/start`)
    noteDocumentRequest(site.webContents as never, `${SITE}/start`, { Referer: 'https://elsewhere.example/' })
    site.webContents.emit('did-navigate', {}, `${SITE}/start`)
    expect(createdViews).toHaveLength(1)

    known.add(SITE)
    manager.navigate(id, `${SITE}/start`)
    expect(site.webContents.send).toHaveBeenCalledWith(SESSION_STORAGE_READ_CHANNEL, expect.any(Number))
    expect(createdViews).toHaveLength(1)
    answer(site, [['challenge', 'one']])
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    const next = viewAt(1)
    expect(argsOf(next)).toEqual(['--orivon-app-tab', SESSION_STORAGE_CARRY_FLAG])
    expect(next.webContents.loadURL).toHaveBeenCalledWith(`${SITE}/start`, { httpReferrer: { url: 'https://elsewhere.example/', policy: 'default' } })
    showing(next, `${SITE}/start`)
    expect(takeHeldStorage(next.webContents as never, next.webContents.mainFrame)).toEqual([['challenge', 'one']])
  })

  it('sends no referrer for another address typed in the tab, though it carries the storage of a page of its origin', async () => {
    const known = new Set<string>()
    const manager = newManager(known)
    const id = manager.createTab(`${SITE}/start`)
    const site = viewAt(0)
    showing(site, `${SITE}/start`)
    noteDocumentRequest(site.webContents as never, `${SITE}/start`, { Referer: 'https://elsewhere.example/' })
    site.webContents.emit('did-navigate', {}, `${SITE}/start`)
    known.add(SITE)
    manager.navigate(id, `${SITE}/second`)
    answer(site, [['challenge', 'one']])
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    expect(viewAt(1).webContents.loadURL).toHaveBeenCalledWith(`${SITE}/second`)
  })

  it('swaps at once, asking nothing, when the page left is of another origin: its storage is not the new page\'s', () => {
    const { manager, site } = letIn()
    showing(site, 'https://elsewhere.example/page')
    site.webContents.emit('did-navigate', {}, `${SITE}/start`)
    expect(site.webContents.send).not.toHaveBeenCalled()
    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(viewAt(1).webContents)
    expect(argsOf(viewAt(1))).toEqual(['--orivon-app-tab'])
  })

  it('swaps at once, asking nothing, for a popup that still has its opener: the page it committed would run with that opener while the swap waited', () => {
    const { manager, site } = letIn()
    site.webContents.opener = { url: 'https://elsewhere.example/page' }
    site.webContents.emit('did-navigate', {}, `${SITE}/start`)
    expect(site.webContents.send).not.toHaveBeenCalled()
    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(viewAt(1).webContents)
    expect(argsOf(viewAt(1))).toEqual(['--orivon-app-tab'])
  })

  it('swaps at once, asking nothing, for a parked view that returns: it holds its own', () => {
    const manager = newManager(new Set([APP]))
    const id = manager.createTab(`${SITE}/start`)
    manager.navigate(id, `${APP}/consent`)
    const app = viewAt(1)
    showing(app, `${SITE}/return`)
    app.webContents.emit('did-navigate', {}, `${SITE}/return`)
    expect(app.webContents.send).not.toHaveBeenCalled()
    expect(manager.activeWebContents()).toBe(viewAt(0).webContents)
  })
})

describe('what a page writes to its address while its view is replaced to load it again', () => {
  /** A tab on a website that is let in as an app while it shows its page, then sent to that page's address again. */
  function enteredWhileShowing (): { site: RecordedView } {
    const known = new Set<string>()
    const manager = newManager(known)
    const id = manager.createTab(`${SITE}/`)
    const site = viewAt(0)
    showing(site, `${SITE}/`)
    known.add(SITE)
    manager.navigate(id, `${SITE}/`)
    return { site }
  }

  it('opens the app where the page is once it has answered, when it wrote while it was read', async () => {
    const { site } = enteredWhileShowing()
    showing(site, `${SITE}/?q=sent`)
    answer(site, [])
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    expect(viewAt(1).webContents.loadURL).toHaveBeenCalledWith(`${SITE}/?q=sent`)
  })

  it('makes no swap when the address of another site is on its way into the tab, which the tab names before it commits', async () => {
    const { site } = enteredWhileShowing()
    showing(site, 'https://typed.example/')
    answer(site, [])
    await Promise.resolve()
    await Promise.resolve()
    expect(createdViews).toHaveLength(1)
  })

  it('sends the app on to what the page writes after the swap, as the page leaves', async () => {
    const { site } = enteredWhileShowing()
    answer(site, [])
    await vi.waitFor(() => { expect(createdViews).toHaveLength(2) })
    site.webContents.emit('did-navigate-in-page', {}, `${SITE}/?q=late`, true)
    site.webContents.emit('did-navigate', {}, 'about:blank')
    expect(viewAt(1).webContents.loadURL).toHaveBeenLastCalledWith(`${SITE}/?q=late`, undefined)
  })
})

describe('a swap that crosses a route carries nothing', () => {
  it('asks the page nothing when the swap moves the website into the session of a tunnel turned on while the page loaded', () => {
    const manager = newManager(new Set())
    manager.createTab(`${SITE}/start`)
    const site = viewAt(0)
    showing(site, `${SITE}/start`)
    // The site's tunnel is turned on after the page committed in the shared session: the view that loads it again is the tunnel's.
    setSiteRoutes({ profileFor: () => 'nym' })
    site.webContents.emit('did-navigate', {}, `${SITE}/start`)
    expect(site.webContents.send).not.toHaveBeenCalled()
    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(viewAt(1).webContents)
    expect(argsOf(viewAt(1))).toBeUndefined()
    expect(viewAt(1).webContents.loadURL).toHaveBeenCalledWith(`${SITE}/start`)
  })
})

describe('a view swap ends the address a typed search was loading, unless it is the swap that loads the search', () => {
  const SEARCH = 'https://engine.example/#/search?q=cats'
  /** A tab on a website whose record says a search typed into it is loading. */
  function typing (): { id: string, record: TabRecord } {
    const manager = newManager(new Set())
    const id = manager.createTab(`${SITE}/start`)
    const record = (manager as unknown as { tabs: Map<string, TabRecord> }).tabs.get(id) as TabRecord
    record.typedSearch = SEARCH
    return { id, record }
  }

  it('ends it when the swap loads another page, as a step back out of the view does: the events of the view that loaded the search are ignored from then on', () => {
    const { id, record } = typing()
    repartitionView(id, record, `${SITE}/back`, undefined, true)
    expect(record.typedSearch).toBeUndefined()
  })

  it('keeps it for the swap that loads the search itself in the view that takes the tab', () => {
    const { id, record } = typing()
    repartitionView(id, record, SEARCH, undefined)
    expect(record.typedSearch).toBe(SEARCH)
  })
})
