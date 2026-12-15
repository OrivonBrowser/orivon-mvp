import { describe, expect, it, vi } from 'vitest'
import { BookmarkStore } from '../../../browsing/bookmarks.js'
import type { TabState } from '../../tab-types.js'
import type { WindowContext } from '../../window-context.js'
import { bookmarkableTab, bookmarkActivePage, openBookmarkAllTabs, starCommand } from '../open-edit.js'

const tab = (id: string, extra: Partial<TabState> = {}): TabState => ({ id, url: `https://${id}.example/`, title: `Title ${id}`, isNewTab: false, isInternal: false, ...extra }) as TabState

/** A window with `tabs` open and the one named `active` in front, over a real store. */
function setup (tabs: TabState[], active: string): { ctx: WindowContext, store: BookmarkStore, send: ReturnType<typeof vi.fn>, show: ReturnType<typeof vi.fn> } {
  let n = 0
  const store = new BookmarkStore('/nowhere/bookmarks.json', () => `id${String(n++)}`, () => 1)
  const send = vi.fn()
  const show = vi.fn()
  const window = {
    tabs: { getState: () => ({ tabs, activeTabId: active }), faviconFor: () => null },
    chrome: { webContents: { isDestroyed: () => false, send } },
    overlays: { show }
  }
  return { ctx: { window, services: { bookmarks: store } } as unknown as WindowContext, store, send, show }
}

// The tab whose bar names the address a typed search is loading: its title is the engine's host, and its url the page it still holds.
const pending = (): TabState => tab('held', { addressPending: true, title: 'engine.example.eth' })

describe('the tab that may be bookmarked', () => {
  it('is the tab in front when it shows a site', () => {
    const { ctx } = setup([tab('a')], 'a')
    expect(bookmarkableTab(ctx.window)?.id).toBe('a')
  })

  it('is none while the bar names an address still loading', () => {
    const { ctx } = setup([pending()], 'held')
    expect(bookmarkableTab(ctx.window)).toBeUndefined()
  })
})

describe('a bookmark made while the bar names an address still loading', () => {
  it('is saved by neither Mod+D nor the bubble, so the page the tab holds is never kept under the address\'s name', () => {
    const { ctx, store, send } = setup([pending()], 'held')
    expect(bookmarkActivePage(ctx)).toBeUndefined()
    starCommand(ctx)
    expect(send).not.toHaveBeenCalled()
    expect(store.has('https://held.example/')).toBe(false)
  })

  it('is saved once the page has committed', () => {
    const { ctx, store } = setup([tab('held')], 'held')
    expect(bookmarkActivePage(ctx)?.added).toBe(true)
    expect(store.has('https://held.example/')).toBe(true)
  })

  it('is no part of "Bookmark all tabs", which has nothing to offer when only such a tab is open', () => {
    const { ctx, show } = setup([pending()], 'held')
    openBookmarkAllTabs(ctx)
    expect(show).not.toHaveBeenCalled()
    const other = setup([pending(), tab('b')], 'b')
    openBookmarkAllTabs(other.ctx)
    expect(other.show).toHaveBeenCalledOnce()
  })
})
