import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { CHROME_ACTIONS, runChromeAction } from '../../shell/chrome-actions.js'
import type { ChromeActionContext } from '../../shell/chrome-actions.js'
import { createOmniboxOverlay } from '../omnibox-overlay.js'
import { SHELL_EVENT_CHANNEL } from '../../channels.js'
import { provideVerifierAccess } from '../../verifier/verifier-access.js'
import { suggestFetchFor } from '../suggest-net.js'
import { useEngineSource } from '../../browsing/search-engines.js'
import { SHIPPED_WEB2 } from '../../browsing/tests/shipped-engines.js'
import { profilePartitionFor } from '../../route/site-partition.js'
import { setSiteRoutes } from '../../route/site-routes.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

vi.mock('../suggest-net.js', () => ({ suggestFetchFor: vi.fn(() => vi.fn()) }))

afterEach(() => { setSiteRoutes(undefined) })

interface FakeTab { id: string, url: string, displayUrl: string, title: string, favicon: null, isNewTab: boolean }

const tab = (id: string, url: string, title: string, isNewTab = false): FakeTab => ({ id, url, displayUrl: url, title, favicon: null, isNewTab })

function fakeWindow (tabs: FakeTab[], activeTabId: string | null) {
  const overlays = { open: false, show: vi.fn(() => { overlays.open = true }), close: vi.fn(() => { overlays.open = false }), send: vi.fn(), isOpen: () => overlays.open }
  const sent: unknown[] = []
  const manager = {
    getState: () => ({ tabs, activeTabId }),
    ids: () => tabs.map((entry) => entry.id),
    navigate: vi.fn(), createTab: vi.fn(), openLocalFile: vi.fn(() => Promise.resolve('f1')), openInternal: vi.fn(), activateTab: vi.fn(), closeTab: vi.fn(),
    activeWebContents: () => ({ focus: vi.fn(), getURL: () => '' }),
    activeTunnelChoice: (): string | undefined => undefined,
    openTrusted: vi.fn(() => ['v1', {}]), moveTab: vi.fn(), record: (): { tunnelChoice?: string } | undefined => undefined
  }
  return {
    overlays, sent, manager,
    entry: {
      window: { isDestroyed: () => false, show: vi.fn(), focus: vi.fn() },
      chrome: { webContents: { isDestroyed: () => false, send: (channel: string, payload: unknown) => { sent.push([channel, payload]) } } },
      tabs: manager,
      overlays
    }
  }
}

function setup (options: { history?: Array<{ url: string, title: string }>, bookmarks?: Array<{ url: string, title: string }>, ownNames?: Array<{ name: string, written: string, opens: string }>, other?: ReturnType<typeof fakeWindow> } = {}) {
  const here = fakeWindow([tab('t1', 'https://here.test/', 'Here'), tab('t2', 'about:blank', 'New tab', true)], 't2')
  const all = [here, ...(options.other === undefined ? [] : [options.other])]
  const markTyped = vi.fn()
  const services = {
    isPrivate: false,
    windows: { all: () => all.map((entry) => entry.entry) },
    history: {
      suggest: (text: string) => (options.history ?? []).filter((page) => page.url.includes(text)).map((page) => ({ ...page, visitCount: 3, typedCount: 0, lastVisit: Date.now() })),
      faviconsFor: () => ({}), markTyped
    },
    bookmarks: { getAll: () => (options.bookmarks ?? []).map((bookmark) => ({ ...bookmark, favicon: null })) },
    searchEngines: { all: () => [] },
    ownNames: { all: () => (options.ownNames ?? []).map((entry, index) => ({ id: String(index), ...entry })) },
    settings: { get: (key: string) => key === 'search.engine' ? 'duckduckgo' : key === 'search.mode' ? 'web2' : key === 'addressBar.autocomplete' ? true : '' }
  }
  const ctx = { window: here.entry, services, copyAddress: async () => {} } as unknown as ChromeActionContext
  const anchor = { x: 10, y: 20, width: 500, height: 32 }
  return { ctx, here, markTyped, anchor, run: (name: string, payload: unknown) => runChromeAction(name, payload, ctx) }
}

