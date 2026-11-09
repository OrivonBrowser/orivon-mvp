import { describe, expect, it, vi } from 'vitest'
import type { WebContentsView } from 'electron'
import { guardInternalView } from '../internal-tab.js'

function guarded (page: 'history' | 'settings') {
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

  it('keeps another internal page out of the tab', () => {
    const tab = guarded('history')
    expect(tab.go('orivon://extensions/shortcuts')).toBe(true)
    expect(tab.loadURL).not.toHaveBeenCalled()
  })
})
