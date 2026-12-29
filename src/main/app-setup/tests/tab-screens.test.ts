import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { SlotAsk } from '../../overlays/tab-slots.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { isCoverClaimed } from '../../loading-screen/claim.js'
import { answerSheet } from '../setup-sheet-overlay.js'
import { createTabSetup, RELOAD_COVER_LIMIT_MS } from '../tab-screens.js'

const WINDOW = {} as unknown as ShellWindow
const ADDRESS = 'https://abc.ipfs.orivon/'

function rig (options: { blankNavigates?: boolean, successor?: () => unknown } = {}): { contents: EventEmitter & { isDestroyed: () => boolean, loading: boolean }, asks: SlotAsk[], cancels: Array<ReturnType<typeof vi.fn>>, navigated: string[], acted: string[], setup: ReturnType<typeof createTabSetup> } {
  const state = Object.assign(new EventEmitter(), { isDestroyed: () => false, loading: false })
  const contents = Object.assign(state, { isLoading: () => state.loading })
  const acted: string[] = []
  const asks: SlotAsk[] = []
  const cancels: Array<ReturnType<typeof vi.fn>> = []
  const navigated: string[] = []
  let tokens = 0
  const setup = createTabSetup({
    findTab: (candidate) => candidate === (contents as unknown as WebContents) ? { window: WINDOW, tabId: 't1' } : null,
    ask: (ask) => {
      asks.push(ask)
      const cancel = vi.fn(() => { ask.closed('request') })
      cancels.push(cancel)
      return { cancel }
    },
    prewarm: () => {},
    newToken: () => `token-${String(tokens++)}`,
    navigate: (_window, _tabId, url) => { navigated.push(url) },
    leavePage: () => { acted.push('leave') },
    blank: async (target) => {
      acted.push('blank')
      if (options.blankNavigates === false) return
      // What the real replacement does: a main-frame navigation of the tab's own.
      ;(target as unknown as EventEmitter).emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'about:blank' })
    },
    stop: () => { acted.push('stop') },
    reload: () => { acted.push('reload') },
    liveContents: () => options.successor?.() as WebContents | undefined
  })
  return { contents, asks, cancels, navigated, acted, setup }
}

const asContents = (contents: EventEmitter): WebContents => contents as unknown as WebContents

