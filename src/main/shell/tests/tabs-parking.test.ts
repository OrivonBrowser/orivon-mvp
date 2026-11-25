import { beforeEach, describe, expect, it, vi } from 'vitest'
import { partitionFor } from '../../../broker/grants/origin-hash.js'
import type { SubsystemContext } from '../../registry.js'
import {
  additionalArgumentsOf, ctxWithRegisteredOrigins, createdViews, electronMock, fakeContentView, makeNewManager, partitionOf,
  resetFakes, served, serveMock, withStubbedFaviconFetch
} from './tabs.test-helpers.js'
import type { RecordedView } from './tabs.test-helpers.js'
import { openWebContent } from '../../startup/web-ready.js'

// Web pages may load: tab-open-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

vi.mock('electron', () => electronMock())
vi.mock('../../browsing/favicon-fetch.js', async (importOriginal) => withStubbedFaviconFetch(await importOriginal<typeof import('../../browsing/favicon-fetch.js')>()))
vi.mock('../../../loader/electron/serve.js', () => serveMock())

const { TabManager } = await import('../tabs.js')
const newManager = makeNewManager(TabManager)

beforeEach(resetFakes)

// A page's sessionStorage lives in its view, so a tab that left an app and
// came back in a fresh view found it empty: an OIDC login keeps its state
// there across the trip to the provider, and could never complete. The
// did-navigate events below are that trip's shape: the app sends the tab to
// the provider, and the provider sends it back.
describe('TabManager -- a tab coming back to an app it left gets the app\'s own view back', () => {
  const APP = 'https://app.example'
  const APP_PARTITION = partitionFor(APP)

  /** An app tab that has left for the provider: [0] is the app's kept view, [1] the provider's. */
  function leftForProvider (ctx = ctxWithRegisteredOrigins(APP)): { manager: InstanceType<typeof TabManager>, id: string, app: RecordedView, provider: RecordedView } {
    const manager = newManager(ctx)
    const id = manager.createTab(`${APP}/start`)
    const app = createdViews[0] as RecordedView
    app.webContents.emit('did-navigate', {}, 'https://idp.example/authorize')
    return { manager, id, app, provider: createdViews[1] as RecordedView }
  }

  it('keeps the app\'s view when the tab leaves it, emptied and off the window', () => {
    const { manager, app, provider } = leftForProvider()

    expect(app.webContents.close).not.toHaveBeenCalled()
    expect(app.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
    expect(fakeContentView.removeChildView).toHaveBeenCalledWith(app)
    expect(manager.activeWebContents()).toBe(provider.webContents)
    expect(partitionOf(provider)).toBeUndefined()
  })

  it('keeps it for a typed navigation away too', () => {
    const manager = newManager(ctxWithRegisteredOrigins(APP))
    const id = manager.createTab(`${APP}/`)
    manager.navigate(id, 'https://news.example/')

    const app = createdViews[0] as RecordedView
    expect(app.webContents.close).not.toHaveBeenCalled()
    expect(app.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
  })

  it('shows the kept view again when the provider sends the tab back, and keeps the provider\'s', () => {
    const { manager, app, provider } = leftForProvider()

    provider.webContents.emit('did-navigate', {}, `${APP}/callback?code=1`)

    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(app.webContents)
    expect(app.webContents.loadURL).toHaveBeenLastCalledWith(`${APP}/callback?code=1`)
    expect(fakeContentView.addChildView).toHaveBeenLastCalledWith(app)
    expect(provider.webContents.close).not.toHaveBeenCalled()
    expect(provider.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
    expect(manager.getState().tabs).toHaveLength(1)
  })

  it('keeps each app\'s view apart when a tab moves between two apps', () => {
    const manager = newManager(ctxWithRegisteredOrigins('https://a.example', 'https://b.example'))
    const id = manager.createTab('https://a.example/')
    manager.navigate(id, 'https://b.example/')
    manager.navigate(id, 'https://a.example/back')

    const [a, b] = createdViews as [RecordedView, RecordedView]
    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(a.webContents)
    expect(b.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
    expect(b.webContents.close).not.toHaveBeenCalled()
  })

  it('leaves the app\'s view holding only the page it came back to, and keeps the pages before it as the tab\'s Back', () => {
    const { manager, app, provider } = leftForProvider()
    provider.webContents.navigationHistory.entries = [`${APP}/start`, 'https://idp.example/authorize']
    provider.webContents.navigationHistory.active = 1
    provider.webContents.emit('did-navigate', {}, `${APP}/callback`)

    const history = app.webContents.navigationHistory
    // The blank page the view was parked on can commit after the tab is back: it is not the page it came back for.
    history.entries = [`${APP}/start`, 'https://idp.example/authorize', 'about:blank']
    history.active = 2
    app.webContents.emit('did-navigate', {}, 'about:blank')
    expect(history.entries).toHaveLength(3)

    history.entries = [`${APP}/start`, 'https://idp.example/authorize', 'about:blank', `${APP}/callback`]
    history.active = 3
    app.webContents.emit('did-navigate', {}, `${APP}/callback`)

    expect(history.entries).toEqual([`${APP}/callback`])
    expect(history.active).toBe(0)
    expect(manager.getState().tabs[0]?.canGoBack).toBe(true)
  })

  it('acts for the tab again once it is back: leaving a second time swaps as the first did, to the provider\'s kept view', () => {
    const { manager, app, provider } = leftForProvider()
    provider.webContents.emit('did-navigate', {}, `${APP}/callback`)

    app.webContents.emit('did-navigate', {}, 'https://idp.example/logout')

    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(provider.webContents)
    expect(app.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
  })

  it('ignores the kept view\'s own events while the tab is away', () => {
    const { manager, id, app, provider } = leftForProvider()
    const unload = { preventDefault: vi.fn() }

    app.webContents.emit('did-navigate', {}, `${APP}/elsewhere`)
    app.webContents.emit('will-prevent-unload', unload)
    app.webContents.emit('destroyed')

    expect(createdViews).toHaveLength(2)
    expect(manager.activeWebContents()).toBe(provider.webContents)
    expect(manager.getState().tabs.map((t) => t.id)).toEqual([id])
    // Emptying a kept page is not the person leaving it: nobody is asked.
    expect(unload.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('builds a fresh view instead when the kept one no longer matches its origin\'s app-tab flag', () => {
    // The partition must stay CONSTANT across the whole test (cache-served,
    // from the start) while REGISTRATION alone flips mid-test -- that split
    // is the scenario this test is about, so it cannot use
    // ctxWithRegisteredOrigins, which ties both to the same origin set.
    served.add(APP)
    const registered = new Set<string>()
    const ctx = {
      broker: { app: { isRegisteredSync: (o: string) => registered.has(o) }, dropOrigin: async () => {}, endVisit: async () => {} }
    } as unknown as SubsystemContext
    const { manager, app, provider } = leftForProvider(ctx)
    registered.add(APP)

    provider.webContents.emit('did-navigate', {}, `${APP}/callback`)

    const fresh = createdViews[2] as RecordedView
    expect(createdViews).toHaveLength(3)
    expect(app.webContents.close).toHaveBeenCalledTimes(1)
    expect(partitionOf(fresh)).toBe(APP_PARTITION)
    expect(additionalArgumentsOf(fresh)).toEqual(['--orivon-app-tab'])
    expect(manager.activeWebContents()).toBe(fresh.webContents)
  })

  it('closes the kept views when the tab closes', () => {
    const { manager, id, app, provider } = leftForProvider()

    manager.closeTab(id)

    expect(app.webContents.close).toHaveBeenCalledTimes(1)
    expect(provider.webContents.close).toHaveBeenCalledTimes(1)
  })

  it('closes the kept views when the tab\'s own view dies', () => {
    const { manager, app, provider } = leftForProvider()

    provider.webContents.emit('destroyed')

    expect(manager.getState().tabs).toHaveLength(0)
    expect(app.webContents.close).toHaveBeenCalledTimes(1)
  })
})
