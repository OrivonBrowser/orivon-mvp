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

  it('passes on the routed session a page is held in, for its own tab and for what goes elsewhere', () => {
    const held = { origin: 'https://routed.example', partition: 'persist:app-1' }
    const count = vi.spyOn(TabManager.prototype, 'tabCount', 'get').mockReturnValue(0)
    const adopt = vi.spyOn(TabManager.prototype, 'adoptPopup').mockReturnValue(undefined)
    const other = { adoptPopup: vi.fn(), openBlobTab: vi.fn(() => 'tab-other') }
    const tabs = Object.create(PageWindowTabs.prototype) as PageWindowTabs
    tabs.elsewhere = () => other as unknown as TabManager
    const view = {} as never
    tabs.adoptPopup(view, held.partition, true, undefined, held)
    expect(adopt).toHaveBeenCalledWith(view, held.partition, true, undefined, held)
    count.mockReturnValue(1)
    tabs.adoptPopup(view, held.partition, true, undefined, held)
    expect(other.adoptPopup).toHaveBeenCalledWith(view, held.partition, true, undefined, held)
    tabs.openBlobTab('https://news.example/', held.partition, true, undefined, undefined, held)
    expect(other.openBlobTab).toHaveBeenCalledWith('https://news.example/', held.partition, true, undefined, undefined, held)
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
