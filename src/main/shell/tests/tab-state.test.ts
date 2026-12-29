import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { openWebContent } from '../../startup/web-ready.js'
import { GATEWAY_TABLE } from '../../name-gateways/gateway-table.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

// The gateways in force for this file: the two a name resolver of `.eth` lists.
GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }])

// Web pages may load: tab-open-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

// Pin, mute and the bulk closes, driven through a real TabManager over fake views: what matters is the strip's
// order, and which page each call reaches.
interface FakeContents extends EventEmitter {
  loadURL: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  reload: ReturnType<typeof vi.fn>
  isDestroyed: ReturnType<typeof vi.fn>
  isLoading: () => boolean
  getURL: () => string
  getTitle: () => string
  navigationHistory: { canGoBack: () => boolean, canGoForward: () => boolean, getAllEntries: () => Array<{ url: string, title: string, pageState?: string }>, getActiveIndex: () => number, restore: ReturnType<typeof vi.fn> }
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  ipc: { on: ReturnType<typeof vi.fn> }
  setAudioMuted: ReturnType<typeof vi.fn>
  isCurrentlyAudible: ReturnType<typeof vi.fn>
  focus: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
}
interface RecordedView { webContents: FakeContents, partition?: string, setBounds: ReturnType<typeof vi.fn>, setVisible: ReturnType<typeof vi.fn>, setBackgroundColor: ReturnType<typeof vi.fn> }
const createdViews: RecordedView[] = []

function makeFakeWebContents (): FakeContents {
  const emitter = new EventEmitter() as FakeContents
  let destroyed = false
  emitter.loadURL = vi.fn(async () => {})
  emitter.stop = vi.fn()
  emitter.reload = vi.fn()
  emitter.isDestroyed = vi.fn(() => destroyed)
  emitter.isLoading = () => false
  emitter.getURL = () => 'https://a.example/'
  emitter.getTitle = () => ''
  emitter.navigationHistory = { canGoBack: () => false, canGoForward: () => false, getAllEntries: () => [{ url: 'https://a.example/', title: '' }], getActiveIndex: () => 0, restore: vi.fn(async () => {}) }
  emitter.setWindowOpenHandler = vi.fn()
  emitter.ipc = { on: vi.fn() }
  emitter.setAudioMuted = vi.fn()
  emitter.isCurrentlyAudible = vi.fn(() => false)
  emitter.focus = vi.fn()
  emitter.close = vi.fn(() => { destroyed = true; emitter.emit('destroyed') })
  return emitter
}

vi.mock('../page-started-load.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../page-started-load.js')>(), loadForPage: () => {} }))
vi.mock('electron', () => ({
  nativeTheme: { shouldUseDarkColors: false },
  WebContentsView: vi.fn().mockImplementation(function (this: RecordedView, options?: { webPreferences?: { partition?: string } }) {
    this.webContents = makeFakeWebContents()
    if (options?.webPreferences?.partition !== undefined) this.partition = options.webPreferences.partition
    this.setBounds = vi.fn()
    this.setVisible = vi.fn()
    this.setBackgroundColor = vi.fn()
    createdViews.push(this)
  })
}))
vi.mock('../../../loader/electron/serve.js', () => ({ isOriginServedFromCacheSync: (origin: string) => origin === 'https://app.example' }))

const { TabManager } = await import('../tabs.js')
const { provideVerifierAccess } = await import('../../verifier/verifier-access.js')
const { setPinned } = await import('../tab-pin.js')
const { setSiteRoutes } = await import('../../route/site-routes.js')
const { buildTabState } = await import('../tab-state.js')
const { tabForTunnelPopover } = await import('../tunnel-popover-tab.js')
const { closeOthers, closeToRight, duplicateTab, newTabToRight, othersToClose, rightToClose, tabMenuFlags, toggleMute, togglePin } = await import('../tab-commands.js')

beforeEach(() => { createdViews.length = 0 })
afterEach(() => { provideVerifierAccess({ start: () => {}, ready: async () => {} }) })

const APP_CTX = { broker: { app: { isRegisteredSync: (origin: string) => origin === 'https://app.example' }, dropOrigin: async () => {}, endVisit: async () => {} } } as unknown as SubsystemContext

function newManager (ctx: SubsystemContext = {} as SubsystemContext): InstanceType<typeof TabManager> {
  return new TabManager({ children: [], addChildView: vi.fn(), removeChildView: vi.fn() } as never, () => ({ x: 0, y: 0, width: 800, height: 600 }), vi.fn(), 'http://localhost:5999/newtab/', ctx)
}

/** A strip of `n` tabs, ids in strip order. */
function strip (manager: InstanceType<typeof TabManager>, n: number): string[] {
  return Array.from({ length: n }, (_, at) => manager.createTab(`https://site${String(at)}.example/`))
}

const order = (manager: InstanceType<typeof TabManager>): readonly string[] => manager.ids()

