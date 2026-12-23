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

  it('sends an integration\'s own page to an ordinary window', () => {
    vi.spyOn(TabManager.prototype, 'tabCount', 'get').mockReturnValue(1)
    const other = { openIntegrationPage: vi.fn(() => undefined) }
    const tabs = Object.create(PageWindowTabs.prototype) as PageWindowTabs
    tabs.elsewhere = () => other as unknown as TabManager
    const page = { origin: 'https://agent.example' } as never
    tabs.openIntegrationPage(page)
    expect(other.openIntegrationPage).toHaveBeenCalledExactlyOnceWith(page)
    vi.restoreAllMocks()
  })
})
