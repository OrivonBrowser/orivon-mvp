import { describe, expect, it, vi } from 'vitest'
import type { ShellWindow } from '../../shell/window-registry.js'
import { showApp, type AppWindows } from '../show-app.js'

vi.mock('../../shell/tab-partition.js', () => ({ partitionForTab: (_url: string, choice: string | undefined) => choice === undefined ? undefined : 'persist:proxy-profile' }))

const APP = 'https://torrent.example'

function shellWindow (): { entry: ShellWindow, activateTab: ReturnType<typeof vi.fn>, createTab: ReturnType<typeof vi.fn>, window: Record<string, ReturnType<typeof vi.fn>> } {
  const activateTab = vi.fn()
  const createTab = vi.fn()
  const record = vi.fn(() => undefined)
  const window = { isMinimized: vi.fn(() => true), restore: vi.fn(), show: vi.fn(), focus: vi.fn() }
  return { entry: { window, tabs: { activateTab, createTab, record } } as unknown as ShellWindow, activateTab, createTab, window }
}

describe('showApp', () => {
  it('shows the tab already on the app, in the window that holds it, and opens none', () => {
    const holder = shellWindow()
    const other = shellWindow()
    const tab = {}
    const windows: AppWindows = { liveTabsOn: () => [tab], findTab: (contents) => contents === (tab as never) ? { window: holder.entry, tabId: 't1' } : null, focused: () => other.entry }
    Object.assign(holder.entry.tabs, { record: () => ({ view: { webContents: tab } }) })
    const meant = showApp(windows, APP, {})
    expect([meant?.page(), meant?.opened]).toEqual([tab, false])
    expect(holder.activateTab).toHaveBeenCalledWith('t1')
    expect(holder.window['restore']).toHaveBeenCalled()
    expect(holder.window['focus']).toHaveBeenCalled()
    expect(holder.createTab).not.toHaveBeenCalled()
    expect(other.createTab).not.toHaveBeenCalled()
  })

  it('opens the app in a new tab of the window the link came from when none shows it', () => {
    const origin = shellWindow()
    const other = shellWindow()
    const from = {}
    const windows: AppWindows = { liveTabsOn: () => [], findTab: (contents) => contents === (from as never) ? { window: origin.entry, tabId: 't9' } : null, focused: () => other.entry }
    const opened = {}
    origin.createTab.mockReturnValue('new')
    let view: object = opened
    Object.assign(origin.entry.tabs, { record: (id: string) => id === 'new' ? { view: { webContents: view } } : undefined })
    const meant = showApp(windows, APP, from)
    expect([meant?.page(), meant?.opened]).toEqual([opened, true])
    view = {}
    expect(meant?.page()).toBe(view)
    expect(origin.createTab).toHaveBeenCalledWith(`${APP}/`, true, undefined, undefined)
    expect(origin.window['focus']).toHaveBeenCalled()
    expect(other.createTab).not.toHaveBeenCalled()
  })

  describe('a link from a tab set to a tunnel', () => {
    function rig (shown: Array<{ partition: string | undefined }>) {
      const origin = shellWindow()
      const from = {}
      const tabs = shown.map(() => ({}))
      const records = new Map<string, object>([['from', { tunnelChoice: 'socks5', partition: 'persist:proxy-profile' }], ...shown.map((record, index): [string, object] => [`shown-${index}`, record])])
      Object.assign(origin.entry.tabs, { record: (id: string) => records.get(id) })
      const windows: AppWindows = {
        liveTabsOn: () => tabs,
        findTab: (contents) => contents === (from as never) ? { window: origin.entry, tabId: 'from' } : tabs.indexOf(contents as never) < 0 ? null : { window: origin.entry, tabId: `shown-${tabs.indexOf(contents as never)}` },
        focused: () => origin.entry
      }
      showApp(windows, APP, from)
      return origin
    }

    it('opens the app in that tunnel', () => {
      expect(rig([]).createTab).toHaveBeenCalledWith(`${APP}/`, true, undefined, 'socks5')
    })

    it('does not hand the link to a tab showing the app outside that tunnel', () => {
      const origin = rig([{ partition: undefined }])
      expect(origin.activateTab).not.toHaveBeenCalled()
      expect(origin.createTab).toHaveBeenCalledWith(`${APP}/`, true, undefined, 'socks5')
    })

    it('shows the tab that already has the app in that tunnel', () => {
      const origin = rig([{ partition: undefined }, { partition: 'persist:proxy-profile' }])
      expect(origin.activateTab).toHaveBeenCalledWith('shown-1')
      expect(origin.createTab).not.toHaveBeenCalled()
    })
  })

  it('falls back to the window in use, and does nothing when there is none', () => {
    const focused = shellWindow()
    showApp({ liveTabsOn: () => [], findTab: () => null, focused: () => focused.entry }, APP, undefined)
    expect(focused.createTab).toHaveBeenCalledWith(`${APP}/`, true, undefined, undefined)
    expect(() => { showApp({ liveTabsOn: () => [], findTab: () => null, focused: () => undefined }, APP, undefined) }).not.toThrow()
  })
})
