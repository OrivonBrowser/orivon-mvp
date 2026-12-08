import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { originFromUrl } from '../../../broker/policy/origin.js'
import { partitionFor } from '../../../broker/grants/origin-hash.js'
import type { SubsystemContext } from '../../registry.js'
import {
  additionalArgumentsOf, ctxWithRegisteredOrigins, createdViews, DASHBOARD_URL, electronMock, fakeBounds, fakeContentView, fakeCtx,
  makeFakeWebContents, makeNewManager, partitionOf, resetFakes, served, serveMock, withStubbedFaviconFetch
} from './tabs.test-helpers.js'
import type { RecordedView } from './tabs.test-helpers.js'
import { openWebContent } from '../../startup/web-ready.js'

// Web pages may load: tab-open-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

// The fakes, the mocks and the helpers these tests build on are in tabs.test-helpers.ts. The fake webContents is a
// real EventEmitter, so the swap-on-navigate behaviour below is observed through the events it emits.
vi.mock('electron', () => electronMock())
vi.mock('../../browsing/favicon-fetch.js', async (importOriginal) => withStubbedFaviconFetch(await importOriginal<typeof import('../../browsing/favicon-fetch.js')>()))
vi.mock('../../../loader/electron/serve.js', () => serveMock())

const { TabManager } = await import('../tabs.js')
const { fetchFaviconDataUrlCached } = await import('../../browsing/favicon-fetch.js')
const newManager = makeNewManager(TabManager)

beforeEach(resetFakes)

// Only an INSTALLED APP is isolated -- owner, 2026-09-15, resolving A109.
// Every test that wants a partition therefore has to say which origins are
// registered; a manager built on the bare fakeCtx has no broker at all, which
// reads as "nothing is installed" and is the ordinary-browsing case.
describe('TabManager -- an installed app gets its own session at creation (ADR-0003, ADR-0007)', () => {
  it('assigns a real app tab the exact partition partitionFor(originFromUrl(url)) computes', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example'))
    manager.createTab('https://app.example/page')

    const expected = partitionFor(originFromUrl('https://app.example/page') as string)
    expect(createdViews).toHaveLength(1)
    expect(partitionOf(createdViews[0] as RecordedView)).toBe(expected)
  })

  it('gives two different apps two different partitions', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://a.example', 'https://b.example'))
    manager.createTab('https://a.example/')
    manager.createTab('https://b.example/')

    const partitionA = partitionOf(createdViews[0] as RecordedView)
    const partitionB = partitionOf(createdViews[1] as RecordedView)
    expect(partitionA).not.toBe(partitionB)
    expect(partitionA).not.toBeUndefined()
    expect(partitionB).not.toBeUndefined()
  })

  it('gives two different paths on the SAME origin the SAME partition -- origin is the isolation key, not the full URL', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example'))
    manager.createTab('https://app.example/one')
    manager.createTab('https://app.example/two')

    expect(partitionOf(createdViews[0] as RecordedView)).toBe(partitionOf(createdViews[1] as RecordedView))
  })

  it('every real app partition is persist:-prefixed -- ADR-0003 requires storage to survive a restart', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example'))
    manager.createTab('https://app.example/')
    expect(partitionOf(createdViews[0] as RecordedView)).toMatch(/^persist:app-[0-9a-f]{32}$/)
  })

  it('the fresh-tab dashboard gets NO partition, even though its own dev-mode URL is a real http(s) address', () => {
    const manager = newManager()
    manager.createTab() // no url -- createTab()'s own dashboard branch
    expect(partitionOf(createdViews[0] as RecordedView)).toBeUndefined()
  })

  it('a rejected direct URL (dangerous scheme) falls back to about:blank with NO partition', () => {
    const manager = newManager()
    manager.createTab('javascript:alert(1)')
    expect(partitionOf(createdViews[0] as RecordedView)).toBeUndefined()
  })

  it('an invalid direct URL falls back to about:blank with NO partition', () => {
    const manager = newManager()
    manager.createTab('not a url at all')
    expect(partitionOf(createdViews[0] as RecordedView)).toBeUndefined()
  })
})

