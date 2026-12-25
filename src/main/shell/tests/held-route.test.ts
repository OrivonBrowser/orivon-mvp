import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLeavingRoutes } from '../../route/leaving-routes.js'
import type { LeavingRoutes } from '../../route/leaving-routes.js'
import { heldBy, holdsRoute, routeForOpened } from '../held-route.js'
import { openFromActiveTab, openFromTab } from '../open-from-browser.js'
import { partitionChangedByPage } from '../tab-partition.js'

const SITE = 'https://routed.example'
const PROFILE = 'persist:tunnel-profile'

afterEach(() => { setLeavingRoutes(undefined) })

function routes (): void {
  setLeavingRoutes({ world: { isRouted: (origin: string) => origin === SITE, isInstalledApp: () => false, routedOriginOf: () => undefined, servedOrigin: () => undefined } } as unknown as LeavingRoutes)
}

describe('the session a tab is held in', () => {
  it('is the one a routed page opens a popup into, and stays so for what the popup opens', () => {
    routes()
    const route = { origin: SITE, partition: PROFILE }
    expect(routeForOpened({ partition: PROFILE }, `${SITE}/page`)).toEqual(route)
    const popup = { partition: PROFILE, heldRoute: route }
    expect(holdsRoute(popup)).toBe(true)
    expect(heldBy(popup)).toBe(SITE)
    expect(routeForOpened(popup, 'about:blank')).toEqual(route)
  })

  it('is none for a popup of a page that is not routed, or in the shared session', () => {
    routes()
    expect(routeForOpened({ partition: PROFILE }, 'https://news.example/')).toBeUndefined()
    expect(routeForOpened({ partition: undefined }, `${SITE}/page`)).toBeUndefined()
  })

  it('ends when the person takes the tab to a view of another session', () => {
    const moved = { partition: 'persist:direct-profile', heldRoute: { origin: SITE, partition: PROFILE } }
    expect(holdsRoute(moved)).toBe(false)
    expect(heldBy(moved)).toBeUndefined()
  })

  it('is kept when the held page goes on to another website, its opener cut or not', () => {
    expect(partitionChangedByPage('https://elsewhere.example/', PROFILE, undefined, true)).toBeUndefined()
  })
})

describe('a tab the browser opens from a website open through an app\'s tunnel', () => {
  const TEMPORARY = 'orivon-route-tab-1'
  const source = { partition: TEMPORARY } as never
  const tabs = () => ({ createTab: vi.fn(() => 'new'), openBlobTab: vi.fn(() => 'kept'), activeTunnelChoice: () => undefined, getState: () => ({ activeTabId: 't1' }) as never, record: () => source })

  it('stays in that session: a duplicate or a link of its menu never leaves directly', () => {
    const made = tabs()
    expect(openFromTab(made, source, 'https://news.example/a')).toBe('kept')
    expect(made.openBlobTab).toHaveBeenCalledWith('https://news.example/a', TEMPORARY, true, undefined, undefined, { origin: '', partition: TEMPORARY })
    expect(openFromActiveTab(made, 'https://news.example/b')).toBe('kept')
    expect(made.createTab).not.toHaveBeenCalled()
  })

  it('leaves the tab of any other page to be made as before', () => {
    const made = tabs()
    openFromTab(made, { partition: undefined, tunnelChoice: 'nym' } as never, 'https://news.example/a')
    expect(made.createTab).toHaveBeenCalledWith('https://news.example/a', true, undefined, 'nym')
    expect(made.openBlobTab).not.toHaveBeenCalled()
  })
})
