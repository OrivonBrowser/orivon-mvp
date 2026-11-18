import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadFailed, watchLoadFailure } from '../load-failure.js'

afterEach(() => { vi.restoreAllMocks() })

function watched () {
  const contents = new EventEmitter()
  const changed = vi.fn()
  watchLoadFailure(contents as unknown as WebContents, changed)
  const wc = contents as unknown as WebContents
  return {
    wc, changed,
    start: (over: Record<string, unknown> = {}) => contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, ...over }),
    /** A load that failed before its page showed: Electron emits both events, in this order, for the error page it commits. */
    fail: (code = -105, isMainFrame = true) => {
      contents.emit('did-fail-provisional-load', {}, code, 'ERR', 'https://down.example/', isMainFrame, 1, 1)
      if (code !== -3) contents.emit('did-fail-load', {}, code, 'ERR', 'https://down.example/', isMainFrame, 1, 1)
    },
    /** A page that showed and then lost its connection: `did-fail-load` alone. */
    cut: () => contents.emit('did-fail-load', {}, -354, '', 'https://ok.example/', true, 1, 1),
    navigated: () => contents.emit('did-navigate', {}, 'https://ok.example/')
  }
}

describe('loadFailed', () => {
  it('is false for a page nobody has watched, and for one that has not failed', () => {
    expect(loadFailed(undefined)).toBe(false)
    expect(loadFailed({} as WebContents)).toBe(false)
    const { wc, start, navigated } = watched()
    start()
    navigated()
    expect(loadFailed(wc)).toBe(false)
  })

  it('is true once a main-frame load fails, and the page is told', () => {
    const { wc, start, fail, changed } = watched()
    start()
    fail()
    expect(loadFailed(wc)).toBe(true)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('ignores a cancelled navigation and a failure in a frame inside the page', () => {
    const { wc, start, fail } = watched()
    start()
    fail(-3)
    fail(-105, false)
    expect(loadFailed(wc)).toBe(false)
  })

  it('stays true through the error page being announced as a navigation, and while the next one is only starting', () => {
    const { wc, start, fail, navigated } = watched()
    start()
    fail()
    navigated()
    expect(loadFailed(wc)).toBe(true)
    start()
    expect(loadFailed(wc)).toBe(true)
  })

  it('clears when a later navigation commits, and a same-document one is no navigation of its own', () => {
    const { wc, start, fail, navigated, changed } = watched()
    start()
    fail()
    start({ isSameDocument: true })
    navigated()
    expect(loadFailed(wc)).toBe(true)
    start()
    navigated()
    expect(loadFailed(wc)).toBe(false)
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('stays false for a page that showed and then lost its connection before the rest of it arrived', () => {
    const { wc, start, navigated, cut, changed } = watched()
    start()
    navigated()
    cut()
    expect(loadFailed(wc)).toBe(false)
    expect(changed).not.toHaveBeenCalled()
  })

  it('stays true when the next navigation fails as well', () => {
    const { wc, start, fail, navigated } = watched()
    start()
    fail()
    start()
    fail()
    navigated()
    expect(loadFailed(wc)).toBe(true)
  })
})

describe('the log line of a failed load', () => {
  it('is one line per main-frame failure, with the origin only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const contents = new EventEmitter()
    watchLoadFailure(contents as unknown as WebContents, () => {})

    contents.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://down.example/inbox?token=s3cret', true, 1, 1)

    expect(warn.mock.calls).toEqual([['[orivon][load] ERR_NAME_NOT_RESOLVED (-105) for https://down.example']])
  })

  it('names no address for a page in a private window, whose records go when it closes', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const contents = new EventEmitter()
    watchLoadFailure(contents as unknown as WebContents, () => {}, () => true)

    contents.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://down.example/inbox', true, 1, 1)

    expect(warn.mock.calls).toEqual([['[orivon][load] ERR_NAME_NOT_RESOLVED (-105) for (private window)']])
  })

  it('is none for a cancelled navigation or a failure in a frame inside the page', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const contents = new EventEmitter()
    watchLoadFailure(contents as unknown as WebContents, () => {})

    contents.emit('did-fail-provisional-load', {}, -3, 'ERR_ABORTED', 'https://a.example/', true, 1, 1)
    contents.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://ad.example/', false, 1, 1)

    expect(warn).not.toHaveBeenCalled()
  })
})
