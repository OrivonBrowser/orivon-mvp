import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { SlotAsk } from '../../overlays/tab-slots.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { SHOW_AFTER_MS, watchLoadingScreen } from '../loading-screen-watch.js'
import type { LoadingScreenDeps } from '../loading-screen-watch.js'
import { closingForReadyPage } from '../page-ready.js'

const WINDOW = {} as unknown as ShellWindow
const IPFS = 'https://bafy.ipfs.orivon/'
const OTHER = 'https://example.com/'

/** `readiness`: for each cancel, whether the close it ran was told the page's document was ready, to the cover's tab, to another tab and to another window. */
function setup (): { contents: EventEmitter, asks: SlotAsk[], cancels: Array<ReturnType<typeof vi.fn>>, readiness: boolean[][], prewarmed: ShellWindow[], page: { begin: ReturnType<typeof vi.fn>, arrived: ReturnType<typeof vi.fn>, stop: ReturnType<typeof vi.fn> }, deps: LoadingScreenDeps } {
  const contents = Object.assign(new EventEmitter(), { id: 42 })
  const page = { begin: vi.fn(), arrived: vi.fn(), stop: vi.fn() }
  const asks: SlotAsk[] = []
  const cancels: Array<ReturnType<typeof vi.fn>> = []
  const readiness: boolean[][] = []
  const prewarmed: ShellWindow[] = []
  return {
    contents, asks, cancels, readiness, prewarmed, page,
    deps: {
      findTab: (candidate) => candidate === (contents as unknown as WebContents) ? { window: WINDOW, tabId: 't1' } : null,
      ask: (ask) => {
        asks.push(ask)
        const cancel = vi.fn(() => {
          readiness.push([closingForReadyPage(WINDOW, 't1'), closingForReadyPage(WINDOW, 't2'), closingForReadyPage({} as unknown as ShellWindow, 't1')])
          ask.closed('request')
        })
        cancels.push(cancel)
        return { cancel }
      },
      screenFor: (url) => url.includes('.ipfs.orivon') || url.startsWith('https://ipfs.orivon/') ? { title: 'Loading from IPFS' } : undefined,
      prewarm: (window) => { prewarmed.push(window) },
      routeOf: () => 'direct',
      watchPage: () => page
    }
  }
}

const start = (s: ReturnType<typeof setup>, url: string, extra: Record<string, unknown> = {}): void => {
  s.contents.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false, ...extra })
}

function watched (): ReturnType<typeof setup> {
  const s = setup()
  watchLoadingScreen(s.contents as unknown as WebContents, s.deps)
  return s
}

/** The moment the clock stands at when a test begins. */
const NAV = 1_700_000_000_000

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NAV) })
afterEach(() => { vi.useRealTimers() })

describe('the loading-screen watcher: the route of the cover', () => {
  it('asks under the route its tab\'s requests travel, read for the address and the tab', () => {
    const s = setup()
    const asked: Array<[string, unknown]> = []
    watchLoadingScreen(s.contents as unknown as WebContents, { ...s.deps, routeOf: (url, contents) => { asked.push([url, contents]); return 'socks5' } })
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(s.asks[0]?.payload).toEqual({ url: IPFS, startedAt: NAV, route: 'socks5', page: 42 })
    expect(asked).toEqual([[IPFS, s.contents]])
  })
})

