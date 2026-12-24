import { describe, expect, it, vi } from 'vitest'
import { requestSlot } from '../../../overlays/tab-slots.js'
import type { ShellWindow } from '../../window-registry.js'

vi.mock('electron', () => ({ screen: { getDisplayMatching: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }) } }))

const { setUpPageWindow } = await import('../setup-page-window.js')

function pageWindow () {
  let popup = false
  let move: ((event: { preventDefault: () => void }, wanted: object) => void) | undefined
  const setBounds = vi.fn()
  const contents = {
    isDestroyed: () => false, getURL: () => 'https://app.example/', getTitle: () => 'App',
    on: (_name: string, listener: NonNullable<typeof move>) => { move = listener }
  }
  const entry = {
    window: {
      isDestroyed: () => false, isFullScreen: () => false, isMaximized: () => false, setTitle: () => {}, setMinimumSize: () => {},
      getBounds: () => ({ x: 0, y: 0, width: 900, height: 600 }), setBounds
    },
    tabs: { activeWebContents: () => contents, getState: () => ({ activeTabId: 't', tabs: [] }), onStateChange: () => {} },
    overlays: { popupOpen: () => popup, show: () => {}, close: () => {} }
  } as unknown as ShellWindow
  setUpPageWindow(entry)
  setBounds.mockClear()
  const ask = (): ReturnType<typeof vi.fn> => {
    const preventDefault = vi.fn()
    move?.({ preventDefault }, { x: 10, y: 10, width: 900, height: 500 })
    return preventDefault
  }
  return { entry, setBounds, ask, openPopup: (open: boolean) => { popup = open } }
}

describe('a page window asked by its page to move', () => {
  it('moves when nothing of the browser is open', () => {
    const { ask, setBounds } = pageWindow()
    expect(ask()).toHaveBeenCalled()
    expect(setBounds).toHaveBeenCalledTimes(1)
  })

  it('keeps still while a popup is open', () => {
    const { ask, setBounds, openPopup } = pageWindow()
    openPopup(true)
    expect(ask()).toHaveBeenCalled()
    expect(setBounds).not.toHaveBeenCalled()
  })

  it('keeps still while its tab has a question or a sheet, and moves once it is answered', () => {
    const { entry, ask, setBounds } = pageWindow()
    const asked = requestSlot({ window: entry, tabId: 't', slot: 'address', overlay: 'question', payload: {}, closed: () => {} })
    expect(ask()).toHaveBeenCalled()
    expect(setBounds).not.toHaveBeenCalled()
    asked.cancel()
    ask()
    expect(setBounds).toHaveBeenCalledTimes(1)
  })
})
