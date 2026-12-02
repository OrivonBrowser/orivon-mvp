import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { coverEndedTabs } from '../cover-ended-tabs.js'
import type { TabScreens } from '../tab-screens.js'

const page = (url: string, destroyed = false): WebContents => ({ getURL: () => url, isDestroyed: () => destroyed }) as unknown as WebContents
const screens = (): { cover: ReturnType<typeof vi.fn>, endWhenReady: ReturnType<typeof vi.fn> } => ({ cover: vi.fn(), endWhenReady: vi.fn() })

describe('coverEndedTabs', () => {
  it('covers each tab with the site opening, before anything is ended, and watches none for its end yet', () => {
    const tabs = new Map<WebContents, ReturnType<typeof screens>>()
    const first = page('https://a.ipfs.orivon/')
    const second = page('https://a.ipfs.orivon/other')
    for (const tab of [first, second]) tabs.set(tab, screens())
    const asked: string[] = []
    coverEndedTabs([first, second], (contents, address) => { asked.push(address); return tabs.get(contents) as unknown as TabScreens })
    expect(asked).toEqual(['https://a.ipfs.orivon/', 'https://a.ipfs.orivon/other'])
    for (const shown of tabs.values()) {
      expect(shown.cover).toHaveBeenCalledWith({ kind: 'opening', name: '' })
      expect(shown.endWhenReady).not.toHaveBeenCalled()
    }
  })

  it('has every covered tab end its cover when its next document is ready, once the returned call is made', () => {
    const one = screens()
    const other = screens()
    const pair = new Map([[page('https://a.ipfs.orivon/'), one], [page('https://a.ipfs.orivon/x'), other]])
    const armed = coverEndedTabs([...pair.keys()], (contents) => pair.get(contents) as unknown as TabScreens)
    armed()
    expect(one.endWhenReady).toHaveBeenCalledTimes(1)
    expect(other.endWhenReady).toHaveBeenCalledTimes(1)
  })

  it('leaves a page no window holds as a tab, and a page already destroyed, alone', () => {
    const held = screens()
    const heldPage = page('https://a.ipfs.orivon/')
    const hosted = page('https://a.ipfs.orivon/host')
    const destroyed = page('https://a.ipfs.orivon/old', true)
    const asked: WebContents[] = []
    const armed = coverEndedTabs([hosted, destroyed, heldPage], (contents) => { asked.push(contents); return contents === heldPage ? held as unknown as TabScreens : undefined })
    armed()
    expect(asked).toEqual([hosted, heldPage])
    expect(held.cover).toHaveBeenCalledTimes(1)
    expect(held.endWhenReady).toHaveBeenCalledTimes(1)
  })

  it('does nothing when there are no tabs', () => {
    expect(() => { coverEndedTabs([], () => { throw new Error('asked') })() }).not.toThrow()
  })
})
