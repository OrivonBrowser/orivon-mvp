import { describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import type { Bookmark, BookmarkStore } from '../../browsing/bookmarks.js'
import type { BackgroundStore, PageBackground } from '../background-store.js'
import { FeaturedStore } from '../featured-store.js'
import type { NewTabSearch, NewTabSearchState } from '../newtab-search.js'
import type { NewTabUpdate, UpdatePill } from '../../self-update/update-pill.js'
import type { WindowRegistry } from '../../shell/window-registry.js'

// isFromDashboard's sender check, mirroring how ipc.ts's own isFromChrome is
// exercised (dispatch through the registered handler, not by exporting the
// check itself): every other sender check in this codebase also requires
// the sender frame to be the webContents' own top frame, not only that its
// URL matches -- this proves that requirement holds here too.
const handlers = new Map<string, (event: unknown, command: unknown) => unknown>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, command: unknown) => unknown) => { handlers.set(channel, fn) } }
}))

const { registerNewTabIpc } = await import('../newtab-ipc.js')
const { NEWTAB_COMMAND_CHANNEL } = await import('../../channels.js')

const DASHBOARD_URL = 'http://localhost:5999/newtab/'
const BOOKMARK: Bookmark = { url: 'https://a.example/', title: 'A', favicon: null }

const featured = new FeaturedStore(null)

let shown: PageBackground = { kind: 'orivon' }
const changeListeners = new Set<() => void>()
let brightness = 100
const brightnessListeners = new Set<() => void>()
const background = {
  current: () => shown,
  onChange: (listener: () => void) => { changeListeners.add(listener); return () => { changeListeners.delete(listener) } },
  brightness: () => brightness,
  onBrightnessChange: (listener: () => void) => { brightnessListeners.add(listener); return () => { brightnessListeners.delete(listener) } }
} as unknown as BackgroundStore

let offered: UpdatePill | null = null
const updateListeners = new Set<() => void>()
const asked = vi.fn()
const openInternal = vi.fn()
const update: NewTabUpdate = {
  shown: () => offered,
  onChange: (listener) => { updateListeners.add(listener); return () => { updateListeners.delete(listener) } },
  ask: asked
}

const searching: NewTabSearchState = { mode: 'web3', web3: { name: 'Orivon Search' }, web2: { name: 'DuckDuckGo' } }
const searchListeners = new Set<() => void>()
const toggled = vi.fn()
const search: NewTabSearch = {
  shown: () => searching,
  onChange: (listener) => { searchListeners.add(listener); return () => { searchListeners.delete(listener) } },
  toggle: toggled
}

function dispatch (frameUrl: string, isTopFrame: boolean, command: unknown = { type: 'getBookmarks' }, contents: Partial<WebContents> = {}): unknown {
  const handler = handlers.get(NEWTAB_COMMAND_CHANNEL)
  if (handler === undefined) throw new Error('registerNewTabIpc did not register a handler')
  const senderFrame = contents.mainFrame ?? { url: frameUrl }
  const sender = { mainFrame: isTopFrame ? senderFrame : {}, once: () => {}, send: () => {}, isDestroyed: () => false, ...contents } as unknown as WebContents
  const event = { senderFrame, sender } as unknown as IpcMainInvokeEvent
  return handler(event, command)
}

describe('registerNewTabIpc -- isFromDashboard', () => {
  const load = vi.fn(async () => {})
  const bookmarks = { getAll: vi.fn(() => [BOOKMARK]), load } as unknown as BookmarkStore
  const windows = { findOwner: () => ({ tabs: { openInternal } }) } as unknown as WindowRegistry
  registerNewTabIpc(DASHBOARD_URL, windows, bookmarks, featured, background, update, undefined, undefined, search)

  it('answers the dashboard\'s own top frame, once the bookmark file has been read', async () => {
    expect(await dispatch(DASHBOARD_URL, true)).toEqual([BOOKMARK])
    expect(load).toHaveBeenCalled()
  })

  it('leaves a bookmarked local file off the tiles, which can only navigate a web address', async () => {
    const file: Bookmark = { url: 'file:///home/a/x.html', title: 'X', favicon: null }
    bookmarks.getAll = vi.fn(() => [file, BOOKMARK])
    expect(await dispatch(DASHBOARD_URL, true)).toEqual([BOOKMARK])
  })

  it('refuses a subframe at the dashboard\'s own address', async () => {
    expect(await dispatch(DASHBOARD_URL, false)).toBeUndefined()
  })

  it('refuses the top frame once it has navigated away', async () => {
    expect(await dispatch('https://elsewhere.example/', true)).toBeUndefined()
  })
})