describe('pinning', () => {
  it('moves a tab to the end of the pinned run, and back to the start of the rest when unpinned', () => {
    const manager = newManager()
    const [a, b, c, d] = strip(manager, 4) as [string, string, string, string]

    expect(setPinned(manager, c, true)).toBe(true)
    expect(order(manager)).toEqual([c, a, b, d])
    expect(setPinned(manager, d, true)).toBe(true)
    expect(order(manager)).toEqual([c, d, a, b])
    expect(setPinned(manager, c, false)).toBe(true)
    expect(order(manager)).toEqual([d, c, a, b])
    expect(manager.record(c)?.pinned).toBe(false)
  })

  it('keeps the tab in front in front, and reports the change', () => {
    const manager = newManager()
    const [, , c] = strip(manager, 3) as [string, string, string]
    const seen = vi.fn()
    manager.onStateChange(seen)

    setPinned(manager, c, true)

    expect(manager.getState().activeTabId).toBe(c)
    expect(manager.getState().tabs.map((tab) => tab.pinned)).toEqual([true, false, false])
    expect(seen).toHaveBeenCalled()
  })

  it('does nothing for a tab that is already so, or that is gone', () => {
    const manager = newManager()
    const [a] = strip(manager, 2) as [string, string]
    expect(setPinned(manager, a, false)).toBe(false)
    expect(setPinned(manager, 'nope', true)).toBe(false)
  })

  it('refuses a tab that is in a split, and keeps a pinned tab out of one', () => {
    const manager = newManager()
    const [a, b, c] = strip(manager, 3) as [string, string, string]
    manager.splits.split(a, b, 'right')

    expect(setPinned(manager, a, true)).toBe(false)
    expect(manager.record(a)?.pinned).toBe(false)

    setPinned(manager, c, true)
    expect(manager.splits.split(c, a, 'right')).toBe(false)
    expect(manager.splits.groups.partnerOf(c)).toBeNull()
  })

  it('does not choose a pinned tab as the partner of a split toggle', () => {
    const manager = newManager()
    const [a, b, c] = strip(manager, 3) as [string, string, string]
    setPinned(manager, a, true)
    manager.activateTab(b)

    manager.splits.toggle(b)

    expect(manager.splits.groups.partnerOf(b)).toBe(c)
    expect(manager.splits.groups.partnerOf(a)).toBeNull()
  })
})

describe('the strip with pinned tabs in it', () => {
  it('holds a tab moved by a command to its own run', () => {
    const manager = newManager()
    const [a, b, c, d] = strip(manager, 4) as [string, string, string, string]
    setPinned(manager, a, true)
    setPinned(manager, b, true)

    manager.moveTab(d, 0)
    expect(order(manager)).toEqual([a, b, d, c])
    manager.moveTab(a, 3)
    expect(order(manager)).toEqual([b, a, d, c])
  })

  it('moves a joined pair as one, never into the pinned run', () => {
    const manager = newManager()
    const [a, b, c, d] = strip(manager, 4) as [string, string, string, string]
    setPinned(manager, a, true)
    manager.splits.split(c, d, 'right')

    manager.moveTab(c, 0)

    expect(order(manager)).toEqual([a, c, d, b])
  })

  it('puts a pinned tab that arrives from another window among the pinned tabs, and the others after them', () => {
    const from = newManager()
    const to = newManager()
    const [x, y] = strip(from, 2) as [string, string]
    const [p, q, r] = strip(to, 3) as [string, string, string]
    setPinned(to, p, true)
    setPinned(from, x, true)

    const pinnedRecord = from.takeTab(x)
    to.giveTab(x, pinnedRecord as never, 3)
    expect(order(to)).toEqual([p, x, q, r])

    const plain = from.takeTab(y)
    to.giveTab(y, plain as never, 0)
    expect(order(to)).toEqual([p, x, y, q, r])
  })

  it('leaves a tab handed over behind the one in front when told not to show it', () => {
    const from = newManager()
    const to = newManager()
    const [x] = strip(from, 2) as [string, string]
    const [p] = strip(to, 1) as [string]
    to.giveTab(x, from.takeTab(x) as never, undefined, false)
    expect(order(to)).toEqual([p, x])
    expect(to.getState().activeTabId).toBe(p)
  })
})