describe('TabManager -- navigate() swaps a view only when entering or leaving an installed app', () => {
  // THE REGRESSION TEST FOR A109. Before 2026-09-15 this swapped the view,
  // and a swapped-in view starts with empty navigationHistory -- so one
  // ordinary click or redirect to another site killed the back button.
  // Reusing the view is what keeps the history alive; nothing else in this
  // file would catch a return to the old rule.
  it('does NOT swap between two ordinary websites -- the view, and its history, survive', () => {
    const manager = newManager()
    const id = manager.createTab('https://news.example/')
    manager.navigate(id, 'https://search.example/')

    expect(createdViews).toHaveLength(1)
    const view = createdViews[0] as RecordedView
    expect(view.webContents.loadURL).toHaveBeenLastCalledWith('https://search.example/')
    expect(view.webContents.close).not.toHaveBeenCalled()
  })

  it('swaps an ordinary tab OUT of the default session when it reaches an installed app', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example'))
    const id = manager.createTab('https://news.example/')
    manager.navigate(id, 'https://app.example/page')

    expect(createdViews).toHaveLength(2)
    expect(partitionOf(createdViews[0] as RecordedView)).toBeUndefined()
    const expected = partitionFor(originFromUrl('https://app.example/page') as string)
    expect(partitionOf(createdViews[1] as RecordedView)).toBe(expected)
  })

  // The other half of that swap, and the reason partitionChanged returns
  // { to: undefined } rather than plain undefined: an app tab leaving for an
  // ordinary website must NOT keep running it inside the app's own session.
  it('swaps an app tab back onto the shared default session when it leaves for an ordinary website', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example'))
    const id = manager.createTab('https://app.example/page')
    manager.navigate(id, 'https://news.example/')

    expect(createdViews).toHaveLength(2)
    expect(partitionOf(createdViews[1] as RecordedView)).toBeUndefined()
  })

  it('navigating a fresh dashboard tab to an app origin swaps in a view with that origin\'s partition', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example'))
    const id = manager.createTab() // dashboard, no partition
    manager.navigate(id, 'https://app.example/page')

    expect(createdViews).toHaveLength(2)
    const expected = partitionFor(originFromUrl('https://app.example/page') as string)
    expect(partitionOf(createdViews[1] as RecordedView)).toBe(expected)
  })

  it('navigating an existing app tab to a DIFFERENT app swaps to a new view with the new partition', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://a.example', 'https://b.example'))
    const id = manager.createTab('https://a.example/')
    manager.navigate(id, 'https://b.example/')

    expect(createdViews).toHaveLength(2)
    const expected = partitionFor(originFromUrl('https://b.example/') as string)
    expect(partitionOf(createdViews[1] as RecordedView)).toBe(expected)
  })

  it('keeps the OLD view when a swap leaves the default session, and closes it with the tab -- no leaked WebContentsView per navigation', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://b.example'))
    const id = manager.createTab('https://a.example/')
    manager.navigate(id, 'https://b.example/')
    const old = createdViews[0] as RecordedView
    expect(old.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
    manager.closeTab(id)
    expect(old.webContents.close).toHaveBeenCalledTimes(1)
  })

  it('does NOT forget the tab when the OLD (swapped-out) view is destroyed -- the tab is not closing', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://b.example'))
    const id = manager.createTab('https://a.example/')
    manager.navigate(id, 'https://b.example/')

    // close() above already emitted 'destroyed' once (see makeFakeWebContents);
    // had the old view's handler still acted for the tab, forgetTab() already
    // ran by this point and the tab would already be gone.
    const state = manager.getState()
    expect(state.tabs.map((t) => t.id)).toContain(id)
    expect(state.tabs).toHaveLength(1)
  })

  it('navigating within the SAME origin reuses the existing view -- no swap', () => {
    const manager = newManager()
    const id = manager.createTab('https://a.example/one')
    manager.navigate(id, 'https://a.example/two')

    expect(createdViews).toHaveLength(1)
    const view = createdViews[0] as RecordedView
    expect(view.webContents.loadURL).toHaveBeenLastCalledWith('https://a.example/two')
    expect(view.webContents.close).not.toHaveBeenCalled()
  })

  it('a rejected navigation on a real app tab does NOT swap -- stays in its own partition, loads about:blank on the SAME view', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://a.example'))
    const id = manager.createTab('https://a.example/')
    const before = partitionOf(createdViews[0] as RecordedView)
    manager.navigate(id, 'javascript:alert(1)')

    expect(createdViews).toHaveLength(1)
    expect(partitionOf(createdViews[0] as RecordedView)).toBe(before)
    expect((createdViews[0] as RecordedView).webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
  })

  it('a rejected navigation on the dashboard tab does NOT swap', () => {
    const manager = newManager()
    const id = manager.createTab()
    // A genuinely REJECTED omnibox input (parseOmniboxInput's own dangerous-
    // scheme list), not merely non-URL-shaped text -- plain text like "not a
    // url" is a legitimate DuckDuckGo SEARCH (a real https:// destination,
    // correctly not a member of this test), only a dangerous scheme or empty
    // input is a `reject`.
    manager.navigate(id, 'javascript:alert(1)')

    expect(createdViews).toHaveLength(1)
    expect(partitionOf(createdViews[0] as RecordedView)).toBeUndefined()
  })

  it('the swapped-in view\'s own popup handler (T18) still opens a link into another app as a new tab', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example', 'https://popup.example'))
    const id = manager.createTab() // dashboard
    manager.navigate(id, 'https://app.example/')

    const swappedIn = createdViews[1] as RecordedView
    const handler = swappedIn.webContents.setWindowOpenHandler.mock.calls[0]?.[0] as
      ((details: { url: string, features: string, disposition: string }) => { action: string }) | undefined
    expect(handler).toBeTypeOf('function')
    handler?.({ url: 'https://popup.example/', features: '', disposition: 'foreground-tab' })

    expect(createdViews).toHaveLength(3)
    const expected = partitionFor(originFromUrl('https://popup.example/') as string)
    expect(partitionOf(createdViews[2] as RecordedView)).toBe(expected)
  })

  it('adopts a same-session popup as a new active tab, without loading anything itself', () => {
    const manager = newManager()
    const openerId = manager.createTab('https://site.example/')
    const opener = createdViews[0] as RecordedView
    const handler = opener.webContents.setWindowOpenHandler.mock.calls[0]?.[0] as
      (details: { url: string, features: string, disposition: string }) => { action: string, createWindow?: (options: object) => unknown }

    const response = handler({ url: 'https://other.example/', features: '', disposition: 'foreground-tab' })
    const guest = makeFakeWebContents()
    const returned = response.createWindow?.({ webContents: guest, webPreferences: {} })

    expect(returned).toBe(guest)
    const state = manager.getState()
    expect(state.tabs).toHaveLength(2)
    expect(state.activeTabId).not.toBe(openerId)
    expect(fakeContentView.addChildView).toHaveBeenLastCalledWith(createdViews[1])
    expect(guest.loadURL).not.toHaveBeenCalled()
  })

  it('reattaches the swapped view to the window only when the tab being navigated is the ACTIVE one', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://popup.example'))
    // Each createTab() call activates itself (TabManager.activateTab), so
    // after both calls `backgroundTabId` is in the BACKGROUND and
    // `activeTabId` is the one currently shown.
    const backgroundTabId = manager.createTab('https://a.example/')
    const activeTabId = manager.createTab('https://c.example/')
    fakeContentView.addChildView.mockClear()
    fakeContentView.removeChildView.mockClear()

    // A background tab's swap must not touch the window's own child views
    // at all -- it is not currently attached to `contentView`.
    manager.navigate(backgroundTabId, 'https://b.example/')
    expect(fakeContentView.addChildView).not.toHaveBeenCalled()
    expect(fakeContentView.removeChildView).not.toHaveBeenCalled()

    // The ACTIVE tab's swap must remove the old view and attach the new one.
    manager.navigate(activeTabId, 'https://d.example/')
    expect(fakeContentView.removeChildView).toHaveBeenCalledTimes(1)
    expect(fakeContentView.addChildView).toHaveBeenCalledTimes(1)
  })
})

