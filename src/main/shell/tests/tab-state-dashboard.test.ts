import { describe, expect, it } from 'vitest'
import { buildTabState } from '../tab-state.js'

const BUILTIN = 'file:///newtab/index.html'
const INTEGRATION = 'https://dash.eth/home.html'

const contents = (url: string): never => ({
  getURL: () => url,
  getTitle: () => '',
  isLoading: () => false,
  navigationHistory: { canGoBack: () => false, canGoForward: () => false },
  isCurrentlyAudible: () => false
}) as never

const env = { dashboardUrl: BUILTIN, partnerOf: () => null }

describe('a dashboard tab in the tab state', () => {
  it('is a new tab while it shows the page of an integration dashboard', () => {
    const record = { isDashboardTab: true, dashboardUrl: INTEGRATION, internalPage: null } as never
    expect(buildTabState('a', record, contents(INTEGRATION), env).isNewTab).toBe(true)
  })

  it('is no longer one once it shows another address', () => {
    const record = { isDashboardTab: true, dashboardUrl: INTEGRATION, internalPage: null } as never
    expect(buildTabState('a', record, contents('https://example.com/'), env).isNewTab).toBe(false)
  })

  it('is a new tab on Orivon\'s own dashboard address when no integration is set', () => {
    const record = { isDashboardTab: true, internalPage: null } as never
    expect(buildTabState('a', record, contents(BUILTIN), env).isNewTab).toBe(true)
  })
})
