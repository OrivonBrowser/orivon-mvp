import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { App } from 'electron'
import { createPageTracker } from '../page-tracker.js'
import { pagesKey, watchPages } from '../watch-pages.js'

const APP_ORIGIN = 'https://app.example'
const OTHER_ORIGIN = 'https://other.example'

/** A real EventEmitter -- watchPages attaches its own listeners to it, as `app.on('web-contents-created', ...)` would.
 * Cast rather than typed as `Pick<App, 'on'>` directly: Electron's own `on` is one huge overload
 * set (one signature per named event, `this: App` each), which a plain EventEmitter's `on` can
 * never structurally satisfy even though every call this file makes is one of the real overloads. */
function fakeApp (): EventEmitter {
  const emitter = new EventEmitter()
  emitter.setMaxListeners(0)
  return emitter
}

function asApp (emitter: EventEmitter): Pick<App, 'on'> {
  return emitter as unknown as Pick<App, 'on'>
}

/** A 'window' WebContents: a real EventEmitter with `getType()`, since watchPages filters on it before wiring anything. */
function fakeWindowContents (): EventEmitter & { getType: () => string } {
  return Object.assign(new EventEmitter(), { getType: () => 'window' })
}

function fakeNonWindowContents (): EventEmitter & { getType: () => string } {
  return Object.assign(new EventEmitter(), { getType: () => 'offscreen' })
}

describe('watchPages', () => {
  it('counts two pages of the same origin, and only the last close reaches zero', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    watchPages(asApp(app), tracker)

    const pageA = fakeWindowContents()
    const pageB = fakeWindowContents()
    app.emit('web-contents-created', {}, pageA)
    app.emit('web-contents-created', {}, pageB)

    pageA.emit('did-navigate', {}, `${APP_ORIGIN}/a`)
    pageB.emit('did-navigate', {}, `${APP_ORIGIN}/b`)
    expect(tracker.countAt(APP_ORIGIN)).toBe(2)

    const onEmpty = vi.fn()
    tracker.onceEmpty(APP_ORIGIN, onEmpty)

    pageA.emit('destroyed')
    expect(onEmpty).not.toHaveBeenCalled()
    expect(tracker.countAt(APP_ORIGIN)).toBe(1)

    pageB.emit('destroyed')
    expect(onEmpty).toHaveBeenCalledOnce()
    expect(tracker.countAt(APP_ORIGIN)).toBe(0)
  })

  it('a reload of the only page passes through zero before landing back at one', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    watchPages(asApp(app), tracker)

    const page = fakeWindowContents()
    app.emit('web-contents-created', {}, page)
    page.emit('did-navigate', {}, `${APP_ORIGIN}/a`)

    const onEmpty = vi.fn()
    tracker.onceEmpty(APP_ORIGIN, onEmpty)

    // did-navigate fires again for a reload of the SAME origin/URL.
    page.emit('did-navigate', {}, `${APP_ORIGIN}/a`)

    expect(onEmpty).toHaveBeenCalledOnce()
    expect(tracker.countAt(APP_ORIGIN)).toBe(1)
  })

  it('navigating away from the app closes the app origin and opens the new one', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    watchPages(asApp(app), tracker)

    const page = fakeWindowContents()
    app.emit('web-contents-created', {}, page)
    page.emit('did-navigate', {}, `${APP_ORIGIN}/a`)

    const onEmpty = vi.fn()
    tracker.onceEmpty(APP_ORIGIN, onEmpty)

    page.emit('did-navigate', {}, `${OTHER_ORIGIN}/x`)

    expect(onEmpty).toHaveBeenCalledOnce()
    expect(tracker.countAt(APP_ORIGIN)).toBe(0)
    expect(tracker.countAt(OTHER_ORIGIN)).toBe(1)
  })

  it('a crashed page (render-process-gone) closes its origin the same as destroyed', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    watchPages(asApp(app), tracker)

    const page = fakeWindowContents()
    app.emit('web-contents-created', {}, page)
    page.emit('did-navigate', {}, `${APP_ORIGIN}/a`)

    const onEmpty = vi.fn()
    tracker.onceEmpty(APP_ORIGIN, onEmpty)

    page.emit('render-process-gone')

    expect(onEmpty).toHaveBeenCalledOnce()
    expect(tracker.countAt(APP_ORIGIN)).toBe(0)
  })

  it('destroyed after render-process-gone for the same contents does not double-close', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    watchPages(asApp(app), tracker)

    const page = fakeWindowContents()
    app.emit('web-contents-created', {}, page)
    page.emit('did-navigate', {}, `${APP_ORIGIN}/a`)

    const onEmpty = vi.fn()
    tracker.onceEmpty(APP_ORIGIN, onEmpty)

    page.emit('render-process-gone')
    page.emit('destroyed')

    expect(onEmpty).toHaveBeenCalledOnce()
  })

  it('ignores a non-window WebContents entirely (the host itself, getType() === "offscreen")', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    watchPages(asApp(app), tracker)

    const host = fakeNonWindowContents()
    app.emit('web-contents-created', {}, host)
    host.emit('did-navigate', {}, `${APP_ORIGIN}/.well-known/orivon/child-host`)

    expect(tracker.countAt(APP_ORIGIN)).toBe(0)
  })

  it('counts nothing for a page the caller says is no page of a site, even when it is marked after it was made', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    const panels = new WeakSet<object>()
    watchPages(asApp(app), tracker, (contents) => panels.has(contents))

    const tab = fakeWindowContents()
    const panel = fakeWindowContents()
    app.emit('web-contents-created', {}, tab)
    app.emit('web-contents-created', {}, panel)
    panels.add(panel)

    tab.emit('did-navigate', {}, `${APP_ORIGIN}/a`)
    panel.emit('did-navigate', {}, `${APP_ORIGIN}/runner.html`)
    expect(tracker.countAt(APP_ORIGIN)).toBe(1)

    const onEmpty = vi.fn()
    tracker.onceEmpty(APP_ORIGIN, onEmpty)
    panel.emit('destroyed')
    expect(onEmpty).not.toHaveBeenCalled()
    tab.emit('destroyed')
    expect(onEmpty).toHaveBeenCalledOnce()
  })

  it('counts the pages of one origin that leave by two ways apart', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    const tunnelled = fakeWindowContents()
    watchPages(asApp(app), tracker, () => false, (contents) => contents as unknown === tunnelled ? 'nym' : 'own')
    const direct = fakeWindowContents()
    for (const contents of [direct, tunnelled]) {
      app.emit('web-contents-created', {}, contents)
      contents.emit('did-navigate', {}, `${APP_ORIGIN}/`)
    }
    expect([tracker.countAt(APP_ORIGIN), tracker.countAt(`nym ${APP_ORIGIN}`)]).toEqual([1, 1])
    tunnelled.emit('destroyed')
    expect([tracker.countAt(APP_ORIGIN), tracker.countAt(`nym ${APP_ORIGIN}`)]).toEqual([1, 0])
  })

  it.each([
    ['a load that failed before its page showed', true, 0],
    ['a page that showed and then lost its connection', false, 1]
  ])('counts after %s', (_name, provisional, left) => {
    const app = fakeApp()
    const tracker = createPageTracker()
    watchPages(asApp(app), tracker)
    let url = `${APP_ORIGIN}/a`
    const page = Object.assign(fakeWindowContents(), { getURL: () => url })
    app.emit('web-contents-created', {}, page)
    page.emit('did-navigate', {}, url)

    url = `${OTHER_ORIGIN}/`
    if (provisional) page.emit('did-fail-provisional-load', {}, -105, '', url, true)
    else url = `${APP_ORIGIN}/a`
    page.emit('did-fail-load', {}, -105, '', url, true)

    expect(tracker.countAt(APP_ORIGIN)).toBe(left)
  })

  it('keeps counting a page whose next load was cancelled or committed no error page', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    watchPages(asApp(app), tracker)
    const page = Object.assign(fakeWindowContents(), { getURL: () => `${APP_ORIGIN}/a` })
    app.emit('web-contents-created', {}, page)
    page.emit('did-navigate', {}, `${APP_ORIGIN}/a`)

    page.emit('did-fail-provisional-load', {}, -3, '', `${APP_ORIGIN}/a`, true)
    page.emit('did-fail-load', {}, -3, '', `${APP_ORIGIN}/a`, true)
    page.emit('did-fail-provisional-load', {}, -105, '', `${OTHER_ORIGIN}/`, true)
    page.emit('did-fail-load', {}, -105, '', `${OTHER_ORIGIN}/`, true)

    expect(tracker.countAt(APP_ORIGIN)).toBe(1)
  })
})