// A108/A109: navigate() is only reached via the omnibox or the dashboard's
// own navigate command -- a same-view HTTP redirect, a clicked link, a form
// submission or a script setting location.href all reach a new origin
// WITHOUT ever calling navigate(), and Chromium's did-navigate event is the
// one thing they all fire in common (electron/web-contents.md's own
// Navigation Events list). The fake webContents' 'did-navigate' is emitted
// directly here for exactly the reason the file header above states: this
// is only observable by actually emitting the event, not by calling a
// TabManager method.
describe('TabManager -- did-navigate repartitions a tab for a redirect, link, form submission or script navigation (A108/A109)', () => {
  // THE REGRESSION TEST FOR A109 on the redirect path. A redirect between
  // two ordinary websites is now an ordinary navigation inside one view --
  // it was the most common way a real browse lost its back button.
  it('a same-view redirect between two ordinary websites does not swap, so the back button survives it', () => {
    const manager = newManager()
    manager.createTab('https://news.example/')
    const ordinary = createdViews[0] as RecordedView

    ordinary.webContents.emit('did-navigate', {}, 'https://elsewhere.example/')

    expect(createdViews).toHaveLength(1)
    expect(ordinary.webContents.close).not.toHaveBeenCalled()
  })

  it('a same-view redirect INTO an installed app still ends in that app\'s partition', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://b.example'))
    manager.createTab('https://a.example/')
    const view = createdViews[0] as RecordedView

    // Chromium follows the redirect inside the SAME WebContentsView --
    // did-navigate fires with the FINAL url, never navigate().
    view.webContents.emit('did-navigate', {}, 'https://b.example/')

    expect(createdViews).toHaveLength(2)
    const expected = partitionFor(originFromUrl('https://b.example/') as string)
    expect(partitionOf(createdViews[1] as RecordedView)).toBe(expected)
  })

  it('a same-origin redirect does not swap', () => {
    const manager = newManager()
    manager.createTab('https://a.example/one')
    const view = createdViews[0] as RecordedView

    view.webContents.emit('did-navigate', {}, 'https://a.example/two')

    expect(createdViews).toHaveLength(1)
  })

  it('a clicked link or script-driven navigation INTO an app swaps exactly like a redirect -- TabManager cannot tell them apart, and must not need to', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example'))
    manager.createTab('https://a.example/')
    const view = createdViews[0] as RecordedView

    view.webContents.emit('did-navigate', {}, 'https://app.example/')

    expect(createdViews).toHaveLength(2)
    const expected = partitionFor(originFromUrl('https://app.example/') as string)
    expect(partitionOf(createdViews[1] as RecordedView)).toBe(expected)
  })

  // The escape route that matters for isolation: a script inside an app
  // sending its own tab to an unrelated site must not leave that site
  // sitting in the app's session.
  it('a script inside an app navigating the tab to an ordinary website swaps it back off the app partition', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://app.example'))
    manager.createTab('https://app.example/')
    const view = createdViews[0] as RecordedView

    view.webContents.emit('did-navigate', {}, 'https://attacker.example/')

    expect(createdViews).toHaveLength(2)
    expect(partitionOf(createdViews[1] as RecordedView)).toBeUndefined()
  })

  it('a same-origin navigation (a link to another path on the same origin) does not swap', () => {
    const manager = newManager()
    manager.createTab('https://a.example/one')
    const view = createdViews[0] as RecordedView

    view.webContents.emit('did-navigate', {}, 'https://a.example/two/three')

    expect(createdViews).toHaveLength(1)
  })

  it('a dashboard tab never repartitions on its own did-navigate, even though its dev-mode URL is a real http(s) address', () => {
    const manager = newManager()
    manager.createTab() // dashboard -- no partition
    const view = createdViews[0] as RecordedView

    // The dashboard's own createTab() already loads DASHBOARD_URL, which
    // has a real, derivable origin -- without the isDashboardTab guard this
    // would look exactly like an "origin change" from undefined.
    view.webContents.emit('did-navigate', {}, DASHBOARD_URL)

    expect(createdViews).toHaveLength(1)
    expect(partitionOf(createdViews[0] as RecordedView)).toBeUndefined()
  })

  it('a dashboard tab does not repartition even if its own page navigates itself to a real, different origin outside navigate()', () => {
    const manager = newManager()
    manager.createTab() // dashboard
    const view = createdViews[0] as RecordedView

    view.webContents.emit('did-navigate', {}, 'https://app.example/')

    expect(createdViews).toHaveLength(1)
  })

  it('resets the SAME view\'s background once it stops being the dashboard, so a site with no CSS background of its own does not render on the dashboard\'s backing colour', () => {
    const manager = newManager()
    manager.createTab() // dashboard -- makeTabView sets its own pre-paint background
    const view = createdViews[0] as RecordedView
    view.setBackgroundColor.mockClear()

    view.webContents.emit('did-navigate', {}, 'https://app.example/')

    // No repartition (asserted above): the dashboard's own view
    // is the one still showing this site, so its colour must have been put
    // back to Electron's own default, not left however makeTabView set it.
    expect(createdViews).toHaveLength(1)
    expect(view.setBackgroundColor).toHaveBeenCalledWith('#FFFFFF')
  })

  it('a did-navigate landing on about:blank never swaps -- partitionForTarget(BLANK_URL) is always undefined', () => {
    const manager = newManager()
    manager.createTab('https://a.example/')
    const view = createdViews[0] as RecordedView

    view.webContents.emit('did-navigate', {}, 'about:blank')

    expect(createdViews).toHaveLength(1)
  })

  it('keeps the OLD view on a did-navigate-triggered swap, and closes it with the tab -- no leaked WebContentsView', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://b.example'))
    const id = manager.createTab('https://a.example/')
    const view = createdViews[0] as RecordedView

    view.webContents.emit('did-navigate', {}, 'https://b.example/')
    expect(view.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
    manager.closeTab(id)
    expect(view.webContents.close).toHaveBeenCalledTimes(1)
  })

  it('does not forget the tab when a did-navigate-triggered swap closes the OLD view', () => {
    const manager = newManager()
    const id = manager.createTab('https://a.example/')
    const view = createdViews[0] as RecordedView

    view.webContents.emit('did-navigate', {}, 'https://b.example/')

    const state = manager.getState()
    expect(state.tabs.map((t) => t.id)).toContain(id)
    expect(state.tabs).toHaveLength(1)
  })
})