describe('the loading-screen watcher: when the cover goes up', () => {
  it('asks for nothing before the delay, then asks for the cover slot of the tab with the address', () => {
    const s = watched()
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS - 1)
    expect(s.asks).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(s.asks).toHaveLength(1)
    expect(s.asks[0]).toMatchObject({ window: WINDOW, tabId: 't1', slot: 'cover', overlay: 'loading-screen', payload: { url: IPFS, startedAt: NAV, route: 'direct', page: 42 } })
  })

  it('prewarms the overlay in the tab\'s window as the navigation starts', () => {
    const s = watched()
    start(s, IPFS)
    expect(s.prewarmed).toEqual([WINDOW])
  })

  it('never asks when the page is ready sooner than the delay', () => {
    const s = watched()
    start(s, IPFS)
    s.contents.emit('did-navigate', {}, IPFS)
    vi.advanceTimersByTime(100)
    s.contents.emit('dom-ready')
    vi.advanceTimersByTime(1000)
    expect(s.asks).toHaveLength(0)
  })

  it('ignores a subframe, a same-document navigation and an address with no screen', () => {
    const s = watched()
    start(s, IPFS, { isMainFrame: false })
    start(s, IPFS, { isSameDocument: true })
    start(s, OTHER)
    vi.advanceTimersByTime(1000)
    expect(s.asks).toHaveLength(0)
    expect(s.prewarmed).toHaveLength(0)
  })

  it('asks again at once, with the new address, when another screened navigation starts while it is up', () => {
    const s = watched()
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    start(s, 'https://other.ipfs.orivon/')
    expect(s.asks).toHaveLength(2)
    expect(s.asks[1]?.payload).toEqual({ url: 'https://other.ipfs.orivon/', startedAt: NAV + SHOW_AFTER_MS, route: 'direct', page: 42 })
    // The first ask ended in the replacement and must not read as the screen going away.
    s.asks[0]?.closed('replaced')
    start(s, 'https://third.ipfs.orivon/')
    expect(s.asks).toHaveLength(3)
  })

  it('restarts the delay for a newer navigation that starts before the screen is up', () => {
    const s = watched()
    start(s, IPFS)
    vi.advanceTimersByTime(200)
    start(s, 'https://other.ipfs.orivon/')
    vi.advanceTimersByTime(200)
    expect(s.asks).toHaveLength(0)
    vi.advanceTimersByTime(100)
    expect(s.asks).toHaveLength(1)
    expect(s.asks[0]?.payload).toEqual({ url: 'https://other.ipfs.orivon/', startedAt: NAV + 200, route: 'direct', page: 42 })
  })

  it('does nothing for a tab the window does not know', () => {
    const s = setup()
    s.deps = { ...s.deps, findTab: () => null }
    watchLoadingScreen(s.contents as unknown as WebContents, s.deps)
    start(s, IPFS)
    vi.advanceTimersByTime(1000)
    expect(s.asks).toHaveLength(0)
  })

  it('watches a web contents once however often it is handed over', () => {
    const s = setup()
    watchLoadingScreen(s.contents as unknown as WebContents, s.deps)
    watchLoadingScreen(s.contents as unknown as WebContents, s.deps)
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(s.asks).toHaveLength(1)
  })
})

