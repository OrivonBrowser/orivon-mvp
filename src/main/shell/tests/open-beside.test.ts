import { describe, expect, it, vi } from 'vitest'
import type { ShellWindow } from '../window-registry.js'
import { openBeside } from '../open-beside.js'
import type { BesideWindows } from '../open-beside.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'

const URL_TO_OPEN = 'https://explore.orivonstack.eth/#/search?q=BTC_NET_0_1'
const shellWindow = (choiceOfTab: Readonly<Record<string, TabTunnelChoice>> = {}): { entry: ShellWindow, createTab: ReturnType<typeof vi.fn>, openInternal: ReturnType<typeof vi.fn> } => {
  const createTab = vi.fn()
  const openInternal = vi.fn()
  const record = (id: string): { tunnelChoice: TabTunnelChoice | undefined } => ({ tunnelChoice: choiceOfTab[id] })
  return { entry: { tabs: { createTab, openInternal, record } } as unknown as ShellWindow, createTab, openInternal }
}

describe('openBeside', () => {
  it('opens a tab in front in the window that holds the tab it is for', () => {
    const holder = shellWindow()
    const other = shellWindow()
    const from = {}
    const windows: BesideWindows = { findTab: (contents) => contents === (from as never) ? { window: holder.entry, tabId: 't1' } : null, focused: () => other.entry }
    openBeside(windows, URL_TO_OPEN, from)
    expect(holder.createTab).toHaveBeenCalledWith(URL_TO_OPEN, true, undefined, undefined)
    expect(other.createTab).not.toHaveBeenCalled()
  })

  it('gives the new tab the tunnel choice of the tab it is for, and none when that tab has none', () => {
    const holder = shellWindow({ t1: 'nym', t2: 'direct' })
    const windows = (tabId: string): BesideWindows => ({ findTab: () => ({ window: holder.entry, tabId }), focused: () => undefined })
    openBeside(windows('t1'), URL_TO_OPEN, {})
    openBeside(windows('t2'), URL_TO_OPEN, {})
    openBeside(windows('t3'), URL_TO_OPEN, {})
    expect(holder.createTab.mock.calls).toEqual([[URL_TO_OPEN, true, undefined, 'nym'], [URL_TO_OPEN, true, undefined, 'direct'], [URL_TO_OPEN, true, undefined, undefined]])
  })

  it('keeps the routed session that holds the tab it is for', () => {
    const route = { origin: 'https://routed.example', partition: 'persist:app-1' }
    const openBlobTab = vi.fn(() => 'new')
    const createTab = vi.fn()
    const entry = { tabs: { createTab, openBlobTab, liveWebContents: vi.fn(), record: () => ({ partition: route.partition, heldRoute: route }) } } as unknown as ShellWindow
    openBeside({ findTab: () => ({ window: entry, tabId: 't1' }), focused: () => undefined }, URL_TO_OPEN, {})
    expect(openBlobTab).toHaveBeenCalledWith(URL_TO_OPEN, route.partition, true, undefined, undefined, route)
    expect(createTab).not.toHaveBeenCalled()
  })

  it('falls back to the window in use when the tab is unknown or none is named', () => {
    const focused = shellWindow()
    const windows: BesideWindows = { findTab: () => null, focused: () => focused.entry }
    openBeside(windows, URL_TO_OPEN, {})
    openBeside(windows, URL_TO_OPEN, undefined)
    expect(focused.createTab).toHaveBeenCalledTimes(2)
  })

  it('opens an address of the shell\'s own pages (Integrations is a section of Settings) as that page, in the window of the tab it is for, and never as a web tab', () => {
    const holder = shellWindow({ t1: 'nym' })
    const windows: BesideWindows = { findTab: () => ({ window: holder.entry, tabId: 't1' }), focused: () => undefined }
    openBeside(windows, 'orivon://integrations', {})
    openBeside(windows, 'orivon://wallet/import', {})
    expect(holder.openInternal.mock.calls).toEqual([['settings', '/integrations'], ['wallet', '/import']])
    expect(holder.createTab).not.toHaveBeenCalled()
  })

  it('does nothing when no window is open', () => {
    expect(() => { openBeside({ findTab: () => null, focused: () => undefined }, URL_TO_OPEN, undefined) }).not.toThrow()
    expect(() => { openBeside({ findTab: () => null, focused: () => undefined }, 'orivon://wallet', undefined) }).not.toThrow()
  })
})
