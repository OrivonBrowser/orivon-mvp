import { describe, expect, it, vi } from 'vitest'

// The real ExtensionStore and TabsAPI: which window `chrome.tabs.create` hands the host.
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] },
  BaseWindow: { getAllWindows: () => [] },
  webContents: { fromId: () => ({}) },
  nativeImage: {}
}))

const { ExtensionStore } = await import('../../../../vendor/electron-chrome-extensions/src/browser/store.js')
const { TabsAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/tabs.js')
const { WindowsAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/windows.js')

let nextId = 1
const fakeWindow = (): any => ({ id: nextId++, isDestroyed: () => false, isFocused: () => false, getSize: () => [800, 600], on: vi.fn(), once: vi.fn() })
const fakeTab = (): any => ({
  id: nextId++, isDestroyed: () => false, isCurrentlyAudible: () => false, audioMuted: false, isLoading: () => false,
  getTitle: () => 'T', getURL: () => 'https://a.example/', getType: () => 'window', favicon: undefined,
  on: vi.fn(), once: vi.fn(), off: vi.fn()
})

function setup () {
  const handlers = new Map<string, (...args: any[]) => any>()
  const router = {
    apiHandler: () => (name: string, fn: (...args: any[]) => unknown) => { handlers.set(name, fn) },
    broadcastEvent: () => {}
  }
  const popups = new Set<unknown>()
  const asked: Array<number | undefined> = []
  const [ordinary, popup] = [fakeWindow(), fakeWindow()]
  popups.add(popup)
  const store = new ExtensionStore({
    createTab: async (details: { windowId?: number }) => { asked.push(details.windowId); return [fakeTab(), popup] },
    windowType: (win: unknown) => popups.has(win) ? 'popup' : 'normal'
  } as never)
  new TabsAPI({ router, store, session: {} } as never)
  store.addTab(fakeTab(), ordinary)
  store.addTab(fakeTab(), popup)
  // Made after the windows are there: their details are not what is asked about here.
  const windows = new WindowsAPI({ router, store, session: {} } as never)
  const create = (details: object, sender: unknown = {}) => handlers.get('tabs.create')?.({ type: 'frame', sender, extension: { id: 'x', manifest: {} } }, details)
  return { store, windows, ordinary, popup, asked, create }
}

describe('the window chrome.tabs.create names to the host', () => {
  it('is the ordinary window used last when the call names none, though a popup window is in front', async () => {
    const s = setup()
    s.windows.onFocusChanged(s.popup.id)
    await s.create({})
    expect(s.asked).toEqual([s.ordinary.id])
  })

  it('is left to the host once that window has closed', async () => {
    const s = setup()
    s.windows.onFocusChanged(s.popup.id)
    await s.store.removeWindow(Object.assign(s.ordinary, { destroy: vi.fn() }))
    await s.create({})
    expect(s.asked).toEqual([undefined])
  })

  it('is the one the call names, a popup window included', async () => {
    const s = setup()
    await s.create({ windowId: s.popup.id })
    expect(s.asked).toEqual([s.popup.id])
  })

  it('is the caller\'s own window for the current-window constant, never the constant', async () => {
    const s = setup()
    const page = fakeTab()
    s.store.addTab(page, s.ordinary)
    s.windows.onFocusChanged(s.popup.id)
    await s.create({ windowId: -2 }, page)
    expect(s.asked).toEqual([s.ordinary.id])
  })
})