describe('registerNewTabIpc -- the Featured row\'s choices', () => {
  const hidden = { type: 'getFeatured' }

  it('answers the pin and the hidden tiles, and changes them only for the dashboard', async () => {
    featured.setNewcomerPin('asgardex')
    expect(await dispatch(DASHBOARD_URL, true, hidden)).toEqual({ newcomerPin: 'asgardex', newcomerName: null, unpinned: [], hidden: [] })
    expect(await dispatch(DASHBOARD_URL, true, { type: 'hideFeatured', id: 'explore' })).toMatchObject({ hidden: ['explore'] })
    expect(await dispatch('https://elsewhere.example/', true, { type: 'hideFeatured', id: 'thelounge' })).toBeUndefined()
    expect(await dispatch(DASHBOARD_URL, false, hidden)).toBeUndefined()
    expect(featured.get().hidden).toEqual(['explore'])
  })

  it('removes the pin for good when the person unpins it, and brings hidden tiles back', async () => {
    expect(await dispatch(DASHBOARD_URL, true, { type: 'unpinFeatured', id: 'asgardex' })).toMatchObject({ newcomerPin: null, unpinned: ['asgardex'] })
    expect(featured.setNewcomerPin('asgardex')).toBe(false)
    expect(await dispatch(DASHBOARD_URL, true, { type: 'showHiddenFeatured' })).toMatchObject({ hidden: [], newcomerPin: null })
  })

  it('ignores an id that is no string', async () => {
    expect(await dispatch(DASHBOARD_URL, true, { type: 'hideFeatured', id: 4 })).toMatchObject({ hidden: [] })
  })
})

describe('registerNewTabIpc -- the picture behind the page', () => {
  const ask = { type: 'getBackground' }

  it('answers what the background store says, to the dashboard alone', async () => {
    shown = { kind: 'custom', mime: 'image/png', bytes: Uint8Array.from([1, 2]) }
    expect(await dispatch(DASHBOARD_URL, true, ask)).toEqual(shown)
    expect(await dispatch('https://elsewhere.example/', true, ask)).toBeUndefined()
    expect(await dispatch(DASHBOARD_URL, false, ask)).toBeUndefined()
    shown = { kind: 'none' }
    expect(await dispatch(DASHBOARD_URL, true, ask)).toEqual({ kind: 'none' })
  })

  it('tells a dashboard that asked, and has not left, when the picture changes', async () => {
    const send = vi.fn()
    const stays = { send, isDestroyed: () => false, mainFrame: { url: DASHBOARD_URL } }
    const left = { send: vi.fn(), isDestroyed: () => false, mainFrame: { url: DASHBOARD_URL } }
    let closed = false
    const gone = { send: vi.fn(), isDestroyed: () => closed, mainFrame: { url: DASHBOARD_URL } }
    await dispatch(DASHBOARD_URL, true, ask, stays as unknown as Partial<WebContents>)
    await dispatch(DASHBOARD_URL, true, ask, left as unknown as Partial<WebContents>)
    await dispatch(DASHBOARD_URL, true, ask, gone as unknown as Partial<WebContents>)
    left.mainFrame.url = 'https://elsewhere.example/'
    closed = true
    for (const listener of changeListeners) listener()
    expect(send).toHaveBeenCalledWith('orivon-newtab:background-changed')
    expect(left.send).not.toHaveBeenCalled()
    expect(gone.send).not.toHaveBeenCalled()
  })
})

describe('registerNewTabIpc -- how bright the picture is drawn', () => {
  const ask = { type: 'getBrightness' }

  it('answers what the background store says, to the dashboard alone', async () => {
    brightness = 60
    expect(await dispatch(DASHBOARD_URL, true, ask)).toBe(60)
    expect(await dispatch('https://elsewhere.example/', true, ask)).toBeUndefined()
    expect(await dispatch(DASHBOARD_URL, false, ask)).toBeUndefined()
    brightness = 100
  })

  it('tells a dashboard that asked, and has not left, when it changes, on a channel of its own', async () => {
    const send = vi.fn()
    const stays = { send, isDestroyed: () => false, mainFrame: { url: DASHBOARD_URL } }
    const left = { send: vi.fn(), isDestroyed: () => false, mainFrame: { url: DASHBOARD_URL } }
    await dispatch(DASHBOARD_URL, true, ask, stays as unknown as Partial<WebContents>)
    await dispatch(DASHBOARD_URL, true, ask, left as unknown as Partial<WebContents>)
    left.mainFrame.url = 'https://elsewhere.example/'
    for (const listener of brightnessListeners) listener()
    expect(send).toHaveBeenCalledWith('orivon-newtab:brightness-changed')
    expect(send).not.toHaveBeenCalledWith('orivon-newtab:background-changed')
    expect(left.send).not.toHaveBeenCalled()
  })

  it('does not tell a dashboard to fetch its brightness when the picture changes', async () => {
    const send = vi.fn()
    const stays = { send, isDestroyed: () => false, mainFrame: { url: DASHBOARD_URL } }
    await dispatch(DASHBOARD_URL, true, ask, stays as unknown as Partial<WebContents>)
    for (const listener of changeListeners) listener()
    expect(send).toHaveBeenCalledWith('orivon-newtab:background-changed')
    expect(send).not.toHaveBeenCalledWith('orivon-newtab:brightness-changed')
  })
})

