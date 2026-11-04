import { describe, expect, it, vi } from 'vitest'

// The hidden pages are the child hosts the pool built; a plain object stands for one here, and the module's own imports are not loaded.
vi.mock('electron', () => ({}))
vi.mock('../../children/child-host.js', () => ({ isChildHostFor: (contents: { forOrigin?: string }, origin: string) => contents.forOrigin === origin }))
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation: vi.fn() }))

const { inSiteTabOf } = await import('../hidden-page-wiring.js')
const { createSubsystemContext, publishOpenTabs, publishWindowForSender } = await import('../../registry.js')
const { markWidgetPage } = await import('../../dashboard/widget-pages.js')

import type { App, BaseWindow, WebContents } from 'electron'

const ORIGIN = 'https://app.eth'
const fakeApp = {} as unknown as App
const child = { forOrigin: ORIGIN }
const frontTab = { isDestroyed: () => false, mainFrame: { url: `${ORIGIN}/` } }
const callerOf = (contents: object) => ({ window: () => undefined, stillOn: () => true, contents: () => contents })

function ctxWith (tabs: readonly object[] | undefined) {
  const ctx = createSubsystemContext(fakeApp)
  if (tabs !== undefined) {
    publishOpenTabs(ctx, { on: () => tabs as WebContents[], origins: () => [], open: () => {} })
    publishWindowForSender(ctx, (sender) => (sender as unknown) === frontTab ? ('the window' as unknown as BaseWindow) : undefined)
  }
  return ctx
}

describe('inSiteTabOf', () => {
  it('draws a forked child\'s question in the site\'s tab in front of the others, in that tab\'s window', () => {
    const behind = { isDestroyed: () => false, mainFrame: null }
    const caller = inSiteTabOf(ctxWith([frontTab, behind]))(ORIGIN, callerOf(child))
    expect(caller?.contents?.()).toBe(frontTab)
    expect(caller?.id).toBe(frontTab)
    expect(caller?.window()).toBe('the window')
  })

  it('has no tab for it when the site has none open, or the shell is not built yet', () => {
    expect(inSiteTabOf(ctxWith([]))(ORIGIN, callerOf(child))).toBeUndefined()
    expect(inSiteTabOf(ctxWith(undefined))(ORIGIN, callerOf(child))).toBeUndefined()
  })

  it('leaves a caller that is no child host as it is', () => {
    const page = callerOf(frontTab)
    expect(inSiteTabOf(ctxWith([frontTab]))(ORIGIN, page)).toBe(page)
    const otherSitesChild = callerOf({ forOrigin: 'https://other.eth' })
    expect(inSiteTabOf(ctxWith([frontTab]))(ORIGIN, otherSitesChild)).toBe(otherSitesChild)
  })

  it('refuses a widget\'s page, which is no tab, even when its site has one open: the question would be drawn over a tab that is not its own', () => {
    const widget = { forOrigin: undefined, isDestroyed: () => false }
    markWidgetPage(widget)
    expect(inSiteTabOf(ctxWith([frontTab]))(ORIGIN, callerOf(widget))).toBeUndefined()
    expect(inSiteTabOf(ctxWith(undefined))(ORIGIN, callerOf(widget))).toBeUndefined()
    expect(inSiteTabOf(ctxWith([frontTab]))(ORIGIN, callerOf(frontTab))?.contents?.()).toBe(frontTab)
  })
})
