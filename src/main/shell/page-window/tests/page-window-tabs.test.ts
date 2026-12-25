import { describe, expect, it, vi } from 'vitest'
import { PageWindowTabs } from '../page-window-tabs.js'
import { TabManager } from '../../tabs.js'

vi.mock('electron', () => ({ WebContentsView: class {}, app: {}, shell: {}, session: {}, webContents: {} }))

describe('PageWindowTabs', () => {
  it('sends every open after its one tab to an ordinary window, and takes no tab from another', () => {
    const own = vi.spyOn(TabManager.prototype, 'createTab').mockReturnValue('tab-own')
    const count = vi.spyOn(TabManager.prototype, 'tabCount', 'get').mockReturnValue(1)
    const other = { createTab: vi.fn(() => 'tab-other') }
    const tabs = Object.create(PageWindowTabs.prototype) as PageWindowTabs
    tabs.elsewhere = () => other as unknown as TabManager
    expect(tabs.createTab('https://a.example/')).toBe('tab-other')
    expect(own).not.toHaveBeenCalled()
    expect(tabs.hasRoom()).toBe(false)
    count.mockReturnValue(0)
    expect(tabs.createTab('https://a.example/')).toBe('tab-own')
    vi.restoreAllMocks()
  })

  it('finds the page of a tab it opened in the other window, so the limit on a page\'s tabs counts it', () => {
    vi.spyOn(TabManager.prototype, 'tabCount', 'get').mockReturnValue(1)
    vi.spyOn(TabManager.prototype, 'liveWebContents').mockReturnValue(undefined)
    const contents = {}
    const other = { createTab: () => 'tab-other', liveWebContents: (id: string) => id === 'tab-other' ? contents : undefined }
    const tabs = Object.create(PageWindowTabs.prototype) as PageWindowTabs
    tabs.elsewhere = () => other as unknown as TabManager
    expect(tabs.liveWebContents(tabs.createTab('https://a.example/'))).toBe(contents)
    vi.restoreAllMocks()
  })
})