describe('the loading-screen watcher: when it goes away', () => {
  function shown (): ReturnType<typeof setup> {
    const s = watched()
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    return s
  }

  it('ignores a dom-ready that comes before the new page committed (the previous page\'s own)', () => {
    const s = shown()
    s.contents.emit('dom-ready')
    expect(s.cancels[0]).not.toHaveBeenCalled()
  })

  it('takes the cover away at the dom-ready of the committed page', () => {
    const s = shown()
    s.contents.emit('did-navigate', {}, IPFS)
    s.contents.emit('dom-ready')
    expect(s.cancels[0]).toHaveBeenCalledTimes(1)
  })

  it('does not trust a commit from an earlier navigation: a new one resets it', () => {
    const s = watched()
    start(s, IPFS)
    s.contents.emit('did-navigate', {}, IPFS)
    start(s, 'https://other.ipfs.orivon/')
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    s.contents.emit('dom-ready')
    expect(s.cancels[0]).not.toHaveBeenCalled()
  })

  it('leaves an aborted load alone (a newer navigation replaced it) and withdraws on any other failure', () => {
    const s = shown()
    s.contents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', IPFS, true)
    expect(s.cancels[0]).not.toHaveBeenCalled()
    s.contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', IPFS, false)
    expect(s.cancels[0]).not.toHaveBeenCalled()
    s.contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', IPFS, true)
    expect(s.cancels[0]).toHaveBeenCalledTimes(1)
  })

  it('withdraws when the navigation redirects to an address with no screen, and keeps it for one with', () => {
    const s = shown()
    s.contents.emit('did-redirect-navigation', { url: 'https://cid.ipfs.orivon/', isMainFrame: true })
    s.contents.emit('did-redirect-navigation', { url: OTHER, isMainFrame: false })
    expect(s.cancels.at(-1)).not.toHaveBeenCalled()
    s.contents.emit('did-redirect-navigation', { url: OTHER, isMainFrame: true })
    expect(s.cancels.at(-1)).toHaveBeenCalledTimes(1)
  })

  it('moves a screen that is up to the address a redirect leads to, once, so its steps are followed under the host they are reported for', () => {
    const s = watched()
    start(s, 'https://ipfs.orivon/bafy')
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    s.contents.emit('did-redirect-navigation', { url: 'https://bafy.ipfs.orivon/', isMainFrame: true })
    s.contents.emit('did-redirect-navigation', { url: 'https://bafy.ipfs.orivon/', isMainFrame: true })
    expect(s.asks.map((ask) => ask.payload)).toEqual([{ url: 'https://ipfs.orivon/bafy', startedAt: NAV, route: 'direct', page: 42 }, { url: 'https://bafy.ipfs.orivon/', startedAt: NAV, route: 'direct', page: 42 }])
  })

  it('asks for the screen with the address a redirect led to when it leads there before the delay is over', () => {
    const s = watched()
    start(s, 'https://ipfs.orivon/bafy')
    vi.advanceTimersByTime(100)
    s.contents.emit('did-redirect-navigation', { url: 'https://bafy.ipfs.orivon/', isMainFrame: true })
    expect(s.asks).toHaveLength(0)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(s.asks.map((ask) => ask.payload)).toEqual([{ url: 'https://bafy.ipfs.orivon/', startedAt: NAV, route: 'direct', page: 42 }])
  })

  it('tells the cover when its navigation started, the same through a redirect and again for the next navigation to the same address', () => {
    const s = watched()
    start(s, 'https://ipfs.orivon/bafy')
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    vi.advanceTimersByTime(1000)
    s.contents.emit('did-redirect-navigation', { url: 'https://bafy.ipfs.orivon/', isMainFrame: true })
    vi.advanceTimersByTime(4000)
    start(s, 'https://bafy.ipfs.orivon/')
    expect(s.asks.map((ask) => (ask.payload as { startedAt: number }).startedAt)).toEqual([NAV, NAV, NAV + SHOW_AFTER_MS + 5000])
  })

  it('ignores a redirect of a subframe', () => {
    const s = watched()
    start(s, 'https://ipfs.orivon/bafy')
    s.contents.emit('did-redirect-navigation', { url: 'https://frame.ipfs.orivon/', isMainFrame: false })
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(s.asks.map((ask) => ask.payload)).toEqual([{ url: 'https://ipfs.orivon/bafy', startedAt: NAV, route: 'direct', page: 42 }])
  })

  it('withdraws when loading stops, however it ended', () => {
    const s = shown()
    s.contents.emit('did-stop-loading')
    expect(s.cancels[0]).toHaveBeenCalledTimes(1)
  })

  it('withdraws when the next navigation has no screen', () => {
    const s = shown()
    start(s, OTHER)
    expect(s.cancels[0]).toHaveBeenCalledTimes(1)
  })

  it('withdraws when the renderer dies or the contents are destroyed, and cancels a pending delay', () => {
    const s = shown()
    s.contents.emit('render-process-gone')
    expect(s.cancels[0]).toHaveBeenCalledTimes(1)

    const t = watched()
    start(t, IPFS)
    t.contents.emit('destroyed')
    vi.advanceTimersByTime(1000)
    expect(t.asks).toHaveLength(0)
  })

  it('never asks after a withdrawal that came before the delay ran out', () => {
    const s = watched()
    start(s, IPFS)
    s.contents.emit('did-stop-loading')
    vi.advanceTimersByTime(1000)
    expect(s.asks).toHaveLength(0)
  })

  it('withdraws once: later events find nothing to cancel', () => {
    const s = shown()
    s.contents.emit('did-stop-loading')
    s.contents.emit('did-stop-loading')
    s.contents.emit('destroyed')
    expect(s.cancels[0]).toHaveBeenCalledTimes(1)
  })

  it('is asked for again by the next screened navigation after one ended', () => {
    const s = shown()
    s.contents.emit('did-stop-loading')
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(s.asks).toHaveLength(2)
  })

  it('counts an ask that ended on its own (queue full or a failed show) as no screen up', () => {
    const s = setup()
    const asks: SlotAsk[] = []
    watchLoadingScreen(s.contents as unknown as WebContents, {
      ...s.deps,
      ask: (ask) => { asks.push(ask); ask.closed('queue-full'); return { cancel: vi.fn() } }
    })
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    start(s, IPFS)
    // No ask is live, so the second navigation waits for its delay again instead of asking at once.
    expect(asks).toHaveLength(1)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(asks).toHaveLength(2)
  })
})