// DevToolsService tracks every WebContents it opened tools on until closeFor()
// runs; takeTab() already calls it -- these prove the paths that did not.
describe('TabManager -- DevTools do not outlive the tab they were opened on', () => {
  function managerWithDevtools (): { manager: InstanceType<typeof TabManager>, closeFor: ReturnType<typeof vi.fn> } {
    const closeFor = vi.fn()
    const devtools = { allowed: vi.fn(), inspect: vi.fn(), closeFor }
    const manager = new TabManager(fakeContentView as never, () => fakeBounds, vi.fn(), DASHBOARD_URL, fakeCtx, { window: {} as never, htmlFullscreenChanged: vi.fn(), devtools })
    return { manager, closeFor }
  }

  it('closes DevTools for a tab closed normally', () => {
    const { manager, closeFor } = managerWithDevtools()
    const id = manager.createTab('https://a.example/')
    manager.closeTab(id)
    expect(closeFor).toHaveBeenCalledWith((createdViews[0] as RecordedView).webContents)
  })

  it('closes DevTools for a tab whose view dies unexpectedly', () => {
    const { manager, closeFor } = managerWithDevtools()
    manager.createTab('https://a.example/')
    const wc = (createdViews[0] as RecordedView).webContents
    wc.emit('destroyed')
    expect(closeFor).toHaveBeenCalledWith(wc)
  })
})

