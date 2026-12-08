// What the TabManager tests share: the fake views and webContents, the mocks a test file registers with `vi.mock`
// before it imports `../tabs.js`, and the manager and context a test builds on them.
import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'

// tabs.ts imports WebContentsView directly from 'electron' at module scope --
// outside a real Electron process this cannot even be imported without
// mocking it first (same reasoning as src/preload/surface/tests/orivon.test.ts).
// The fake webContents is a REAL EventEmitter, not a bag of vi.fn() no-ops:
// the swap-on-navigate behaviour under test depends on which view's listeners act
// for the tab (a swapped-out view's 'destroyed' must not reach forgetTab(),
// and a kept one's events must not reach the tab at all), and that is only
// observable by actually emitting events through it.
/** A tab's history as a list of URLs, which a test sets directly. Removing
 * the active entry is refused, as Electron refuses it. */
export interface FakeHistory {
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

export interface FakeWebContents extends EventEmitter {
  loadURL: ReturnType<typeof vi.fn>
  isDestroyed: ReturnType<typeof vi.fn>
  isLoading: ReturnType<typeof vi.fn>
  getURL: ReturnType<typeof vi.fn>
  getTitle: ReturnType<typeof vi.fn>
  navigationHistory: FakeHistory
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  ipc: { on: ReturnType<typeof vi.fn> }
  close: ReturnType<typeof vi.fn>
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

export interface RecordedView {
  options: { webPreferences?: Record<string, unknown> }
  webContents: FakeWebContents
  setBounds: ReturnType<typeof vi.fn>
  setVisible: ReturnType<typeof vi.fn>
  setBackgroundColor: ReturnType<typeof vi.fn>
}
export const createdViews: RecordedView[] = []

export function makeFakeWebContents (): FakeWebContents {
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
  // Real Electron destruction can fire 'destroyed' synchronously from
  // close() -- mirrored here so a repartitionView() that forgot to strip
  // the OLD view's listener FIRST would be caught by this test file, not
  // just in a real launch.
  emitter.close = vi.fn(() => { destroyed = true; emitter.emit('destroyed') })
  return emitter
}

/** `vi.mock('electron', electronMock)`: the one thing `tabs.ts` takes from `electron`. */
export function electronMock () {
  return {
    nativeTheme: { shouldUseDarkColors: false },
    WebContentsView: vi.fn().mockImplementation(function (this: RecordedView, options: RecordedView['options'] & { webContents?: FakeWebContents }) {
      this.options = options
      // An adopted popup arrives with Chromium's own webContents.
      this.webContents = options.webContents ?? makeFakeWebContents()
      this.setBounds = vi.fn()
      this.setVisible = vi.fn()
      this.setBackgroundColor = vi.fn()
      createdViews.push(this)
    })
  }
}

// F35 regression test needs to force fetchFaviconDataUrlCached to reject on
// demand -- everything else keeps the real favicon-fetch.ts (pure functions
// like pickFaviconUrl are exercised for real elsewhere in a tab-creation flow).
/** `vi.mock('../../browsing/favicon-fetch.js', async (importOriginal) => withStubbedFaviconFetch(await importOriginal()))`. */
export function withStubbedFaviconFetch<T extends object> (actual: T): T & { fetchFaviconDataUrlCached: ReturnType<typeof vi.fn> } {
  return { ...actual, fetchFaviconDataUrlCached: vi.fn().mockResolvedValue(null) }
}

// ONLY a cache-served origin gets its own partition: mocked the same way
// tab-view.test.ts does, since the real registry is a module-level Set a test
// never populates otherwise.
export const served = new Set<string>()
/** `vi.mock('../../../loader/electron/serve.js', serveMock)`. */
export function serveMock () {
  return { isOriginServedFromCacheSync: (origin: string) => served.has(origin) }
}

export const fakeContentView = { children: [] as unknown[], addChildView: vi.fn(), removeChildView: vi.fn() }
export const fakeBounds = { x: 0, y: 0, width: 800, height: 600 }
export const fakeCtx = {} as SubsystemContext
export const DASHBOARD_URL = 'http://localhost:5999/newtab/'

/** `newManager(ctx)` for a test file that has imported `TabManager` after its mocks: `const newManager = makeNewManager(TabManager)`. */
export function makeNewManager (TabManager: typeof import('../tabs.js').TabManager) {
  return (ctx: SubsystemContext = fakeCtx): InstanceType<typeof TabManager> => new TabManager(
    fakeContentView as never,
    () => fakeBounds,
    vi.fn(),
    DASHBOARD_URL,
    ctx
  )
}

export function partitionOf (view: RecordedView): unknown {
  return view.options.webPreferences?.['partition']
}

export function additionalArgumentsOf (view: RecordedView): string[] | undefined {
  return view.options.webPreferences?.['additionalArguments'] as string[] | undefined
}

/** A fake `SubsystemContext` for a caller-supplied set of ORIGINS THAT ARE
 * REAL INSTALLED APPS: registered with the broker (ADR-0017's app-tab fetch
 * flag) and served from the pinned cache (the only thing that earns a
 * partition) -- what a real install always does at once, so these tests
 * keep exercising one installed app rather than the two questions
 * separately. `tab-view.test.ts` is where the registered/cache-served
 * DISTINCTION itself is proven. */
export function ctxWithRegisteredOrigins (...origins: string[]): SubsystemContext {
  const registered = new Set(origins)
  for (const origin of origins) served.add(origin)
  return {
    // dropOrigin fires on every navigation and close (tab-view.ts's own
    // origin-liveness tracking), whether or not a test cares -- a no-op
    // default keeps that side effect harmless here; a test asserting on it
    // supplies its own broker instead.
    broker: { app: { isRegisteredSync: (origin: string) => registered.has(origin) }, dropOrigin: async () => {}, endVisit: async () => {} }
  } as unknown as SubsystemContext
}

/** For `beforeEach`: no view, served origin or call from an earlier test. */
export function resetFakes (): void {
  createdViews.length = 0
  served.clear()
  fakeContentView.addChildView.mockClear()
  fakeContentView.removeChildView.mockClear()
}
