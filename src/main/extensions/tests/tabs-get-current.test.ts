import { describe, expect, it, vi } from 'vitest'

// chrome.tabs.getCurrent is the tab the asking page is in, whichever tab is in front.
vi.mock('electron', () => ({ BaseWindow: {}, BrowserWindow: {}, nativeImage: {}, Menu: class {}, MenuItem: class {}, app: {} }))

const { TabsAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/tabs.js')

function setup (): { getCurrent: (event: unknown) => unknown, background: object } {
  const front = { id: 1 }
  const background = { id: 2 }
  const handlers = new Map<string, (event: unknown) => unknown>()
  const api = new TabsAPI({
    router: { apiHandler: () => (name: string, fn: (event: unknown) => unknown) => { handlers.set(name, fn) } },
    store: { tabs: new Set([front, background]), on: vi.fn(), getActiveTabOfCurrentWindow: () => front },
    session: { extensions: { on: vi.fn() } }
  } as never)
  ;(api as any).getTabDetails = (tab: { id: number }) => ({ id: tab.id })
  return { getCurrent: (event) => handlers.get('tabs.getCurrent')!(event), background }
}

const extension = { id: 'a'.repeat(32), manifest: { permissions: [] } }

describe('chrome.tabs.getCurrent', () => {
  it('answers with the tab of the page that asks, not the one in front', () => {
    const { getCurrent, background } = setup()
    expect(getCurrent({ type: 'frame', sender: background, extension })).toMatchObject({ id: 2 })
  })

  it('answers undefined to a popup, a panel or a worker, which are in no tab', () => {
    const { getCurrent } = setup()
    expect(getCurrent({ type: 'frame', sender: { id: 9 }, extension })).toBeUndefined()
    expect(getCurrent({ type: 'service-worker', sender: {}, extension })).toBeUndefined()
  })
})