describe('registerNewTabIpc -- the update button', () => {
  it('answers the release on offer, or null for none, to the dashboard alone', async () => {
    offered = { latest: '0.0.12', current: '0.0.11' }
    expect(await dispatch(DASHBOARD_URL, true, { type: 'getUpdate' })).toEqual({ latest: '0.0.12', current: '0.0.11' })
    expect(await dispatch('https://elsewhere.example/', true, { type: 'getUpdate' })).toBeUndefined()
    expect(await dispatch(DASHBOARD_URL, false, { type: 'getUpdate' })).toBeUndefined()
    offered = null
    expect(await dispatch(DASHBOARD_URL, true, { type: 'getUpdate' })).toBeNull()
  })

  it('asks about the release again on a press from the dashboard, and from nothing else', async () => {
    asked.mockClear()
    expect(await dispatch(DASHBOARD_URL, true, { type: 'askUpdate' })).toBeUndefined()
    expect(asked).toHaveBeenCalledTimes(1)
    await dispatch('https://elsewhere.example/', true, { type: 'askUpdate' })
    await dispatch(DASHBOARD_URL, false, { type: 'askUpdate' })
    expect(asked).toHaveBeenCalledTimes(1)
    // What it is given opens Settings at About in the window of the pressing tab.
    ;(asked.mock.calls[0]?.[0] as () => void)()
    expect(openInternal).toHaveBeenCalledExactlyOnceWith('settings', '/about')
  })

  it('tells a dashboard that asked, and has not left, when the button changes', async () => {
    const send = vi.fn()
    const stays = { send, isDestroyed: () => false, mainFrame: { url: DASHBOARD_URL } }
    const left = { send: vi.fn(), isDestroyed: () => false, mainFrame: { url: DASHBOARD_URL } }
    await dispatch(DASHBOARD_URL, true, { type: 'getUpdate' }, stays as unknown as Partial<WebContents>)
    await dispatch(DASHBOARD_URL, true, { type: 'getUpdate' }, left as unknown as Partial<WebContents>)
    left.mainFrame.url = 'https://elsewhere.example/'
    for (const listener of updateListeners) listener()
    expect(send).toHaveBeenCalledWith('orivon-newtab:update-changed')
    expect(send).not.toHaveBeenCalledWith('orivon-newtab:background-changed')
    expect(left.send).not.toHaveBeenCalled()
  })
})

describe('registerNewTabIpc -- what the search box searches with', () => {
  it('answers the mode and the engines to the dashboard alone', async () => {
    expect(await dispatch(DASHBOARD_URL, true, { type: 'getSearch' })).toEqual(searching)
    expect(await dispatch('https://elsewhere.example/', true, { type: 'getSearch' })).toBeUndefined()
    expect(await dispatch(DASHBOARD_URL, false, { type: 'getSearch' })).toBeUndefined()
  })

  it('switches the mode on a press from the dashboard, and from nothing else', async () => {
    toggled.mockClear()
    await dispatch('https://elsewhere.example/', true, { type: 'toggleSearchMode' })
    await dispatch(DASHBOARD_URL, false, { type: 'toggleSearchMode' })
    expect(toggled).not.toHaveBeenCalled()
    expect(await dispatch(DASHBOARD_URL, true, { type: 'toggleSearchMode' })).toBeUndefined()
    expect(toggled).toHaveBeenCalledTimes(1)
  })

  it('tells every dashboard that asked, and has not left, when it changes', async () => {
    const page = () => ({ send: vi.fn(), isDestroyed: () => false, mainFrame: { url: DASHBOARD_URL } })
    const [one, two, left] = [page(), page(), page()]
    for (const contents of [one, two, left]) await dispatch(DASHBOARD_URL, true, { type: 'getSearch' }, contents as unknown as Partial<WebContents>)
    left.mainFrame.url = 'https://elsewhere.example/'
    for (const listener of searchListeners) listener()
    for (const contents of [one, two]) expect(contents.send).toHaveBeenCalledExactlyOnceWith('orivon-newtab:search-changed')
    expect(left.send).not.toHaveBeenCalled()
  })
})
