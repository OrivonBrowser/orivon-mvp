import { describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { buildTabState } from '../tab-state.js'

const SEARCH = 'https://explore.example.eth/#/search?q=free+speech'
const HELD = 'https://held.example/page'

const contents = (url: string, loading: boolean): never => ({
  getURL: () => url,
  getTitle: () => 'The page held',
  isDestroyed: () => false,
  isLoading: () => loading,
  navigationHistory: { canGoBack: () => false, canGoForward: () => false },
  isCurrentlyAudible: () => false
}) as never

const env = { dashboardUrl: 'file:///newtab/index.html', partnerOf: () => null }
const record = (typedSearch?: string): never => ({ isDashboardTab: false, internalPage: null, ...(typedSearch === undefined ? {} : { typedSearch }) }) as never

describe('a tab whose typed search is loading', () => {
  it('shows the search\'s address and host, and claims nothing of it', () => {
    const state = buildTabState('a', record(SEARCH), contents(HELD, true), env)
    expect(state.displayUrl).toBe(BUILTIN_ADDRESSES.displayUrl(SEARCH))
    expect(state.title).toBe('explore.example.eth')
    expect(state.addressPending).toBe(true)
    expect(state.connection).toBe('none')
    expect(state.isNewTab).toBe(false)
    expect(state.url).toBe(HELD)
  })

  it('shows the page it holds once the view is not loading, so a search that never began leaves no address behind', () => {
    const state = buildTabState('a', record(SEARCH), contents(HELD, false), env)
    expect(state.displayUrl).toBe(BUILTIN_ADDRESSES.displayUrl(HELD))
    expect(state.title).toBe('The page held')
    expect(state.addressPending).toBeUndefined()
  })

  it('shows the page it holds when no search was typed', () => {
    const state = buildTabState('a', record(), contents(HELD, true), env)
    expect(state.displayUrl).toBe(BUILTIN_ADDRESSES.displayUrl(HELD))
    expect(state.addressPending).toBeUndefined()
  })

  it('shows nothing for an address that is no website\'s', () => {
    const state = buildTabState('a', record('javascript:alert(1)'), contents(HELD, true), env)
    expect(state.displayUrl).toBe(BUILTIN_ADDRESSES.displayUrl(HELD))
    expect(state.addressPending).toBeUndefined()
  })
})