describe('closing tabs in bulk', () => {
  const state = (specs: Array<[id: string, pinned: boolean, splitWith?: string]>): { tabs: Array<{ id: string, pinned: boolean, splitWith: string | null }> } => ({ tabs: specs.map(([id, isPinned, splitWith]) => ({ id, pinned: isPinned, splitWith: splitWith ?? null })) })

  it('leaves the pinned tabs alone, and the tab itself', () => {
    const tabs = state([['a', true], ['b', false], ['c', false], ['d', true], ['e', false]])
    expect(othersToClose(tabs, 'c')).toEqual(['b', 'e'])
    expect(rightToClose(tabs, 'b')).toEqual(['c', 'e'])
    expect(rightToClose(tabs, 'e')).toEqual([])
    expect(rightToClose(tabs, 'gone')).toEqual([])
  })

  it('counts the right of a joined pair from the far side of the pair', () => {
    const tabs = state([['a', false], ['b', false, 'c'], ['c', false, 'b'], ['d', false]])
    expect(rightToClose(tabs, 'b')).toEqual(['d'])
    expect(rightToClose(tabs, 'c')).toEqual(['d'])
  })

  it('closes them in a real strip and lands on the tab it was asked about', () => {
    const manager = newManager()
    const [a, b, c, d] = strip(manager, 4) as [string, string, string, string]
    setPinned(manager, a, true)
    manager.activateTab(d)

    closeOthers(manager, b)

    expect(order(manager)).toEqual([a, b])
    expect(manager.getState().activeTabId).toBe(b)
    expect(manager.record(c)).toBeUndefined()
  })

  it('closes what is right of a tab, and nothing when nothing is', () => {
    const manager = newManager()
    const [a, b, c, d] = strip(manager, 4) as [string, string, string, string]
    manager.activateTab(a)

    closeToRight(manager, b)
    expect(order(manager)).toEqual([a, b])
    expect(manager.getState().activeTabId).toBe(a)
    closeToRight(manager, b)
    expect(order(manager)).toEqual([a, b])
    expect([c, d].every((id) => manager.record(id) === undefined)).toBe(true)
  })
})

describe('the tab put in front when the one in front closes', () => {
  it('is the left neighbour, or the nearest one a feature does not hide, left first', () => {
    const manager = newManager()
    const [a, x, y, c] = strip(manager, 4) as [string, string, string, string]
    manager.activateTab(c)
    manager.closeTab(c)
    expect(manager.getState().activeTabId).toBe(y)

    const [d] = strip(manager, 1) as [string]
    manager.hidden = (id) => id === x || id === y
    manager.activateTab(d)
    manager.closeTab(d)
    expect(manager.getState().activeTabId).toBe(a)

    const [e] = strip(manager, 1) as [string]
    manager.moveTab(e, 0)
    manager.activateTab(e)
    manager.hidden = (id) => id === a
    manager.closeTab(e)
    expect(manager.getState().activeTabId).toBe(x)
  })
})

