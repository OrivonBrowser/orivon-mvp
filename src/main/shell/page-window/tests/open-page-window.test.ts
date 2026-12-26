// A page's second window goes by the way of the tab that opened it: the page Chromium made for it stays in that tab's session, and an address loaded afresh opens under that tab's tunnel choice.
import { describe, expect, it, vi } from 'vitest'
import type { ShellServices } from '../../shell-services.js'
import type { ShellWindowOptions } from '../../window-options.js'
import type { TabManager } from '../../tabs.js'

const area = { x: 0, y: 0, width: 1280, height: 1024 }
vi.mock('electron', () => ({ screen: { getPrimaryDisplay: () => ({ bounds: area, workArea: area }) } }))
const { bindPageWindows, openPageWindow } = await import('../open-page-window.js')

function opened (): { services: ShellServices, tabs: { createTab: ReturnType<typeof vi.fn>, adoptPopup: ReturnType<typeof vi.fn>, liveWebContents: ReturnType<typeof vi.fn> } } {
  const services = {} as ShellServices
  const tabs = { createTab: vi.fn(), adoptPopup: vi.fn(), liveWebContents: vi.fn() }
  bindPageWindows(services, (options: ShellWindowOptions) => { options.first?.(tabs as unknown as TabManager); return {} as never })
  return { services, tabs }
}

describe('the page of a second window', () => {
  it('stays in the session of the tab that opened it, under the tunnel that tab was given', () => {
    const { services, tabs } = opened()
    const view = {} as never
    const held = { origin: 'https://app.example', partition: 'persist:tunnel-profile' }
    openPageWindow(services, undefined, { view, partition: 'persist:tunnel-profile', url: 'https://app.example/two' }, 'width=400,height=300', 'socks5', held)
    expect(tabs.adoptPopup).toHaveBeenCalledExactlyOnceWith(view, 'persist:tunnel-profile', true, 'socks5', held)
  })

  it('opens an address loaded afresh under the tunnel of the tab that asked for it', () => {
    const { services, tabs } = opened()
    openPageWindow(services, undefined, { url: 'https://elsewhere.example/', loadOptions: undefined }, 'width=400,height=300', 't-0123456789abcdef')
    expect(tabs.createTab).toHaveBeenCalledExactlyOnceWith('https://elsewhere.example/', true, undefined, 't-0123456789abcdef')
  })
})