describe('the loading-screen watcher: a first visit owns the cover', () => {
  it('asks for nothing while the tab is claimed, whether the delay or an already-up screen would have asked', () => {
    const s = setup()
    let claimed = true
    watchLoadingScreen(s.contents as unknown as WebContents, { ...s.deps, claimed: () => claimed })
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(s.asks).toHaveLength(0)
    claimed = false
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(s.asks).toHaveLength(1)
    claimed = true
    start(s, IPFS)
    expect(s.asks).toHaveLength(1)
  })
})

describe('the loading-screen watcher: a tab whose view is replaced while its page loads', () => {
  /** The view the tab began in, its cover up unless `covered` is false, and the one that replaces it, watched as the shell tells of the swap. */
  function replaced (covered = true): { s: ReturnType<typeof setup>, next: EventEmitter, begin: (url: string) => void, retire: () => void } {
    const s = setup()
    const next = Object.assign(new EventEmitter(), { id: 43 })
    const deps = { ...s.deps, findTab: () => ({ window: WINDOW, tabId: 't1' }) }
    watchLoadingScreen(s.contents as unknown as WebContents, deps)
    start(s, IPFS)
    s.contents.emit('did-navigate', {}, IPFS)
    vi.advanceTimersByTime(covered ? SHOW_AFTER_MS : SHOW_AFTER_MS - 1)
    watchLoadingScreen(next as unknown as WebContents, deps, s.contents as unknown as WebContents)
    return {
      s,
      next,
      begin: (url) => { next.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false }) },
      retire: () => { start(s, 'about:blank') }
    }
  }

  it.each(['before', 'after'])('covers the new view\'s load at once, with its page and its start, when the old one is emptied %s it starts', (order) => {
    const { s, next, begin, retire } = replaced()
    if (order === 'before') retire()
    vi.advanceTimersByTime(20)
    begin(IPFS)
    if (order === 'after') retire()
    expect(s.asks).toHaveLength(2)
    expect(s.asks[1]?.payload).toEqual({ url: IPFS, startedAt: NAV + SHOW_AFTER_MS + 20, route: 'direct', page: 43 })
    s.asks[0]?.closed('replaced')
    expect(s.cancels.every((cancel) => cancel.mock.calls.length === 0)).toBe(true)
    next.emit('did-navigate', {}, IPFS)
    next.emit('dom-ready')
    expect(s.cancels[1]).toHaveBeenCalledTimes(1)
  })

  it('takes the cover away when the new view goes to an address with no screen', () => {
    const { s, begin } = replaced()
    begin(OTHER)
    expect(s.cancels[0]).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    expect(s.asks).toHaveLength(1)
  })

  it('takes the cover away when the new view loads nothing: a tab put to sleep', () => {
    const { s } = replaced()
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(s.cancels[0]).toHaveBeenCalledTimes(1)
  })

  it('waits as for any load when no cover was up, or it had ended by the time the new view starts', () => {
    const none = replaced(false)
    none.retire()
    none.begin(IPFS)
    expect(none.s.asks).toHaveLength(0)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(none.s.asks).toHaveLength(1)

    const ended = replaced()
    ended.s.asks[0]?.closed('request')
    ended.begin(IPFS)
    expect(ended.s.asks).toHaveLength(1)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    expect(ended.s.asks).toHaveLength(2)
  })
})