describe('the omnibox chrome actions', () => {
  it('are registered under their names', () => {
    for (const name of ['omnibox.query', 'omnibox.select', 'omnibox.pick', 'omnibox.close']) expect(CHROME_ACTIONS[name]).toBeTypeOf('function')
  })

  describe('omnibox.query', () => {
    it('shows the dropdown under the address bar, then updates it in place', () => {
      const { run, here, anchor } = setup({ history: [{ url: 'https://example.com/', title: 'Example' }] })
      expect(run('omnibox.query', { text: 'exa', typing: false, anchor })).toMatchObject({ count: 2 })
      expect(here.overlays.show).toHaveBeenCalledWith('omnibox', anchor)
      run('omnibox.query', { text: 'exam', typing: false, anchor })
      expect(here.overlays.show).toHaveBeenCalledTimes(1)
      expect(here.overlays.send).toHaveBeenCalledWith('omnibox', expect.objectContaining({ type: 'rows', selected: 0 }))
    })

    it('offers what a person added for text that fits it, under the first row, and opens it only when it is chosen', () => {
      const { run, here, anchor } = setup({ ownNames: [{ name: 'My pages', written: '~{name}', opens: 'https://pages.test/{name}' }] })
      const stop = useEngineSource({ web2: () => SHIPPED_WEB2, web3: () => [] })
      onTestFinished(stop)
      run('omnibox.query', { text: '~al', typing: true, anchor })
      const reply = run('omnibox.query', { text: '~alice', typing: true, anchor }) as { seq: number }
      const { rows, selected } = here.overlays.send.mock.lastCall?.[1] as { rows: Array<{ kind: string, title: string, meta: string }>, selected: number }
      expect(rows.map(({ kind, title }) => [kind, title])).toEqual([['search', '~alice'], ['name', '~alice']])
      expect([rows[1]?.meta, selected]).toEqual(['Open with My pages', 0])
      run('omnibox.pick', { index: 1, disposition: 'current', seq: reply.seq })
      expect(here.manager.navigate).toHaveBeenCalledWith('t2', 'https://pages.test/alice')
    })

    it('asks for suggestions through the tunnel choice of the tab in front, and with none for a tab that has none, naming the site the engine open searches', () => {
      const { run, here, anchor } = setup()
      run('omnibox.query', { text: 'ex', typing: true, anchor })
      expect(suggestFetchFor).toHaveBeenLastCalledWith(undefined, undefined)
      const stop = useEngineSource({ web2: () => SHIPPED_WEB2, web3: () => [] })
      onTestFinished(stop)
      run('omnibox.query', { text: 'exa', typing: true, anchor })
      expect(suggestFetchFor).toHaveBeenLastCalledWith(undefined, expect.stringMatching(/^https:/))
      here.manager.activeTunnelChoice = () => 'nym'
      run('omnibox.query', { text: 'exam', typing: true, anchor })
      expect(suggestFetchFor).toHaveBeenLastCalledWith('nym', expect.stringMatching(/^https:/))
    })

    it('starts the verifier host as soon as the text names a .eth host, and for no other text', () => {
      const start = vi.fn()
      provideVerifierAccess({ start, ready: async () => {} })
      const { run, anchor } = setup()
      run('omnibox.query', { text: 'exa', typing: true, anchor })
      run('omnibox.query', { text: 'weather in rome', typing: true, anchor })
      run('omnibox.query', { text: 'example.com', typing: true, anchor })
      expect(start).not.toHaveBeenCalled()
      run('omnibox.query', { text: 'vitalik.eth', typing: true, anchor })
      expect(start).toHaveBeenCalledTimes(1)
      provideVerifierAccess({ start: () => {}, ready: async () => {} })
    })

    it('hides it when nothing can be done with the text', () => {
      const { run, here, anchor } = setup()
      expect(run('omnibox.query', { text: '   ', typing: true, anchor })).toMatchObject({ count: 0 })
      expect(here.overlays.show).not.toHaveBeenCalled()
      expect(here.overlays.close).toHaveBeenCalledWith('omnibox')
    })

    it.each([
      [undefined], [null], ['x'], [{}], [{ text: 3, anchor: { x: 0, y: 0, width: 1, height: 1 } }],
      [{ text: 'a' }], [{ text: 'a', anchor: { x: 0, y: 0, width: 'w', height: 1 } }], [{ text: 'a', anchor: { x: 0, y: 0, width: Number.NaN, height: 1 } }],
      [{ text: 'a'.repeat(2049), anchor: { x: 0, y: 0, width: 1, height: 1 } }]
    ])('ignores the payload %j', (payload) => {
      const { run, here } = setup()
      expect(run('omnibox.query', payload)).toBeUndefined()
      expect(here.overlays.show).not.toHaveBeenCalled()
    })

    it('takes away the rows of earlier text when the text grows too long to suggest for, so none of them can be picked', () => {
      const { run, here, anchor } = setup({ history: [{ url: 'https://example.com/', title: 'Example' }] })
      const { seq } = run('omnibox.query', { text: 'exa', typing: false, anchor }) as { seq: number }
      expect(run('omnibox.query', { text: 'a'.repeat(2049), typing: false, anchor })).toBeUndefined()
      expect(here.overlays.close).toHaveBeenCalledWith('omnibox')
      expect(run('omnibox.pick', { index: 1, disposition: 'current', seq })).toBe(false)
      expect(here.manager.navigate).not.toHaveBeenCalled()
    })

    it('finishes the text only when it was typed', () => {
      const { run, anchor } = setup({ history: [{ url: 'https://example.com/', title: 'Example' }] })
      expect(run('omnibox.query', { text: 'exa', typing: true, anchor })).toMatchObject({ completion: 'mple.com' })
      expect(run('omnibox.query', { text: 'exa', typing: 'yes', anchor })).toMatchObject({ completion: null })
    })
  })

  describe('omnibox.select', () => {
    it('moves the selection and tells the dropdown', () => {
      const { run, here, anchor } = setup({ history: [{ url: 'https://example.com/', title: 'Example' }] })
      const { seq } = run('omnibox.query', { text: 'exa', typing: false, anchor }) as { seq: number }
      expect(run('omnibox.select', { step: 1, seq })).toEqual({ selected: 1, fill: 'https://example.com/', announce: 'Example, example.com, 2 of 2' })
      expect(here.overlays.send).toHaveBeenLastCalledWith('omnibox', expect.objectContaining({ selected: 1 }))
    })

    it.each([[undefined], [{ step: 0 }], [{ step: 2 }], [{ step: '1' }], [{ step: 1, seq: 'x' }], [{ step: 1, seq: 1.5 }]])('ignores %j', (payload) => {
      const { run, anchor } = setup({ history: [{ url: 'https://example.com/', title: 'Example' }] })
      run('omnibox.query', { text: 'exa', typing: false, anchor })
      expect(run('omnibox.select', payload)).toBeUndefined()
    })

    it('does nothing before anything was queried', () => {
      expect(setup().run('omnibox.select', { step: 1 })).toBeUndefined()
    })
  })

  describe('omnibox.pick', () => {
    const history = [{ url: 'https://example.com/', title: 'Example' }]

    it('goes to a row in this tab, closes the dropdown and tells the bar it is done', () => {
      const { run, here, anchor, markTyped } = setup({ history })
      const { seq } = run('omnibox.query', { text: 'exa', typing: false, anchor }) as { seq: number }
      expect(run('omnibox.pick', { index: 1, disposition: 'current', seq })).toBe(true)
      expect(here.manager.navigate).toHaveBeenCalledWith('t2', 'https://example.com/')
      expect(markTyped).toHaveBeenCalledWith('https://example.com/')
      expect(here.overlays.close).toHaveBeenCalledWith('omnibox')
      expect(here.sent).toEqual([[SHELL_EVENT_CHANNEL, { type: 'module', module: 'address-suggest', payload: { type: 'done' } }]])
    })

    it('submits the first row as it was typed', () => {
      const { run, here, anchor } = setup()
      run('omnibox.query', { text: 'some words', typing: false, anchor })
      run('omnibox.pick', { index: 0, disposition: 'current' })
      expect(here.manager.navigate).toHaveBeenCalledWith('t2', 'some words')
    })

    it('opens a row in a foreground or a background tab', () => {
      const { run, here, anchor } = setup({ history })
      run('omnibox.query', { text: 'exa', typing: false, anchor })
      run('omnibox.pick', { index: 1, disposition: 'tab' })
      expect(here.manager.createTab).toHaveBeenLastCalledWith('https://example.com/', true)
      run('omnibox.query', { text: 'exa', typing: false, anchor })
      run('omnibox.pick', { index: 1, disposition: 'background' })
      expect(here.manager.createTab).toHaveBeenLastCalledWith('https://example.com/', false)
      expect(here.manager.navigate).not.toHaveBeenCalled()
    })

    it('opens a row in a new tab that keeps the tunnel choice of the tab in front, so its first request leaves by that tunnel', () => {
      const { run, here, anchor } = setup({ history })
      here.manager.activeTunnelChoice = () => 'nym'
      run('omnibox.query', { text: 'exa', typing: false, anchor })
      run('omnibox.pick', { index: 1, disposition: 'tab' })
      expect(here.manager.createTab).toHaveBeenLastCalledWith('https://example.com/', true, undefined, 'nym')
      run('omnibox.query', { text: 'exa', typing: false, anchor })
      run('omnibox.pick', { index: 1, disposition: 'background' })
      expect(here.manager.createTab).toHaveBeenLastCalledWith('https://example.com/', false, undefined, 'nym')
    })

    it('opens the source of a typed address in a new tab through the tunnel choice of the tab in front', () => {
      setSiteRoutes({ profileFor: () => undefined })
      const { run, here, anchor } = setup()
      here.manager.record = () => ({ tunnelChoice: 'nym' })
      run('omnibox.query', { text: 'view-source:https://example.com/', typing: false, anchor })
      run('omnibox.pick', { index: 0, disposition: 'tab' })
      expect(here.manager.openTrusted).toHaveBeenCalledWith('view-source:https://example.com/', profilePartitionFor('nym', 'https://example.com'), 'nym')
    })

    it('opens a typed path or file: address as a local file in a new tab, and drops the empty tab it was typed on', async () => {
      const { run, here, anchor } = setup()
      run('omnibox.query', { text: '/home/u/notes/app.html', typing: false, anchor })
      run('omnibox.pick', { index: 0, disposition: 'current' })
      expect(here.manager.openLocalFile).toHaveBeenCalledWith('file:///home/u/notes/app.html', true)
      expect(here.manager.navigate).not.toHaveBeenCalled()
      await Promise.resolve()
      await Promise.resolve()
      expect(here.manager.closeTab).toHaveBeenCalledWith('t2')
    })

    it('opens a local file in the background when asked, and keeps the tab it was typed on', () => {
      const { run, here, anchor } = setup()
      run('omnibox.query', { text: 'file:///home/u/a.html', typing: false, anchor })
      run('omnibox.pick', { index: 0, disposition: 'background' })
      expect(here.manager.openLocalFile).toHaveBeenCalledWith('file:///home/u/a.html', false)
      expect(here.manager.closeTab).not.toHaveBeenCalled()
    })

    it('offers a page of history that is a local file, and opens it as one', () => {
      const { run, here, anchor } = setup({ history: [{ url: 'file:///home/u/notes/app.html', title: 'Notes' }] })
      run('omnibox.query', { text: 'notes', typing: false, anchor })
      run('omnibox.pick', { index: 1, disposition: 'tab' })
      expect(here.manager.openLocalFile).toHaveBeenCalledWith('file:///home/u/notes/app.html', true)
      expect(here.manager.createTab).not.toHaveBeenCalled()
    })

    it('opens one of the shell\'s own pages through its own opener', () => {
      const { run, here, anchor } = setup()
      run('omnibox.query', { text: 'orivon://history', typing: false, anchor })
      run('omnibox.pick', { index: 0, disposition: 'tab' })
      expect(here.manager.openInternal).toHaveBeenCalledWith('history', '/')
      expect(here.manager.createTab).not.toHaveBeenCalled()
    })

    it('offers another browser\'s name for an own page as that page, not as a search', () => {
      const { run, here, anchor } = setup()
      run('omnibox.query', { text: 'chrome://gpu', typing: false, anchor })
      run('omnibox.pick', { index: 0, disposition: 'tab' })
      expect(here.manager.openInternal).toHaveBeenCalledWith('about', '/gpu')
      expect(here.manager.createTab).not.toHaveBeenCalled()
    })

    it.each([
      [{ index: -1, disposition: 'current' }], [{ index: 1.5, disposition: 'current' }], [{ index: 99, disposition: 'current' }], [{ index: '1', disposition: 'current' }],
      [{ index: 1, disposition: 'window' }], [{ index: 1 }], [{ index: 1, disposition: 'current', seq: 'x' }], [undefined], [null]
    ])('ignores the payload %j', (payload) => {
      const { run, here, anchor } = setup({ history })
      run('omnibox.query', { text: 'exa', typing: false, anchor })
      expect(run('omnibox.pick', payload)).toBeFalsy()
      expect(here.manager.navigate).not.toHaveBeenCalled()
      expect(here.manager.createTab).not.toHaveBeenCalled()
    })

    it('refuses a choice from a list that has been replaced', () => {
      const { run, here, anchor } = setup({ history })
      const { seq } = run('omnibox.query', { text: 'exa', typing: false, anchor }) as { seq: number }
      run('omnibox.query', { text: 'exam', typing: false, anchor })
      expect(run('omnibox.pick', { index: 1, disposition: 'current', seq })).toBe(false)
      expect(here.manager.navigate).not.toHaveBeenCalled()
      // Nothing is left to choose from, so the dropdown goes with the refusal.
      expect(here.overlays.close).toHaveBeenCalledWith('omnibox')
    })

    it('says in the log why a choice was refused, with numbers and no text', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { run, anchor } = setup({ history })
        const { seq } = run('omnibox.query', { text: 'exa', typing: false, anchor }) as { seq: number }
        run('omnibox.query', { text: 'exam', typing: false, anchor })
        run('omnibox.pick', { index: 1, disposition: 'current', seq })
        expect(warn).toHaveBeenCalledTimes(1)
        const line = String(warn.mock.calls[0]?.[0])
        expect(line).toContain(`[omnibox] a choice was refused: row 1 of list ${String(seq)}/undefined, held list ${String(seq + 1)}/`)
        expect(line).not.toContain('exa')
      } finally { warn.mockRestore() }
    })

    it('can be made through the overlay by an index alone', () => {
      const { run, here, anchor } = setup({ history })
      run('omnibox.query', { text: 'exa', typing: false, anchor })
      run('omnibox.pick', { index: 1, disposition: 'current' })
      expect(here.manager.navigate).toHaveBeenCalledTimes(1)
    })
  })

  describe('the dropdown closing on its own', () => {
    it('tells the chrome when main closed it, so it stops believing it is open, and not when the chrome asked', () => {
      const { here } = setup()
      const handler = createOmniboxOverlay({ window: here.entry } as never)
      for (const reason of ['tab-switch', 'navigation', 'layout', 'window-closed'] as const) {
        handler.closed?.(reason)
        expect(here.sent).toEqual([[SHELL_EVENT_CHANNEL, { type: 'module', module: 'address-suggest', payload: { type: 'closed' } }]])
        here.sent.length = 0
      }
      handler.closed?.('request')
      expect(here.sent).toEqual([])
    })
  })

  describe('choosing a tab', () => {
    it('activates it in its own window, brings that window forward, and closes the empty tab the choice was made from', () => {
      const other = fakeWindow([tab('o1', 'https://there.test/', 'There page')], 'o1')
      const { run, here, anchor } = setup({ other })
      run('omnibox.query', { text: 'there', typing: false, anchor })
      expect(run('omnibox.pick', { index: 1, disposition: 'current' })).toBe(true)
      expect(other.manager.activateTab).toHaveBeenCalledWith('o1')
      expect(other.entry.window.show).toHaveBeenCalled()
      expect(other.entry.window.focus).toHaveBeenCalled()
      expect(here.manager.closeTab).toHaveBeenCalledWith('t2')
      expect(here.manager.navigate).not.toHaveBeenCalled()
    })

    it('leaves a tab that has a page in it open', () => {
      const other = fakeWindow([tab('o1', 'https://there.test/', 'There page')], 'o1')
      const { ctx, here, anchor } = setup({ other })
      ;(here.manager as { getState: () => unknown }).getState = () => ({ tabs: [tab('t1', 'https://here.test/', 'Here')], activeTabId: 't1' })
      runChromeAction('omnibox.query', { text: 'there', typing: false, anchor }, ctx)
      runChromeAction('omnibox.pick', { index: 1, disposition: 'current' }, ctx)
      expect(here.manager.closeTab).not.toHaveBeenCalled()
      expect(other.manager.activateTab).toHaveBeenCalled()
    })

    it('does not offer the tab the person is on, or a blank one', () => {
      const { ctx, here, anchor } = setup()
      expect(runChromeAction('omnibox.query', { text: 'here', typing: false, anchor }, ctx)).toMatchObject({ count: 2 })
      ;(here.manager as { getState: () => unknown }).getState = () => ({ tabs: [tab('t1', 'https://here.test/', 'Here'), tab('t2', 'about:blank', 'New tab', true)], activeTabId: 't1' })
      expect(runChromeAction('omnibox.query', { text: 'here', typing: false, anchor }, ctx)).toMatchObject({ count: 1 })
      expect(runChromeAction('omnibox.query', { text: 'new tab', typing: false, anchor }, ctx)).toMatchObject({ count: 1 })
    })
  })

  describe('omnibox.close', () => {
    it('hides the dropdown and forgets the rows', () => {
      const { run, here, anchor } = setup({ history: [{ url: 'https://example.com/', title: 'Example' }] })
      run('omnibox.query', { text: 'exa', typing: false, anchor })
      run('omnibox.close', {})
      expect(here.overlays.close).toHaveBeenCalledWith('omnibox')
      expect(run('omnibox.pick', { index: 1, disposition: 'current' })).toBe(false)
    })

    it('counts a typed local file as a page that was typed', () => {
      const { run, markTyped } = setup()
      run('omnibox.close', { typed: '/home/u/a.html' })
      expect(markTyped).toHaveBeenCalledWith('file:///home/u/a.html')
    })

    it('counts what was submitted as typed when it is an address, and only then', () => {
      const { run, markTyped } = setup()
      run('omnibox.close', { typed: 'example.com' })
      expect(markTyped).toHaveBeenCalledWith('https://example.com/')
      markTyped.mockClear()
      run('omnibox.close', { typed: 'some search words' })
      run('omnibox.close', { typed: '? example.com' })
      run('omnibox.close', { typed: 'javascript:alert(1)' })
      run('omnibox.close', { typed: 'file://server/share/a.html' })
      run('omnibox.close', { typed: 7 })
      run('omnibox.close', { typed: 'a'.repeat(3000) })
      run('omnibox.close', undefined)
      expect(markTyped).not.toHaveBeenCalled()
    })
  })
})
