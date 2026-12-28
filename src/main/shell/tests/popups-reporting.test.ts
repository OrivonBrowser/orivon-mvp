import { describe, expect, it, vi } from 'vitest'
import { reportingOpens } from '../popup-reports.js'
import type { PopupHost } from '../popups.js'

vi.mock('electron', () => ({ WebContentsView: class {} }))

describe('reportingOpens', () => {
  it('tells of every tab and window made for the page, with its address, and of nothing not made', () => {
    const tab = { id: 1 }
    const view = { webContents: { id: 2 } }
    const opened = vi.fn()
    const host = reportingOpens({
      openTab: (url: string) => url === 'https://full.example/' ? undefined : tab,
      openBlobTab: () => tab,
      adoptPopup: vi.fn(),
      adoptWindow: vi.fn()
    } as unknown as PopupHost, opened)

    expect(host.openTab('https://a.example/', true)).toBe(tab)
    host.openTab('https://full.example/', true)
    host.openBlobTab('blob:https://a.example/x', undefined, true)
    host.adoptPopup(view as never, undefined, 'https://b.example/', true)
    host.adoptWindow?.(view as never, undefined, 'https://c.example/')

    expect(opened.mock.calls).toEqual([
      [tab, 'https://a.example/'], [tab, 'blob:https://a.example/x'],
      [view.webContents, 'https://b.example/'], [view.webContents, 'https://c.example/']
    ])
  })
})