describe('the loading-screen watcher: why the cover went away', () => {
  function shown (): ReturnType<typeof setup> {
    const s = watched()
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    return s
  }

  it('tells the close of the cover, and only the close of its own tab, that the page\'s document was ready at the dom-ready of the committed page', () => {
    const s = shown()
    s.contents.emit('did-navigate', {}, IPFS)
    s.contents.emit('dom-ready')
    expect(s.readiness).toEqual([[true, false, false]])
  })

  it('tells it nothing of the kind for a dom-ready that comes before the commit: that one takes nothing away', () => {
    const s = shown()
    s.contents.emit('dom-ready')
    expect(s.readiness).toEqual([])
    s.contents.emit('did-navigate', {}, IPFS)
    s.contents.emit('dom-ready')
    expect(s.readiness).toEqual([[true, false, false]])
  })

  it.each([
    ['a failure of the main frame', (s: ReturnType<typeof setup>) => s.contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', IPFS, true)],
    ['loading stopping', (s: ReturnType<typeof setup>) => s.contents.emit('did-stop-loading', {})],
    ['loading stopping after a commit', (s: ReturnType<typeof setup>) => { s.contents.emit('did-navigate', {}, IPFS); s.contents.emit('did-stop-loading', {}) }],
    ['a redirect to an address with no screen', (s: ReturnType<typeof setup>) => s.contents.emit('did-redirect-navigation', { url: OTHER, isMainFrame: true })],
    ['the next navigation having no screen', (s: ReturnType<typeof setup>) => start(s, OTHER)],
    ['the renderer dying', (s: ReturnType<typeof setup>) => s.contents.emit('render-process-gone')],
    ['the contents being destroyed', (s: ReturnType<typeof setup>) => s.contents.emit('destroyed')]
  ])('tells the close of the cover it was not ready for %s', (_name, happen) => {
    const s = shown()
    happen(s)
    expect(s.readiness).toEqual([[false, false, false]])
  })

  it('does not carry what it told one close to the next, nor past a cancel that throws', () => {
    const s = setup()
    watchLoadingScreen(s.contents as unknown as WebContents, { ...s.deps, ask: () => ({ cancel: () => { throw new Error('the slot broke') } }) })
    start(s, IPFS)
    vi.advanceTimersByTime(SHOW_AFTER_MS)
    s.contents.emit('did-navigate', {}, IPFS)
    expect(() => s.contents.emit('dom-ready')).toThrow('the slot broke')
    expect(closingForReadyPage(WINDOW, 't1')).toBe(false)
  })

  it('tells nothing for a dom-ready when no cover is up: the delay was not over', () => {
    const s = watched()
    start(s, IPFS)
    s.contents.emit('did-navigate', {}, IPFS)
    s.contents.emit('dom-ready')
    vi.advanceTimersByTime(1000)
    expect(s.asks).toHaveLength(0)
    expect(s.readiness).toEqual([])
    expect(closingForReadyPage(WINDOW, 't1')).toBe(false)
  })
})
