import { describe, expect, it } from 'vitest'
import { hasSite } from '../context.js'
import type { TabState } from '../../../main/shell/tabs.js'

const tab = (extra: Partial<TabState> = {}): TabState => ({ id: 'a', url: 'https://a.example/', displayUrl: 'a.example/', isNewTab: false, isInternal: false, ...extra }) as TabState

describe('a tab that is showing a site', () => {
  it('is one that holds an address of its own', () => {
    expect(hasSite(tab())).toBe(true)
  })

  it('is not the new-tab page, one of the shell\'s pages, a blank page a page writes into, or no tab', () => {
    expect(hasSite(tab({ isNewTab: true }))).toBe(false)
    expect(hasSite(tab({ isInternal: true }))).toBe(false)
    expect(hasSite(tab({ blankPage: true }))).toBe(false)
    expect(hasSite(undefined)).toBe(false)
  })

  it('is not a tab whose bar names the address a typed search is loading, since nothing of it is checked yet', () => {
    expect(hasSite(tab({ addressPending: true }))).toBe(false)
  })
})
