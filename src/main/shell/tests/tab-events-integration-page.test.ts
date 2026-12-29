// The page of an integration's dashboard opened as a tab of its own keeps its sealed session while it shows that page, and is an ordinary tab the moment it shows anything else.
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'

vi.mock('electron', () => ({
  WebContentsView: vi.fn().mockImplementation(function (this: { webContents: unknown, setBounds: unknown, setVisible: unknown, setBackgroundColor: unknown }, options: Record<string, unknown>) {
    this.webContents = options['webContents'] ?? fakeContents()
    this.setBounds = vi.fn()
    this.setVisible = vi.fn()
    this.setBackgroundColor = vi.fn()
  }),
  Menu: { buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })) },
  clipboard: { writeText: vi.fn() }
}))
vi.mock('../question/ask-question.js', () => ({ askQuestion: vi.fn() }))
vi.mock('../../../loader/electron/serve.js', () => ({ isOriginServedFromCacheSync: () => false }))

const { wireView } = await import('../tab-view.js')
type Record_ = Parameters<typeof wireView>[1]

const SEALED = 'persist:dashboard-sealed'
const PAGE = 'https://site.example/records.html'

interface FakeContents extends EventEmitter {
  opener: unknown
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  ipc: { on: ReturnType<typeof vi.fn> }
  loadURL: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  getURL: () => string
  isDestroyed: () => boolean
  navigationHistory: { canGoBack: () => boolean, canGoForward: () => boolean, goBack: () => void, goForward: () => void, getAllEntries: () => never[], getActiveIndex: () => number }
}

function fakeContents (): FakeContents {
  const wc = new EventEmitter() as FakeContents
  wc.opener = null
  wc.setWindowOpenHandler = vi.fn()
  wc.ipc = { on: vi.fn() }
  wc.loadURL = vi.fn(async () => {})
  wc.close = vi.fn()
  wc.getURL = () => PAGE
  wc.isDestroyed = () => false
  wc.navigationHistory = { canGoBack: () => false, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn(), getAllEntries: () => [], getActiveIndex: () => -1 }
  return wc
}

function pageTab (wc: FakeContents): Record_ {
  const host = {
    preloadPath: '/preload/app.js',
    broker: { app: { isRegisteredSync: () => false, hasGrantsSync: () => false } } as unknown as Broker,
    dashboardUrl: 'http://localhost:5999/newtab/',
    window: { isDestroyed: () => false },
    isShown: () => true,
    attachView: vi.fn(),
    paneCommitted: vi.fn(),
    devtools: undefined,
    emitState: vi.fn(),
    captureFavicon: vi.fn(async () => {}),
    forgetTab: vi.fn(),
    atCapacity: () => false,
    isClosing: () => false
  }
  return { host, view: { webContents: wc } as never, favicon: null, faviconOrigin: null, pendingFaviconUrl: null, partition: SEALED, isDashboardTab: false, dashboardUrl: PAGE, internalPage: null, parkedViews: new Map() } as unknown as Record_
}

describe('wireView -- a dashboard page opened as a tab of its own', () => {
  it('stays in its sealed session, and keeps its mark, while it shows its page', () => {
    const wc = fakeContents()
    const tab = pageTab(wc)
    const view = tab.view
    wireView('tab-1', tab)

    wc.emit('did-navigate', {}, PAGE)
    wc.emit('did-navigate', {}, `${PAGE}?name=a`)

    expect(tab.view).toBe(view)
    expect(tab.partition).toBe(SEALED)
    expect(tab.dashboardUrl).toBe(PAGE)
    expect(tab.isDashboardTab).toBe(false)
  })

  it('is an ordinary tab once it shows another address: the mark is gone and the view moves to that address\' own session', () => {
    const wc = fakeContents()
    const tab = pageTab(wc)
    wireView('tab-1', tab)

    wc.emit('did-navigate', {}, 'https://elsewhere.example/')

    expect(tab.dashboardUrl).toBeUndefined()
    expect(tab.partition).toBeUndefined()
  })
})
