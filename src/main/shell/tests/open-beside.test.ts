import { describe, expect, it, vi } from 'vitest'
import type { ShellWindow } from '../window-registry.js'
import { openBeside } from '../open-beside.js'
import type { BesideWindows } from '../open-beside.js'

const URL_TO_OPEN = 'https://explore.orivonstack.eth/#/search?q=BTC_NET_0_1'
const shellWindow = (): { entry: ShellWindow, createTab: ReturnType<typeof vi.fn> } => {
  const createTab = vi.fn()
  return { entry: { tabs: { createTab } } as unknown as ShellWindow, createTab }
}

describe('openBeside', () => {
  it('opens a tab in front in the window that holds the tab it is for', () => {
    const holder = shellWindow()
    const other = shellWindow()
    const from = {}
    const windows: BesideWindows = { findTab: (contents) => contents === (from as never) ? { window: holder.entry } : null, focused: () => other.entry }
    openBeside(windows, URL_TO_OPEN, from)
    expect(holder.createTab).toHaveBeenCalledWith(URL_TO_OPEN, true)
    expect(other.createTab).not.toHaveBeenCalled()
  })

  it('falls back to the window in use when the tab is unknown or none is named', () => {
    const focused = shellWindow()
    const windows: BesideWindows = { findTab: () => null, focused: () => focused.entry }
    openBeside(windows, URL_TO_OPEN, {})
    openBeside(windows, URL_TO_OPEN, undefined)
    expect(focused.createTab).toHaveBeenCalledTimes(2)
  })

  it('does nothing when no window is open', () => {
    expect(() => { openBeside({ findTab: () => null, focused: () => undefined }, URL_TO_OPEN, undefined) }).not.toThrow()
  })
})
