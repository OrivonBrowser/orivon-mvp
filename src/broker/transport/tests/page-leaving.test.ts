// The document a call came from, as the broker sees it end: replaced by another document of the tab, the tab's process gone, the tab closed. A
// same-document navigation is none of these. No timer is armed for any of it.
import { getMaxListeners } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { documentOf } from '../page-leaving.js'
import { leavingPage } from './page-sender.js'

const ORIGIN = 'https://app.example'

describe('documentOf', () => {
  it('is one document for as long as the page stays, and a call made in it is not ended', () => {
    const page = leavingPage(ORIGIN)
    const first = documentOf(page.tab)
    expect(documentOf(page.tab)).toBe(first)
    expect(first.signal.aborted).toBe(false)
  })

  it('ends when the tab commits another document, a reload included, and the next call is of a new document', () => {
    const page = leavingPage(ORIGIN)
    const before = documentOf(page.tab)
    page.navigate()
    expect(before.signal.aborted).toBe(true)
    const after = documentOf(page.tab)
    expect(after).not.toBe(before)
    expect(after.signal.aborted).toBe(false)
    page.navigate()
    expect(after.signal.aborted).toBe(true)
  })

  it('ends when a load that failed puts an error page in the place of the page', () => {
    const page = leavingPage(ORIGIN)
    const held = documentOf(page.tab)
    page.failLoad('https://gone.example/', -105, true)
    expect(held.signal.aborted).toBe(true)
    expect(documentOf(page.tab).signal.aborted).toBe(false)
  })

  it('ends nothing for a load that was stopped, or one that failed and left the page where it was', () => {
    const page = leavingPage(ORIGIN)
    const held = documentOf(page.tab)
    page.failLoad(`${ORIGIN}/index.html`, -3, false)
    page.failLoad('https://gone.example/', -105, false)
    page.tab.emit('did-fail-provisional-load', {}, -105, '', `${ORIGIN}/index.html`, false)
    expect(held.signal.aborted).toBe(false)
  })

  it('ends nothing for a hash change or a history push, which keep the document', () => {
    const page = leavingPage(ORIGIN)
    const held = documentOf(page.tab)
    page.navigateInPage()
    expect(held.signal.aborted).toBe(false)
    expect(documentOf(page.tab)).toBe(held)
  })

  it('ends when the process of the page is gone, though the tab stays', () => {
    const page = leavingPage(ORIGIN)
    const held = documentOf(page.tab)
    page.crash()
    expect(held.signal.aborted).toBe(true)
    expect(documentOf(page.tab).signal.aborted).toBe(false)
  })

  it('ends when the tab is closed, and a call that reaches a closed tab is ended before it starts', () => {
    const page = leavingPage(ORIGIN)
    const held = documentOf(page.tab)
    page.close()
    expect(held.signal.aborted).toBe(true)
    expect(documentOf(page.tab).signal.aborted).toBe(true)
  })

  it('listens once to a tab however many calls it makes, and lets go of it when the tab goes', () => {
    const page = leavingPage(ORIGIN)
    for (let each = 0; each < 40; each += 1) documentOf(page.tab)
    expect(page.tab.listenerCount('did-navigate')).toBe(1)
    expect(page.tab.listenerCount('render-process-gone')).toBe(1)
    expect(page.tab.listenerCount('destroyed')).toBe(1)
    expect(page.tab.listenerCount('did-fail-provisional-load')).toBe(1)
    page.navigate()
    for (let each = 0; each < 40; each += 1) documentOf(page.tab)
    expect(page.tab.listenerCount('did-navigate')).toBe(1)
    page.close()
    expect(page.tab.listenerCount('did-navigate')).toBe(0)
    expect(page.tab.listenerCount('render-process-gone')).toBe(0)
    expect(page.tab.listenerCount('destroyed')).toBe(0)
    expect(page.tab.listenerCount('did-fail-provisional-load')).toBe(0)
  })

  it('lets many calls wait on one document without the runtime warning of a leak', () => {
    const page = leavingPage(ORIGIN)
    const held = documentOf(page.tab)
    expect(getMaxListeners(held.signal)).toBeGreaterThan(1_000)
  })

  it('arms no timer, whatever the page does', () => {
    vi.useFakeTimers()
    try {
      const page = leavingPage(ORIGIN)
      documentOf(page.tab)
      page.navigate()
      documentOf(page.tab)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('never ends a sender it cannot hear, and is one document for it', () => {
    const silent = { mainFrame: null, isDestroyed: () => false }
    const held = documentOf(silent)
    expect(held.signal.aborted).toBe(false)
    expect(documentOf(silent)).toBe(held)
  })
})
