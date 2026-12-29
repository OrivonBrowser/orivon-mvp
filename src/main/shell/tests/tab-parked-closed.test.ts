// A kept view whose page something else closed: an update settling, or a block, closes pages the tab keeps.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { SubsystemContext } from '../../registry.js'
import { openWebContent } from '../../startup/web-ready.js'

openWebContent()

/** A tab's history as a list of URLs, which a test sets directly. Removing
 * the active entry is refused, as Electron refuses it. */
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
  Object.assign(emitter, { isCurrentlyAudible: () => false, setAudioMuted: () => {} })
  emitter.getURL = vi.fn(() => '')
  emitter.getTitle = vi.fn(() => '')
  emitter.navigationHistory = makeFakeHistory()
  emitter.setWindowOpenHandler = vi.fn()
  emitter.ipc = { on: vi.fn() }
  // Real Electron destruction can fire 'destroyed' synchronously from
  // close() -- mirrored here so a repartitionView() that forgot to strip
  // the OLD view's listener FIRST would be caught by this test file, not
  // just in a real launch.
  // As Electron leaves it: a closed view has no webContents at all.
  emitter.close = vi.fn(() => {
    destroyed = true
    const view = createdViews.find((made) => made.webContents === emitter)
    if (view !== undefined) Object.assign(view, { webContents: undefined })
    emitter.emit('destroyed')
  })
  return emitter
}

vi.mock('electron', () => ({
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
}))

const { served } = vi.hoisted(() => ({ served: new Set<string>() }))
vi.mock('../../../loader/electron/serve.js', () => ({
  isOriginServedFromCacheSync: (origin: string) => served.has(origin)
}))

const { TabManager } = await import('../tabs.js')

const APP = 'https://app.example'
const fakeContentView = { children: [] as unknown[], addChildView: vi.fn(), removeChildView: vi.fn() }

/** A tab that left an installed app for a website, keeping the app's view, which something else then closed. */
function leftAndClosed (): { manager: InstanceType<typeof TabManager>, id: string, app: FakeWebContents } {
  served.add(APP)
  const ctx = { broker: { app: { isRegisteredSync: (origin: string) => origin === APP }, dropOrigin: async () => {}, endVisit: async () => {} } } as unknown as SubsystemContext
  const manager = new TabManager(fakeContentView as never, () => ({ x: 0, y: 0, width: 800, height: 600 }), vi.fn(), 'http://localhost:5999/newtab/', ctx)
  const id = manager.createTab(`${APP}/start`)
  const app = (createdViews[0] as RecordedView).webContents
  app.emit('did-navigate', {}, 'https://idp.example/authorize')
  ;(app.close as () => void)()
  return { manager, id, app }
}

beforeEach(() => {
  createdViews.length = 0
  served.clear()
})

describe('TabManager -- a kept view something else closed', () => {
  it('the tab still closes, and a neighbour comes forward', () => {
    const { manager, id } = leftAndClosed()
    const other = manager.createTab('https://other.example/')
    manager.activateTab(id)

    manager.closeTab(id)

    expect(manager.getState().tabs.map((t) => t.id)).toEqual([other])
    expect(manager.getState().activeTabId).toBe(other)
  })

  it('the window still closes', () => {
    const { manager } = leftAndClosed()

    expect(() => { manager.dispose() }).not.toThrow()
  })

  it('going back to the app gets a fresh view', () => {
    const { manager, id } = leftAndClosed()

    manager.navigate(id, `${APP}/again`)

    expect(createdViews).toHaveLength(3)
    expect(manager.activeWebContents()).toBe((createdViews[2] as RecordedView).webContents)
  })
})