describe('createTabSetup', () => {
  describe('pageLoaded', () => {
    const settledNow = async (waiting: Promise<void>): Promise<boolean> => {
      let done = false
      void waiting.then(() => { done = true })
      await new Promise((resolve) => setTimeout(resolve, 0))
      return done
    }

    it('resolves at once for a page that is not loading, and listens to nothing', async () => {
      const { contents, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      expect(await settledNow(screens.pageLoaded())).toBe(true)
      expect(contents.listenerCount('did-stop-loading')).toBe(0)
    })

    it('waits for a page that is loading until it stops, and leaves no listener behind', async () => {
      const { contents, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      contents.loading = true
      const waiting = screens.pageLoaded()
      expect(await settledNow(waiting)).toBe(false)
      contents.emit('did-stop-loading')
      expect(await settledNow(waiting)).toBe(true)
      expect(contents.listenerCount('did-stop-loading')).toBe(0)
    })

    it.each([
      ['the tab starts another page', (c: EventEmitter) => c.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://elsewhere.example/' })],
      ['the tab is destroyed', (c: EventEmitter) => c.emit('destroyed')]
    ])('stops waiting when %s, and leaves no listener behind', async (_label, happen) => {
      const { contents, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      contents.loading = true
      const waiting = screens.pageLoaded()
      happen(contents)
      expect(await settledNow(waiting)).toBe(true)
      expect(contents.listenerCount('did-stop-loading')).toBe(0)
      expect(screens.moved()).toBe(true)
    })

    it('stops waiting when the visit ends, and leaves no listener behind', async () => {
      const { contents, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      contents.loading = true
      const waiting = screens.pageLoaded()
      screens.end()
      expect(await settledNow(waiting)).toBe(true)
      expect(contents.listenerCount('did-stop-loading')).toBe(0)
    })

    it('does not wait for a tab that has already moved on', async () => {
      const { contents, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      contents.loading = true
      contents.emit('destroyed')
      expect(await settledNow(screens.pageLoaded())).toBe(true)
      expect(contents.listenerCount('did-stop-loading')).toBe(0)
    })

    it('keeps waiting through the page\'s own navigations within its origin', async () => {
      const { contents, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      contents.loading = true
      const waiting = screens.pageLoaded()
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: `${ADDRESS}other` })
      expect(await settledNow(waiting)).toBe(false)
      contents.emit('did-stop-loading')
      expect(await settledNow(waiting)).toBe(true)
    })
  })

  it('has no screens for a web contents the window does not know', () => {
    const { setup } = rig()
    expect(setup(new EventEmitter() as unknown as WebContents, ADDRESS)).toBeUndefined()
  })

  it('covers the tab under a sheet, and holds the protocol\'s own screen off until the visit ends', () => {
    const { contents, asks, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    expect(isCoverClaimed(contents)).toBe(false)
    void screens.sheet({ kind: 'blocked', name: 'Ledger', differing: [], differingCount: 0, rootMatches: false })
    const cover = asks.find((ask) => ask.slot === 'cover')!
    expect(cover).toMatchObject({ window: WINDOW, tabId: 't1', overlay: 'loading-screen' })
    expect(cover.payload).toMatchObject({ url: ADDRESS })
    expect(isCoverClaimed(contents)).toBe(true)
    screens.end()
    expect(isCoverClaimed(contents)).toBe(false)
  })

  it('shows nothing of its own while the page loads as an ordinary website', () => {
    const { contents, asks, setup } = rig()
    setup(asContents(contents), ADDRESS)!
    expect(asks).toHaveLength(0)
    expect(isCoverClaimed(contents)).toBe(false)
  })

  it('shows a sheet in the centre over a cover that has stopped moving, and answers what the page answered', async () => {
    const { contents, asks, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    const answer = screens.sheet({ kind: 'download-failed', name: 'Ledger', reason: 'gateway 502' })
    const sheet = asks.find((ask) => ask.slot === 'center')!
    expect(sheet.overlay).toBe('app-setup-sheet')
    expect(sheet.payload).toMatchObject({ token: 'token-0', kind: 'download-failed', canRetry: true, problem: { area: 'app-setup', code: 'download-failed' } })
    expect(asks.at(-2)!.payload).toMatchObject({ text: { busy: false } })
    expect(answerSheet('token-0', 'retry')).toBe(true)
    await expect(answer).resolves.toBe('retry')
    expect(answerSheet('token-0', 'retry')).toBe(false)
  })

  it('answers leave when the sheet is closed without an answer', async () => {
    const { contents, asks, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    const answer = screens.sheet({ kind: 'blocked', name: 'Ledger', differing: ['/a.js'], differingCount: 1, rootMatches: true })
    asks.find((ask) => ask.slot === 'center')!.closed('tab-switch')
    await expect(answer).resolves.toBe('leave')
    expect(answerSheet('token-0', 'leave')).toBe(false)
  })

  it('takes every screen away at the end, and shows nothing afterwards', () => {
    const { contents, asks, cancels, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    void screens.sheet({ kind: 'blocked', name: 'L', differing: [], differingCount: 0, rootMatches: false })
    screens.end()
    // The cover the sheet replaced is the slot's to end; the live cover and the sheet are this visit's.
    expect(cancels.at(-1)).toHaveBeenCalled()
    expect(cancels.at(-2)).toHaveBeenCalled()
    const before = asks.length
    void screens.sheet({ kind: 'blocked', name: 'L', differing: [], differingCount: 0, rootMatches: false })
    expect(asks).toHaveLength(before)
  })

  it('knows the tab moved on when another page starts loading, and takes its screens away', async () => {
    const { contents, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    const answer = screens.sheet({ kind: 'blocked', name: 'L', differing: [], differingCount: 0, rootMatches: false })
    expect(screens.moved()).toBe(false)
    contents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    expect(screens.moved()).toBe(false)
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(screens.moved()).toBe(true)
    await expect(answer).resolves.toBe('leave')
    expect(isCoverClaimed(contents)).toBe(false)
  })

  it('does not take the page\'s own reloads and links within the origin for the person moving on, and does take another origin', () => {
    const { contents, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://abc.ipfs.orivon/other/page?x=1' })
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: ADDRESS })
    expect(screens.moved()).toBe(false)
    expect(screens.signal.aborted).toBe(false)
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://elsewhere.example/' })
    expect(screens.moved()).toBe(true)
    expect(screens.signal.aborted).toBe(true)
  })

  it('knows the tab moved on when it is destroyed', () => {
    const { contents, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    contents.emit('destroyed')
    expect(screens.moved()).toBe(true)
  })

  it('goes into the app through the address bar\'s own path, so the tab swaps to the app\'s session before it loads', () => {
    const { contents, navigated, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    screens.navigate('https://abc.ipfs.orivon/page')
    expect(navigated).toEqual(['https://abc.ipfs.orivon/page'])
  })

  it('puts an empty page in place of the running one without taking that for the person moving on', async () => {
    const { contents, acted, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    await screens.blank()
    expect(acted).toEqual(['blank'])
    expect(screens.moved()).toBe(false)
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(screens.moved()).toBe(true)
  })

  it('does not take a blank that arrives long after the wait, when the person confirms leaving the page, for the person moving on', async () => {
    const { contents, setup } = rig({ blankNavigates: false })
    const screens = setup(asContents(contents), ADDRESS)!
    await screens.blank()
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'about:blank' })
    expect(screens.moved()).toBe(false)
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'about:blank' })
    expect(screens.moved()).toBe(true)
  })

  it('counts any other main-frame navigation during the wait for the blank as the person moving on', async () => {
    const { contents, setup } = rig({ blankNavigates: false })
    const screens = setup(asContents(contents), ADDRESS)!
    await screens.blank()
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://elsewhere.example/' })
    expect(screens.moved()).toBe(true)
  })

  it('aborts its signal when the tab moves on or is destroyed, and not before', () => {
    const { contents, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    expect(screens.signal.aborted).toBe(false)
    contents.emit('destroyed')
    expect(screens.signal.aborted).toBe(true)
  })

  it('ends its screens before it sends the tab anywhere, and sends it only if it is still where the visit began', () => {
    const { contents, navigated, acted, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    screens.navigate('https://abc.ipfs.orivon/x')
    expect(navigated).toEqual(['https://abc.ipfs.orivon/x'])
    expect(isCoverClaimed(contents)).toBe(false)

    const moved = rig()
    const away = moved.setup(asContents(moved.contents), ADDRESS)!
    moved.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    away.navigate('https://abc.ipfs.orivon/x')
    away.leavePage()
    away.stop()
    expect(moved.navigated).toEqual([])
    expect(moved.acted).toEqual([])
    expect(acted).toEqual([])
  })

  it('leaves the page and stops the pending navigation only for a tab that has not moved', () => {
    const { contents, acted, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    screens.stop()
    expect(acted).toEqual(['stop'])
    const again = rig()
    const second = again.setup(asContents(again.contents), ADDRESS)!
    second.leavePage()
    expect(again.acted).toEqual(['leave'])
  })

  it('counts a destroyed tab as moved on', () => {
    const { contents, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    contents.isDestroyed = () => true
    expect(screens.moved()).toBe(true)
  })

  describe('an update the person took', () => {
    const words = { kind: 'updating' as const, name: 'Notes', fromVersion: '1.0.0', toVersion: '1.1.0' }

    it('covers the tab at once with the update\'s words, busy, and holds the protocol\'s own screen off', () => {
      const { contents, asks, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      const cover = asks.find((ask) => ask.slot === 'cover')!
      expect(cover.payload).toMatchObject({ url: ADDRESS, text: { title: 'Updating Notes', detail: 'Version 1.0.0 to 1.1.0. The site reloads when the new version is ready.', busy: true } })
      expect(isCoverClaimed(contents)).toBe(true)
      screens.end()
      expect(isCoverClaimed(contents)).toBe(false)
    })

    it('reloads from the network and keeps the cover until the new document\'s own dom-ready after its commit', () => {
      const { contents, cancels, acted, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.reloadFresh()
      expect(acted).toEqual(['reload'])
      contents.emit('did-start-loading')
      // The old page's late dom-ready, before the new one committed, is not the new page.
      contents.emit('dom-ready')
      expect(cancels[0]).not.toHaveBeenCalled()
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: ADDRESS })
      expect(cancels[0]).not.toHaveBeenCalled()
      contents.emit('did-navigate', {}, ADDRESS)
      contents.emit('dom-ready')
      expect(cancels[0]).toHaveBeenCalledTimes(1)
      expect(isCoverClaimed(contents)).toBe(false)
    })

    it.each([
      ['a failed load', (c: EventEmitter) => c.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', ADDRESS, true)],
      ['a crashed renderer', (c: EventEmitter) => c.emit('render-process-gone')],
      ['a load that stopped', (c: EventEmitter) => { c.emit('did-start-loading'); c.emit('did-stop-loading') }]
    ])('uncovers the tab on %s', (_label, happen) => {
      const { contents, cancels, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.reloadFresh()
      happen(contents)
      expect(cancels[0]).toHaveBeenCalledTimes(1)
    })

    it('keeps the cover when the renderer was ended before the reload began, and takes the reload\'s own new document as its end', () => {
      const { contents, cancels, acted, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      // The page's renderer is ended on purpose while the update installs: the cover has no reload to watch yet.
      contents.emit('render-process-gone')
      expect(cancels[0]).not.toHaveBeenCalled()
      screens.reloadFresh()
      expect(acted).toEqual(['reload'])
      contents.emit('did-start-loading')
      expect(cancels[0]).not.toHaveBeenCalled()
      contents.emit('did-navigate', {}, ADDRESS)
      contents.emit('dom-ready')
      expect(cancels[0]).toHaveBeenCalledTimes(1)
    })

    it('does not count a navigation cancelled by a newer one as a failure', () => {
      const { contents, cancels, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.reloadFresh()
      contents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', ADDRESS, true)
      expect(cancels[0]).not.toHaveBeenCalled()
    })

    it('gives the cover up after a reload that never settles', () => {
      vi.useFakeTimers()
      try {
        const { contents, cancels, setup } = rig()
        const screens = setup(asContents(contents), ADDRESS)!
        screens.cover(words)
        screens.reloadFresh()
        vi.advanceTimersByTime(RELOAD_COVER_LIMIT_MS)
        expect(cancels[0]).toHaveBeenCalledTimes(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('leaves a tab that moved to another site uncovered and unreloaded', () => {
      const { contents, cancels, acted, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://elsewhere.example/' })
      expect(cancels[0]).toHaveBeenCalledTimes(1)
      screens.cover(words)
      screens.reloadFresh()
      expect(acted).toEqual([])
    })

    it('uncovers a tab that is destroyed during the update', () => {
      const { contents, cancels, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      contents.emit('destroyed')
      expect(cancels[0]).toHaveBeenCalledTimes(1)
    })
  })

  describe('endWhenReady', () => {
    const words = { kind: 'opening', name: '' } as const
    /** What the tab holds after its contents were replaced: it has a page that is loading, and nothing of its own to watch yet. */
    const successor = (state: { url: string, loading: boolean, destroyed?: boolean }): EventEmitter & { getURL: () => string, isLoading: () => boolean, isDestroyed: () => boolean } =>
      Object.assign(new EventEmitter(), { getURL: () => state.url, isLoading: () => state.loading, isDestroyed: () => state.destroyed === true })

    it('keeps the cover over a tab whose renderer was ended until the document the load brings is ready, and reloads nothing', () => {
      const { contents, cancels, acted, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      contents.emit('render-process-gone')
      screens.endWhenReady()
      expect(acted).toEqual([])
      contents.emit('dom-ready')
      contents.emit('did-start-loading')
      contents.emit('did-navigate', {}, ADDRESS)
      expect(cancels[0]).not.toHaveBeenCalled()
      contents.emit('dom-ready')
      expect(cancels[0]).toHaveBeenCalledTimes(1)
      expect(isCoverClaimed(contents)).toBe(false)
    })

    it('follows the tab when its contents are replaced, and ends the cover at the replacement\'s own ready document', () => {
      const next = successor({ url: '', loading: true })
      const { contents, cancels, setup } = rig({ successor: () => next })
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.endWhenReady()
      contents.emit('destroyed')
      expect(cancels[0]).not.toHaveBeenCalled()
      next.emit('dom-ready')
      expect(cancels[0]).not.toHaveBeenCalled()
      next.emit('did-navigate', {}, ADDRESS)
      next.emit('dom-ready')
      expect(cancels[0]).toHaveBeenCalledTimes(1)
      expect(next.listenerCount('dom-ready')).toBe(0)
    })

    it('follows the tab when its view is retired on an empty page instead of destroyed, and the retired view\'s loads after that end nothing', () => {
      const next = successor({ url: '', loading: true })
      const { contents, cancels, setup } = rig({ successor: () => next })
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.endWhenReady()
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'about:blank' })
      expect(cancels[0]).not.toHaveBeenCalled()
      contents.emit('did-navigate', {}, 'about:blank')
      contents.emit('dom-ready')
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'about:blank' })
      expect(cancels[0]).not.toHaveBeenCalled()
      expect(contents.listenerCount('dom-ready')).toBe(0)
      next.emit('dom-ready')
      expect(cancels[0]).not.toHaveBeenCalled()
      next.emit('did-navigate', {}, ADDRESS)
      next.emit('dom-ready')
      expect(cancels[0]).toHaveBeenCalledTimes(1)
    })

    it('follows the tab when all that is seen of the retired view is the commit of its empty page', () => {
      const next = successor({ url: '', loading: true })
      const { contents, cancels, setup } = rig({ successor: () => next })
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.endWhenReady()
      contents.emit('did-navigate', {}, 'about:blank')
      expect(screens.moved()).toBe(false)
      expect(cancels[0]).not.toHaveBeenCalled()
      next.emit('did-navigate', {}, ADDRESS)
      next.emit('dom-ready')
      expect(cancels[0]).toHaveBeenCalledTimes(1)
    })

    it('ends the cover when the tab itself loads an empty page in the contents it still holds', () => {
      const { contents, cancels, setup } = rig({ successor: () => undefined })
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.endWhenReady()
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'about:blank' })
      expect(cancels[0]).toHaveBeenCalledTimes(1)
    })

    it('ends the cover at once when the tab holds no contents after its own are destroyed (it was closed)', () => {
      const { contents, cancels, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.endWhenReady()
      contents.emit('destroyed')
      expect(cancels[0]).toHaveBeenCalledTimes(1)
    })

    it('ends the cover at once when the replacement already shows a document that has stopped loading', () => {
      const { contents, cancels, setup } = rig({ successor: () => successor({ url: ADDRESS, loading: false }) })
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.endWhenReady()
      contents.emit('destroyed')
      expect(cancels[0]).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['a failed load', (c: EventEmitter) => c.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', ADDRESS, true)],
      ['a load that stopped', (c: EventEmitter) => { c.emit('did-start-loading'); c.emit('did-stop-loading') }],
      ['the tab leaving the site', (c: EventEmitter) => c.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://elsewhere.example/' })]
    ])('uncovers the tab on %s', (_label, happen) => {
      const { contents, cancels, setup } = rig()
      const screens = setup(asContents(contents), ADDRESS)!
      screens.cover(words)
      screens.endWhenReady()
      happen(contents)
      expect(cancels[0]).toHaveBeenCalledTimes(1)
    })

    it('gives the cover up after a load that never comes, and does nothing to a tab that moved on', () => {
      vi.useFakeTimers()
      try {
        const { contents, cancels, setup } = rig()
        const screens = setup(asContents(contents), ADDRESS)!
        screens.cover(words)
        screens.endWhenReady()
        vi.advanceTimersByTime(RELOAD_COVER_LIMIT_MS)
        expect(cancels[0]).toHaveBeenCalledTimes(1)
        const { contents: left, setup: leftSetup } = rig()
        const gone = leftSetup(asContents(left), ADDRESS)!
        left.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://elsewhere.example/' })
        gone.endWhenReady()
        expect(left.listenerCount('dom-ready')).toBe(0)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('knows the tab moved on when a document of another origin commits, though no start of it was seen', async () => {
    const { contents, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    const answer = screens.sheet({ kind: 'blocked', name: 'L', differing: [], differingCount: 0, rootMatches: false })
    contents.emit('did-navigate', {}, `${ADDRESS}other`)
    expect(screens.moved()).toBe(false)
    contents.emit('did-navigate', {}, 'https://elsewhere.example/')
    expect(screens.moved()).toBe(true)
    expect(screens.signal.aborted).toBe(true)
    await expect(answer).resolves.toBe('leave')
  })

  it('does not take the commit of the empty page it put there for the person moving on', async () => {
    const { contents, setup } = rig()
    const screens = setup(asContents(contents), ADDRESS)!
    await screens.blank()
    contents.emit('did-navigate', {}, 'about:blank')
    expect(screens.moved()).toBe(false)
  })
})
