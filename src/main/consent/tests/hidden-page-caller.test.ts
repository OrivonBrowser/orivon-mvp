import { describe, expect, it, vi } from 'vitest'
import { inSiteTab } from '../hidden-page-caller.js'
import type { HiddenPages } from '../hidden-page-caller.js'

const ORIGIN = 'https://app.eth'
interface Caller { readonly name: string, readonly contents?: () => unknown }
const child: Caller = { name: 'forked child', contents: () => 'child contents' }
const page: Caller = { name: 'the app\'s own page', contents: () => 'page contents' }
const appTab: Caller = { name: 'the app\'s tab', contents: () => 'tab contents' }

const pages = (open: Caller | undefined): HiddenPages<Caller> => ({
  isHidden: (contents, origin) => contents === 'child contents' && origin === ORIGIN,
  tabCaller: vi.fn(() => open)
})

describe('inSiteTab', () => {
  it('puts a question of a hidden page in the tab of the site it runs for', () => {
    const deps = pages(appTab)
    expect(inSiteTab(deps)(ORIGIN, child)).toBe(appTab)
    expect(deps.tabCaller).toHaveBeenCalledWith(ORIGIN)
  })

  it('has no tab to put it in when the site has none open', () => {
    expect(inSiteTab(pages(undefined))(ORIGIN, child)).toBeUndefined()
  })

  it('leaves a page the person can see as it is, and asks nothing about tabs for it', () => {
    const deps = pages(appTab)
    expect(inSiteTab(deps)(ORIGIN, page)).toBe(page)
    expect(deps.tabCaller).not.toHaveBeenCalled()
  })

  it('leaves a hidden page of another site as it is: the check names the site it runs for', () => {
    expect(inSiteTab(pages(appTab))('https://other.eth', child)).toBe(child)
  })

  it('leaves a caller with no tab known as it is', () => {
    const none: Caller = { name: 'no contents' }
    expect(inSiteTab(pages(appTab))(ORIGIN, none)).toBe(none)
  })
})