describe('opening a tab beside another', () => {
  it('duplicates the address into a foreground tab directly to the right of its source', () => {
    const manager = newManager()
    const [a, b, c] = strip(manager, 3) as [string, string, string]

    duplicateTab(manager, a)

    const [, copy] = order(manager) as [string, string]
    expect(order(manager)).toEqual([a, copy, b, c])
    expect(manager.getState().activeTabId).toBe(copy)
    expect(manager.record(copy)?.pinned).toBe(false)
    expect(createdViews.at(-1)?.webContents.loadURL).toHaveBeenCalledWith('https://a.example/', undefined)
  })

  it('gives the copy the pages behind the original, leaving out what a page saved of its form', () => {
    const manager = newManager()
    const [a] = strip(manager, 1) as [string]
    const original = createdViews.at(-1)?.webContents as FakeContents
    original.navigationHistory.getAllEntries = () => [{ url: 'https://a.example/1', title: 'One', pageState: 'secret' }, { url: 'https://a.example/2', title: 'Two', pageState: 'more' }]
    original.navigationHistory.getActiveIndex = () => 1

    duplicateTab(manager, a)

    const copy = createdViews.at(-1)?.webContents as FakeContents
    expect(copy.navigationHistory.restore).toHaveBeenCalledWith({ entries: [{ url: 'https://a.example/1', title: 'One' }, { url: 'https://a.example/2', title: 'Two' }], index: 1 })
    // The load the copy was created with is stopped first, and the restored page loaded once after: left to run, it
    // adds a third, duplicate entry.
    expect(copy.stop.mock.invocationCallOrder[0]).toBeLessThan(copy.navigationHistory.restore.mock.invocationCallOrder[0] ?? 0)
    expect(copy.reload).toHaveBeenCalledTimes(1)
  })

  it('gives the copy of a sleeping tab the pages it kept, its own view having none', () => {
    const manager = newManager()
    const [a] = strip(manager, 1) as [string]
    const record = manager.record(a)
    if (record !== undefined) record.sleeping = { url: 'https://a.example/2', title: 'Two', favicon: null, entries: [{ url: 'https://a.example/1', title: 'One', pageState: 'secret' }, { url: 'https://a.example/2', title: 'Two', pageState: 'more' }] as never, index: 1, at: 0 }

    duplicateTab(manager, a)

    const copy = createdViews.at(-1)?.webContents as FakeContents
    expect(copy.navigationHistory.restore).toHaveBeenCalledWith({ entries: [{ url: 'https://a.example/1', title: 'One' }, { url: 'https://a.example/2', title: 'Two' }], index: 1 })
  })

  it('gives the copy of a sleeping tab the .eth name for a gateway page it kept, while the gateway redirect is on', () => {
    provideVerifierAccess({ start: () => {}, ready: async () => {}, servesName: () => true })
    const manager = new TabManager({ children: [], addChildView: vi.fn(), removeChildView: vi.fn() } as never, () => ({ x: 0, y: 0, width: 800, height: 600 }), vi.fn(), 'http://localhost:5999/newtab/', {} as SubsystemContext, { services: { settings: { get: () => true } } } as never)
    const [a] = strip(manager, 1) as [string]
    const record = manager.record(a)
    if (record !== undefined) record.sleeping = { url: 'https://s.eth.limo/2', title: 'Two', favicon: null, entries: [{ url: 'https://s.eth.limo/1', title: 'One' }, { url: 'https://s.eth.limo/2', title: 'Two' }] as never, index: 1, at: 0 }

    duplicateTab(manager, a)

    const copy = createdViews.at(-1)?.webContents as FakeContents
    expect(copy.navigationHistory.restore).toHaveBeenCalledWith({ entries: [{ url: 'https://s.eth/1', title: 'One' }, { url: 'https://s.eth/2', title: 'Two' }], index: 1 })
  })

  it('has no history to give a copy of a tab that has only its one page', () => {
    const manager = newManager()
    const [a] = strip(manager, 1) as [string]
    duplicateTab(manager, a)
    expect((createdViews.at(-1)?.webContents as FakeContents).navigationHistory.restore).not.toHaveBeenCalled()
  })

  it('opens beside the far edge of a joined pair', () => {
    const manager = newManager()
    const [a, b, c] = strip(manager, 3) as [string, string, string]
    manager.splits.split(a, b, 'right')

    newTabToRight(manager, a)

    const ids = order(manager)
    expect(ids.slice(0, 2)).toEqual([a, b])
    expect(ids.indexOf(c)).toBe(3)
  })

  it('opens in the group of the tab it opens beside', () => {
    const manager = newManager()
    const [a, b] = strip(manager, 2) as [string, string]
    const record = manager.record(a)
    if (record !== undefined) record.groupId = 'g-1'

    newTabToRight(manager, a)

    const copy = order(manager)[1] ?? ''
    expect(manager.record(copy)?.groupId).toBe('g-1')
    expect(manager.record(b)?.groupId ?? null).toBeNull()
  })

  it('leaves its group when it is pinned', () => {
    const manager = newManager()
    const [a] = strip(manager, 2) as [string, string]
    const record = manager.record(a)
    if (record !== undefined) record.groupId = 'g-1'

    setPinned(manager, a, true)

    expect(manager.record(a)?.groupId).toBeNull()
  })

  it('tells the move hook after a tab moves, and not when nothing moved', () => {
    const manager = newManager()
    const [a, b] = strip(manager, 2) as [string, string]
    const moved: string[] = []
    manager.afterMove = (id) => { moved.push(id) }

    manager.moveTab(b, 0)
    manager.moveTab(b, 0)

    expect(moved).toEqual([b])
    expect(order(manager)).toEqual([b, a])
  })

  it('opens beside a pinned tab at the start of the tabs that are not', () => {
    const manager = newManager()
    const [a, b, c] = strip(manager, 3) as [string, string, string]
    setPinned(manager, a, true)
    setPinned(manager, b, true)

    duplicateTab(manager, a)

    const [, , copy] = order(manager) as [string, string, string]
    expect(order(manager)).toEqual([a, b, copy, c])
    expect(manager.record(copy)?.pinned).toBe(false)
  })

  it('makes no tab at all when the window is full', () => {
    const manager = newManager()
    const ids = strip(manager, 1)
    vi.spyOn(manager, 'hasRoom').mockReturnValue(false)
    newTabToRight(manager, ids[0] ?? '')
    expect(order(manager)).toEqual(ids)
  })
})

describe('the tab menu\'s reading of the strip', () => {
  const tab = (over: Record<string, unknown> = {}) => ({ id: 'a', pinned: false, muted: false, splitWith: null, isNewTab: false, isInternal: false, ...over })

  it('offers a copy only of a page with an address of its own', () => {
    expect(tabMenuFlags({ tabs: [tab()] } as never, 'a')?.canDuplicate).toBe(true)
    expect(tabMenuFlags({ tabs: [tab({ isNewTab: true })] } as never, 'a')?.canDuplicate).toBe(false)
    expect(tabMenuFlags({ tabs: [tab({ isInternal: true })] } as never, 'a')?.canDuplicate).toBe(false)
  })

  it('does not pin a tab in a split, and closes nothing beside a lone or all-pinned strip', () => {
    const flags = tabMenuFlags({ tabs: [tab({ splitWith: 'b' }), tab({ id: 'b', splitWith: 'a' })] } as never, 'a')
    expect(flags).toMatchObject({ canPin: false, othersClosable: true, rightClosable: false })
    expect(tabMenuFlags({ tabs: [tab(), tab({ id: 'b', pinned: true })] } as never, 'a')).toMatchObject({ othersClosable: false, rightClosable: false })
    expect(tabMenuFlags({ tabs: [] }, 'a')).toBeUndefined()
  })
})