// wireView() launches captureFavicon with a .catch, not a bare `void`: a
// rejection there would be an unhandledRejection, which index.ts
// deliberately maps to app.exit(1), killing every open tab. This exercises
// the wiring in tabs.ts directly, independent of what makes captureFavicon
// reject.
describe('TabManager -- a rejecting captureFavicon must not escape as an unhandled rejection (F35)', () => {
  it('does not fire process "unhandledRejection" when fetchFaviconDataUrlCached rejects', async () => {
    vi.mocked(fetchFaviconDataUrlCached).mockRejectedValueOnce(new Error('simulated favicon failure'))

    const manager = newManager()
    manager.createTab('https://app.example/')
    const view = createdViews[0] as RecordedView

    const onUnhandledRejection = vi.fn()
    process.once('unhandledRejection', onUnhandledRejection)
    try {
      view.webContents.emit('page-favicon-updated', {}, ['https://evil.example/icon.png'])
      // Give captureFavicon's rejected promise, and Node's own
      // unhandledRejection detection, a full turn of the event loop to
      // surface -- a microtask-only wait (a bare `await Promise.resolve()`)
      // is not enough to reliably observe Node's check.
      await new Promise((resolve) => setImmediate(resolve))
      await new Promise((resolve) => setImmediate(resolve))
    } finally {
      process.removeListener('unhandledRejection', onUnhandledRejection)
    }

    expect(onUnhandledRejection).not.toHaveBeenCalled()
  })
})

describe('TabManager -- the search engine the person chose', () => {
  function urlLoadedBy (input: string, searchUrl?: (query: string) => string): string {
    const manager = new TabManager(fakeContentView as never, () => fakeBounds, vi.fn(), DASHBOARD_URL, fakeCtx,
      searchUrl === undefined ? undefined : { window: {} as never, htmlFullscreenChanged: vi.fn(), searchUrl })
    const id = manager.createTab('https://start.example/')
    const view = createdViews.at(-1) as RecordedView
    view.webContents.loadURL.mockClear()

    manager.navigate(id, input)

    return view.webContents.loadURL.mock.calls.at(-1)?.[0] as string
  }

  it('searches with nothing when none was chosen and no engine is open: the tab stays blank', () => {
    expect(urlLoadedBy('hello world')).toBe('about:blank')
  })

  it('searches with the chosen one', () => {
    expect(urlLoadedBy('hello world', (query) => `https://search.example/?text=${encodeURIComponent(query)}`)).toBe('https://search.example/?text=hello%20world')
  })

  it('still opens an address as an address', () => {
    expect(urlLoadedBy('example.com', () => 'https://never.example/')).toBe('https://example.com/')
  })
})
