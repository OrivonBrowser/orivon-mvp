import { describe, expect, it } from 'vitest'
import type { TabState } from '../../../main/shell/tab-types.js'
import { hasSite } from '../context.js'

const tab = (over: Partial<TabState> = {}): TabState => ({ isNewTab: false, isInternal: false, ...over }) as TabState

describe('hasSite', () => {
  it('is true for a tab showing a site', () => { expect(hasSite(tab())).toBe(true) })

  it('is false for the new tab, the shell\'s own pages, and a blank page a page writes into', () => {
    expect(hasSite(tab({ isNewTab: true }))).toBe(false)
    expect(hasSite(tab({ isInternal: true }))).toBe(false)
    expect(hasSite(tab({ blankPage: true }))).toBe(false)
    expect(hasSite(undefined)).toBe(false)
  })
})
