import { describe, expect, it, vi } from 'vitest'
import type { WebContentsView } from 'electron'
import { guardInternalView } from '../internal-tab.js'

function guarded (page: 'history' | 'settings' | 'package-gui') {
  let navigate: (event: { url: string, preventDefault: () => void }) => void = () => {}
  const loadURL = vi.fn(async () => {})
  const openTab = vi.fn()
  const webContents = {
    setWindowOpenHandler: vi.fn(),
    on: (name: string, handler: typeof navigate) => { if (name === 'will-navigate') navigate = handler },
    loadURL
  }
  guardInternalView({ webContents } as unknown as WebContentsView, page, openTab)
  const go = (url: string): boolean => {
    const event = { url, preventDefault: vi.fn() }
    navigate(event)
    return event.preventDefault.mock.calls.length > 0
  }
  return { go, loadURL, openTab }
}

describe('guardInternalView', () => {
  it('lets a page address of its own through', () => {
    const tab = guarded('settings')
    expect(tab.go('orivon://settings/integrations/type/extension')).toBe(false)
    expect(tab.loadURL).not.toHaveBeenCalled()
  })

  it('loads the place a moved name stands for, and does not let the moved name itself load', () => {
    const tab = guarded('settings')
    expect(tab.go('orivon://extensions/details?id=abc')).toBe(true)
    expect(tab.loadURL).toHaveBeenCalledWith('orivon://settings/integrations/type/extension/details?id=abc')
    expect(tab.go('orivon://integrations/health')).toBe(true)
    expect(tab.loadURL).toHaveBeenLastCalledWith('orivon://settings/integrations/health')
  })

  it('lets a package page go to another package\'s place, and no other integrations address', () => {
    const tab = guarded('package-gui')
    expect(tab.go('orivon://integrations/GUI/com.example.app')).toBe(false)
    expect(tab.go('orivon://integrations/GUI/com.example.other')).toBe(false)
    expect(tab.loadURL).not.toHaveBeenCalled()
    expect(tab.go('orivon://integrations/health')).toBe(true)
    expect(tab.loadURL).not.toHaveBeenCalled()
    expect(tab.openTab).not.toHaveBeenCalled()
  })

  it('does not let a Settings tab show a package page, or a package page show a built-in package\'s own page', () => {
    const settings = guarded('settings')
    expect(settings.go('orivon://integrations/GUI/com.example.app')).toBe(true)
    expect(settings.loadURL).not.toHaveBeenCalled()
    const gui = guarded('package-gui')
    expect(gui.go('orivon://integrations/GUI/orivon.wallet')).toBe(true)
    expect(gui.loadURL).not.toHaveBeenCalled()
  })

  it('keeps another internal page out of the tab', () => {
    const tab = guarded('history')
    expect(tab.go('orivon://extensions/shortcuts')).toBe(true)
    expect(tab.loadURL).not.toHaveBeenCalled()
  })
})
