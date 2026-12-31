import { describe, expect, it, vi } from 'vitest'
import { runChromeAction } from '../../shell/chrome-actions.js'
import type { ChromeActionContext } from '../../shell/chrome-actions.js'

// No engine is open and web pages may not load yet: a package that brings one is still being added.
vi.mock('../../browsing/search-current.js', () => ({ currentDefault: () => undefined, resolveCurrent: () => ({ url: undefined, byKeyword: false }) }))
vi.mock('../../startup/web-ready.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../../startup/web-ready.js')>(), isWebContentReady: () => false }))
vi.mock('../suggest-net.js', () => ({ suggestFetchFor: vi.fn(() => vi.fn()) }))
await import('../omnibox-actions.js')

function setup () {
  const manager = {
    getState: () => ({ tabs: [], activeTabId: 't1' }), ids: () => [], hasRoom: () => true,
    navigate: vi.fn(), createTab: vi.fn(() => 't2'), openInternal: vi.fn(), activeWebContents: () => undefined, activeTunnelChoice: () => undefined
  }
  const window = { overlays: { isOpen: () => false, show: vi.fn(), close: vi.fn(), send: vi.fn() }, tabs: manager, window: { isDestroyed: () => false }, chrome: { webContents: { isDestroyed: () => false, send: vi.fn() } } }
  const services = { isPrivate: false, windows: { all: () => [] }, history: { suggest: () => [], faviconsFor: () => ({}), markTyped: vi.fn() }, bookmarks: { getAll: () => [] }, ownNames: { all: () => [] }, settings: { get: () => '' } }
  const ctx = { window, services } as unknown as ChromeActionContext
  runChromeAction('omnibox.query', { text: 'two words', typing: false, anchor: { x: 0, y: 0, width: 100, height: 30 } }, ctx)
  return { manager, pick: (disposition: string) => runChromeAction('omnibox.pick', { index: 0, disposition }, ctx) }
}

describe('a search typed while no engine can be read yet', () => {
  it('goes to the tab\'s own navigation on Enter, which waits for web pages', () => {
    const { manager, pick } = setup()
    pick('current')
    expect(manager.navigate).toHaveBeenCalledWith('t1', 'two words')
  })

  it.each([['tab', true], ['background', false]])('opens an empty tab and navigates it to the typed text for %s', (disposition, active) => {
    const { manager, pick } = setup()
    pick(disposition)
    expect(manager.createTab).toHaveBeenCalledWith(undefined, active, undefined, undefined)
    expect(manager.navigate).toHaveBeenCalledWith('t2', 'two words')
  })
})