describe('muting', () => {
  it('switches the page off and back on, and says so in the tab\'s state', () => {
    const manager = newManager()
    const [a] = strip(manager, 1) as [string]
    const page = createdViews.at(-1)?.webContents

    toggleMute(manager, a)
    expect(page?.setAudioMuted).toHaveBeenLastCalledWith(true)
    expect(manager.getState().tabs[0]?.muted).toBe(true)
    toggleMute(manager, a)
    expect(page?.setAudioMuted).toHaveBeenLastCalledWith(false)
    expect(manager.getState().tabs[0]?.muted).toBe(false)
  })

  it('carries the mute to the view a cross-origin navigation puts in the tab\'s place', () => {
    const manager = newManager(APP_CTX)
    const id = manager.createTab('https://app.example/')
    toggleMute(manager, id)
    const views = createdViews.length

    manager.navigate(id, 'https://news.example/')

    expect(createdViews.length).toBe(views + 1)
    expect(createdViews.at(-1)?.webContents.setAudioMuted).toHaveBeenLastCalledWith(true)
    expect(manager.getState().tabs[0]?.muted).toBe(true)
  })

  it('reports a page that starts or stops making sound, only while its view is the tab\'s', () => {
    const manager = newManager(APP_CTX)
    const id = manager.createTab('https://app.example/')
    const first = createdViews.at(-1)?.webContents as FakeContents
    const seen = vi.fn()
    manager.onStateChange(seen)

    vi.useFakeTimers()
    try {
      first.isCurrentlyAudible.mockReturnValue(true)
      first.emit('audio-state-changed', { audible: true })
      vi.advanceTimersByTime(100)
      expect(seen).toHaveBeenCalledTimes(1)
      expect(manager.getState().tabs[0]?.audible).toBe(true)

      manager.navigate(id, 'https://news.example/')
      seen.mockClear()
      first.emit('audio-state-changed', { audible: false })
      vi.advanceTimersByTime(100)
      expect(seen).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('pins and unpins through the command\'s own toggle', () => {
    const manager = newManager()
    const [a] = strip(manager, 1) as [string]
    togglePin(manager, a)
    expect(manager.record(a)?.pinned).toBe(true)
    togglePin(manager, a)
    expect(manager.record(a)?.pinned).toBe(false)
  })
})

describe('a gateway address reaching a tab', () => {
  const gatewayManager = (): InstanceType<typeof TabManager> => {
    provideVerifierAccess({ start: () => {}, ready: async () => {}, servesName: () => true })
    return new TabManager({ children: [], addChildView: vi.fn(), removeChildView: vi.fn() } as never, () => ({ x: 0, y: 0, width: 800, height: 600 }), vi.fn(), 'http://localhost:5999/newtab/', APP_CTX, { services: { settings: { get: () => true } } } as never)
  }
  const follow = (wc: FakeContents, url: string): boolean => {
    const event = { url, defaultPrevented: false, preventDefault () { this.defaultPrevented = true } }
    wc.emit('will-navigate', event)
    return event.defaultPrevented
  }

  it('typed into the bar loads as the .eth address, fragment kept', () => {
    const manager = gatewayManager()
    const id = manager.createTab('https://news.example/')
    const wc = createdViews.at(-1)?.webContents as FakeContents
    manager.navigate(id, 'site.eth.limo/page.html?q=1#f')
    expect(wc.loadURL).toHaveBeenLastCalledWith('https://site.eth/page.html?q=1#f')
  })

  it('followed as a link in an ordinary tab is left to the web-request redirect, which keeps a replace, a POST and the referrer', () => {
    const manager = gatewayManager()
    manager.createTab('https://news.example/')
    const views = createdViews.length
    const wc = createdViews.at(-1)?.webContents as FakeContents
    wc.loadURL.mockClear()
    expect(follow(wc, 'https://site.eth.limo/page.html#k')).toBe(false)
    expect(wc.loadURL).not.toHaveBeenCalled()
    expect(createdViews.length).toBe(views)
  })

  it('followed as a link in a cache-served app\'s tab moves the tab to a view of the .eth address\'s session', () => {
    const manager = gatewayManager()
    manager.createTab('https://app.example/')
    const views = createdViews.length
    const wc = createdViews.at(-1)?.webContents as FakeContents
    expect(follow(wc, 'https://site.eth.limo/page.html#k')).toBe(true)
    expect(createdViews.length).toBe(views + 1)
    expect(createdViews.at(-1)?.webContents.loadURL).toHaveBeenCalledWith('https://site.eth/page.html#k')
  })
})

describe('a tab with a tunnel choice', () => {
  beforeEach(() => { setSiteRoutes({ profileFor: () => undefined }) })
  afterEach(() => { setSiteRoutes(undefined) })

  it('opens at its first address in the profile of its choice, and says so in its state', () => {
    const manager = newManager()
    const id = manager.createTab('https://news.example/', true, undefined, 'socks5')
    expect(createdViews.at(-1)?.partition).toBe('persist:proxy-profile')
    expect(manager.record(id)?.partition).toBe('persist:proxy-profile')
    expect(manager.getState().tabs.find((tab) => tab.id === id)?.tunnelChoice).toBe('socks5')
  })

  it('opens a tab with no choice in the shared session, and reports no choice', () => {
    const manager = newManager()
    const id = manager.createTab('https://news.example/')
    expect(createdViews.at(-1)?.partition).toBeUndefined()
    expect(manager.getState().tabs.find((tab) => tab.id === id)).not.toHaveProperty('tunnelChoice')
  })

  it('takes a choice on the new-tab page, and keeps it for the first address typed there', () => {
    const manager = newManager()
    const id = manager.createTab()
    manager.setTunnelChoice(id, 'nym')
    expect(manager.record(id)?.tunnelChoice).toBe('nym')
    expect(manager.activeTunnelChoice()).toBe('nym')
    expect(manager.getState().tabs.find((tab) => tab.id === id)?.tunnelChoice).toBe('nym')
    manager.navigate(id, 'https://news.example/')
    expect(createdViews.at(-1)?.partition).toBe('persist:tunnel-profile')
    expect(manager.record(id)?.tunnelChoice).toBe('nym')
  })

  it('gives a copy of the tab its choice, and a new tab beside it none', () => {
    const manager = newManager()
    const [a] = strip(manager, 1) as [string]
    manager.setTunnelChoice(a, 'socks5')
    duplicateTab(manager, a)
    const [, copy] = order(manager) as [string, string]
    expect(manager.record(copy)?.tunnelChoice).toBe('socks5')
    expect(createdViews.at(-1)?.partition).toBe('persist:proxy-profile')
    newTabToRight(manager, a)
    const [, fresh] = order(manager) as [string, string]
    expect(manager.record(fresh)).not.toHaveProperty('tunnelChoice')
    expect(manager.record(fresh)?.isDashboardTab, 'and it is the new-tab page').toBe(true)
  })

  it('starts a new tab opened from a tab on any tunnel with no choice, so the first address typed there opens in the shared session', () => {
    for (const choice of ['nym', 'socks5', 'direct'] as const) {
      const manager = newManager()
      const [a] = strip(manager, 1) as [string]
      manager.setTunnelChoice(a, choice)
      newTabToRight(manager, a)
      const beside = order(manager)[1] ?? ''
      expect(manager.record(beside), `beside a ${choice} tab`).not.toHaveProperty('tunnelChoice')
      manager.navigate(beside, 'https://news.example/')
      expect(createdViews.at(-1)?.partition, `the first address typed beside a ${choice} tab`).toBeUndefined()

      manager.activateTab(a)
      const plus = manager.createTab()
      expect(manager.record(plus), `the plus button and the new-tab key in front of a ${choice} tab`).not.toHaveProperty('tunnelChoice')
      manager.navigate(plus, 'https://news.example/')
      expect(createdViews.at(-1)?.partition, `the first address typed after the plus button on a ${choice} tab`).toBeUndefined()
    }
  })

  it('opens the empty pane of a split with no choice, whatever the tab it is split from carries', () => {
    const manager = newManager()
    const [a] = strip(manager, 1) as [string]
    manager.setTunnelChoice(a, 'nym')
    manager.splits.toggle(a)
    const pane = manager.splits.groups.partnerOf(a)
    expect(pane, 'a pane opened beside the tab').not.toBeNull()
    expect(manager.record(pane ?? '')).not.toHaveProperty('tunnelChoice')
  })

  it('starts a new tab opened from a tab on a website whose own entry is a tunnel with no choice', () => {
    const entries: Record<string, string> = { 'https://site0.example': 'socks5' }
    const routes = { hub: { unreadable: () => false }, store: { stateOf: (origin: string) => entries[origin] } }
    const manager = newManager({ routes } as unknown as SubsystemContext)
    const [a] = strip(manager, 1) as [string]
    newTabToRight(manager, a)
    const beside = order(manager)[1] ?? ''
    expect(manager.record(beside)).not.toHaveProperty('tunnelChoice')
    manager.navigate(beside, 'https://news.example/')
    expect(createdViews.at(-1)?.partition, 'the first address typed there opens in the shared session').toBeUndefined()
    manager.activateTab(a)
    expect(manager.record(manager.createTab())).not.toHaveProperty('tunnelChoice')
  })

  it('takes the choice away again, and a tab that is gone takes none', () => {
    const manager = newManager()
    const [a] = strip(manager, 1) as [string]
    manager.setTunnelChoice(a, 'direct')
    expect(manager.record(a)?.tunnelChoice).toBe('direct')
    manager.setTunnelChoice(a, null)
    expect(manager.record(a)).not.toHaveProperty('tunnelChoice')
    expect(() => { manager.setTunnelChoice('missing', 'nym') }).not.toThrow()
    expect(manager.activeTunnelChoice()).toBeUndefined()
  })
})

describe('a blank page that is no new tab', () => {
  const env = { dashboardUrl: 'http://localhost:5999/newtab/', partnerOf: () => null }
  const stateOf = (url: string, record: Record<string, unknown>) => {
    const wc = { ...makeFakeWebContents(), getURL: () => url }
    return buildTabState('t1', { isDashboardTab: false, ...record } as never, wc as never, env)
  }

  it('is flagged on a blank page that is not the dashboard, in whatever session: a popup a page opened with no address, or a tab whose address was refused', () => {
    for (const partition of [undefined, 'persist:tunnel-profile', 'persist:app-3f9c', 'orivon-route-tab-1']) {
      expect(stateOf('about:blank', { partition }), String(partition)).toMatchObject({ isNewTab: true, blankPage: true })
    }
  })

  it('is flagged on a blank popup in the shared session, where a page writes into it as freely as into its own', () => {
    expect(stateOf('about:blank', { partition: undefined, tunnelChoice: 'direct' })).toMatchObject({ isNewTab: true, blankPage: true, tunnelChoice: 'direct' })
  })

  it('is flagged on a tab whose typed address was refused, which keeps its tunnel choice: the dashboard\'s tab has left the dashboard for a plain blank page', () => {
    expect(stateOf('about:blank', { isDashboardTab: false, tunnelChoice: 'nym' })).toMatchObject({ isNewTab: true, blankPage: true, tunnelChoice: 'nym' })
  })

  it('is flagged on a popup a page opened that has committed nothing yet, which shows the empty document its opener writes into though it is no new tab', () => {
    const view = {}
    for (const partition of [undefined, 'persist:tunnel-profile']) {
      const state = stateOf('', { partition, view, popupWithOpener: view, tunnelChoice: 'nym' })
      expect(state, String(partition)).toMatchObject({ isNewTab: false, blankPage: true, tunnelChoice: 'nym' })
    }
  })

  it('is flagged on a popup that holds its opener before the record has it, and not on a tab opened by a link with a target, which has none', () => {
    const withOpener = { ...makeFakeWebContents(), getURL: () => '', opener: { url: 'https://opener.example/' } }
    expect(buildTabState('t1', { isDashboardTab: false } as never, withOpener as never, env)).toMatchObject({ blankPage: true })
    const withoutOpener = { ...makeFakeWebContents(), getURL: () => '', opener: null }
    expect(buildTabState('t1', { isDashboardTab: false } as never, withoutOpener as never, env)).not.toHaveProperty('blankPage')
  })

  it('is not flagged on a popup once it shows a page, nor on a tab that began as one and now shows another view, nor on a tab the browser opened', () => {
    const view = {}
    expect(stateOf('https://news.example/', { view, popupWithOpener: view })).not.toHaveProperty('blankPage')
    expect(stateOf('', { view: {}, popupWithOpener: view })).not.toHaveProperty('blankPage')
    expect(stateOf('', { view })).not.toHaveProperty('blankPage')
  })

  it('does not dress a blank page a page opened and can write into as the new tab', () => {
    const view = {}
    for (const wc of [{ opener: {} }, {}]) {
      const record = { isDashboardTab: false, view, ...('opener' in wc ? {} : { popupWithOpener: view }) }
      const state = buildTabState('t1', record as never, { getURL: () => 'about:blank', getTitle: () => '', isLoading: () => false, navigationHistory: { canGoBack: () => false, canGoForward: () => false }, ...wc } as never, env)
      expect(state).toMatchObject({ isNewTab: false, blankPage: true, displayUrl: 'about:blank' })
    }
  })

  it('is not flagged on the dashboard tab while it shows the dashboard', () => {
    expect(stateOf(env.dashboardUrl, { isDashboardTab: true })).toMatchObject({ isNewTab: true })
    expect(stateOf(env.dashboardUrl, { isDashboardTab: true })).not.toHaveProperty('blankPage')
  })

  it('is not flagged on a page that shows something', () => {
    expect(stateOf('https://news.example/', { partition: 'persist:tunnel-profile' })).not.toHaveProperty('blankPage')
    expect(stateOf('https://news.example/', {})).not.toHaveProperty('blankPage')
  })
})

describe('a new tab before its page has loaded', () => {
  const env = { dashboardUrl: 'http://localhost:5999/newtab/', partnerOf: () => null }
  const loading = (record: Record<string, unknown>, url = '') => {
    const wc = { ...makeFakeWebContents(), getURL: () => url, isLoading: () => true }
    return buildTabState('t1', record as never, wc as never, env)
  }

  it('is the new tab from the first state that shows it: the page has no address until the dashboard commits, and the record already says it is the dashboard\'s', () => {
    const state = loading({ isDashboardTab: true })
    expect(state).toMatchObject({ url: '', isNewTab: true })
    expect(state).not.toHaveProperty('blankPage')
  })

  it('is the new tab on a manager\'s fresh tab at the moment it is created, before loadURL has committed anything', () => {
    const manager = newManager()
    const id = manager.createTab()
    ;(createdViews.at(-1) as RecordedView).webContents.getURL = () => ''
    expect(manager.getState().tabs.find((tab) => tab.id === id)).toMatchObject({ url: '', isNewTab: true })
  })

  it('is no new tab once the tab has left the dashboard, though a refused or pending page has no address yet', () => {
    expect(loading({ isDashboardTab: false })).toMatchObject({ url: '', isNewTab: false })
    expect(loading({ isDashboardTab: false, tunnelChoice: 'nym' })).toMatchObject({ isNewTab: false })
  })

  it('is a tab the tunnel button\'s popover is about, for the button is shown from that state on and a press must open something', () => {
    const popoverTab = (record: Record<string, unknown>, url = ''): string | undefined => tabForTunnelPopover({ tabs: [loading(record, url)], activeTabId: 't1' }, () => undefined, () => false, () => undefined)
    expect(popoverTab({ isDashboardTab: true })).toBe('t1')
    expect(popoverTab({ isDashboardTab: true, tunnelChoice: 'nym' })).toBe('t1')
    expect(popoverTab({ isDashboardTab: true }, env.dashboardUrl)).toBe('t1')
  })

  it('is no tab for the popover when it is a blank page that is no dashboard, with no address yet or about:blank', () => {
    const popoverTab = (url: string): string | undefined => tabForTunnelPopover({ tabs: [loading({ isDashboardTab: false }, url)], activeTabId: 't1' }, () => undefined, () => false, () => undefined)
    expect(popoverTab('about:blank')).toBeUndefined()
    expect(popoverTab('')).toBeUndefined()
  })

  it('keeps the dashboard\'s address for the new tab and a page that only looks like it for a page', () => {
    expect(loading({ isDashboardTab: true }, env.dashboardUrl)).toMatchObject({ isNewTab: true })
    expect(loading({ isDashboardTab: false }, env.dashboardUrl)).toMatchObject({ isNewTab: false })
  })
})

describe('waiting for a new tab\'s keyboard', () => {
  const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve) })
  function shellManager (): InstanceType<typeof TabManager> {
    const shell = { window: { isDestroyed: () => false, isFocused: () => true }, htmlFullscreenChanged: vi.fn(), runCommand: vi.fn(), focusChrome: vi.fn() }
    return new TabManager({ children: [], addChildView: vi.fn(), removeChildView: vi.fn() } as never, () => ({ x: 0, y: 0, width: 800, height: 600 }), vi.fn(), 'http://localhost:5999/newtab/', {} as SubsystemContext, shell as never)
  }

  it('runs at once for a tab that is not on the start page, and says there is nothing to cancel', () => {
    const manager = shellManager()
    const id = manager.createTab('https://site.example/')
    const run = vi.fn()
    expect(manager.keyboard.whenPlaced(id, run)).toBeUndefined()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('waits for a tab on the start page until its page has taken the keyboard and it has gone back, then runs once', async () => {
    const manager = shellManager()
    const id = manager.createTab()
    const run = vi.fn()
    expect(manager.keyboard.whenPlaced(id, run)).toBeTypeOf('function')
    await turn()
    expect(run).not.toHaveBeenCalled()
    ;(createdViews.at(-1) as RecordedView).webContents.emit('focus')
    expect(run).not.toHaveBeenCalled()
    await turn()
    expect(run).toHaveBeenCalledTimes(1)
    const later = vi.fn()
    expect(manager.keyboard.whenPlaced(id, later)).toBeUndefined()
    expect(later).toHaveBeenCalledTimes(1)
  })

  it('does not run what was cancelled', async () => {
    const manager = shellManager()
    const id = manager.createTab()
    const run = vi.fn()
    const kept = vi.fn()
    const cancel = manager.keyboard.whenPlaced(id, run) as () => void
    manager.keyboard.whenPlaced(id, kept)
    cancel()
    ;(createdViews.at(-1) as RecordedView).webContents.emit('did-finish-load')
    await turn()
    expect(run).not.toHaveBeenCalled()
    expect(kept).toHaveBeenCalledTimes(1)
  })

  it('runs what waits when the tab closes first, for a caller that then finds no tab', () => {
    const manager = shellManager()
    const other = manager.createTab('https://site.example/')
    const id = manager.createTab()
    const run = vi.fn(() => { expect(manager.getState().tabs.some((tab) => tab.id === id)).toBe(false) })
    manager.keyboard.whenPlaced(id, run)
    manager.closeTab(id)
    expect(run).toHaveBeenCalledTimes(1)
    expect(manager.getState().tabs.map((tab) => tab.id)).toEqual([other])
  })
})