describe('a page whose work leaves another way than the one it was counted under', () => {
  it('is counted under the way it connects by, so what is watched is what counts it, and it ends with the page', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    const countAs = watchPages(asApp(app), tracker)
    const page = fakeWindowContents()
    app.emit('web-contents-created', {}, page)
    page.emit('did-navigate', {}, `${APP_ORIGIN}/a`)

    countAs(page as never, APP_ORIGIN, 'nym')
    const key = pagesKey(APP_ORIGIN, 'nym')
    expect([tracker.countAt(APP_ORIGIN), tracker.countAt(key)]).toEqual([0, 1])
    const onEmpty = vi.fn()
    tracker.onceEmpty(key, onEmpty)
    countAs(page as never, APP_ORIGIN, 'nym')
    expect(onEmpty).not.toHaveBeenCalled()
    page.emit('destroyed')
    expect(onEmpty).toHaveBeenCalledOnce()
  })

  it('leaves a page of another origin, and one that is not counted, as they are', () => {
    const app = fakeApp()
    const tracker = createPageTracker()
    const countAs = watchPages(asApp(app), tracker)
    const page = fakeWindowContents()
    app.emit('web-contents-created', {}, page)
    countAs(page as never, APP_ORIGIN, 'nym')
    page.emit('did-navigate', {}, `${OTHER_ORIGIN}/a`)
    countAs(page as never, APP_ORIGIN, 'nym')
    expect([tracker.countAt(OTHER_ORIGIN), tracker.countAt(pagesKey(APP_ORIGIN, 'nym'))]).toEqual([1, 0])
  })
})
