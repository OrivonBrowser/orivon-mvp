import { describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'

// While a tab loads another page it still holds the one before: what an extension is told, and what it may style,
// is judged against the document that is there, and a load that fails says nothing to the caller.
vi.mock('electron', () => ({
  app: { on: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn() }
}))

const { ExtensionRouter } = await import('../../../../vendor/electron-chrome-extensions/src/browser/router.js')
const { TabsAPI, setTabUrlAccessCheck, setTabHostAccessCheck } = await import(
  '../../../../vendor/electron-chrome-extensions/src/browser/api/tabs.js'
)
const { hasApiOrHostAccess, hasHostAccess } = await import('../extension-host-access.js')

setTabUrlAccessCheck((manifest: unknown, url: string | undefined) => hasApiOrHostAccess(manifest, 'tabs', url))
setTabHostAccessCheck(hasHostAccess)

const MINE = 'https://mine.example/'
const THEIRS = 'https://theirs.example/inbox'

/** A tab that holds `committed` and, when `loading` differs, is on its way there. */
function loadingTab (committed: string | undefined, loading: string): any {
  return {
    id: 1,
    isDestroyed: () => false,
    isCurrentlyAudible: () => false,
    audioMuted: false,
    isLoading: () => committed !== loading,
    getTitle: () => 'Title of the page that is there',
    getURL: () => loading,
    favicon: 'https://theirs.example/icon.png',
    mainFrame: { url: committed ?? '' },
    // The active entry is the one a step back or forward is going to, before it arrives.
    navigationHistory: { getActiveIndex: () => 0, getEntryAtIndex: () => ({ url: loading }) },
    insertCSS: vi.fn(async () => 'key'),
    loadURL: vi.fn(async () => {}),
    setAudioMuted: vi.fn()
  }
}

function setup (tab: any, impl: Record<string, unknown> = {}, permissions: string[] = [], hosts: string[] = [`${MINE}*`]): any {
  const session = {
    extensions: { on: vi.fn(), getExtension: vi.fn(() => ({ id: 'ext', url: 'chrome-extension://ext/', manifest: { manifest_version: 3, name: 'x', version: '1.0.0', permissions, host_permissions: hosts } })) },
    serviceWorkers: { on: vi.fn() },
    isPersistent: () => true
  } as unknown as Session
  const router = new ExtensionRouter(session)
  const store = {
    tabs: new Set([tab]),
    tabToWindow: new WeakMap(),
    liveWindowOf: () => undefined,
    tabDetailsCache: new Map(),
    getActiveTabFromWebContents: () => undefined,
    getTabById: () => tab,
    on: vi.fn(),
    impl
  }
  new TabsAPI({ router, session, store } as any)
  return async (name: string, ...args: unknown[]) => await router.onExtensionMessage({ type: 'frame', sender: { session } } as any, 'ext', name, ...args)
}

describe('a tab on its way to another page', () => {
  it('keeps the title and icon of the page that is there from an extension that only has the next one', async () => {
    const call = setup(loadingTab(THEIRS, MINE))
    const seen = await call('tabs.get', 1)
    expect(seen.url).toBeUndefined()
    expect(seen.title).toBeUndefined()
    expect(seen.favIconUrl).toBeUndefined()
    expect(seen.pendingUrl).toBe(MINE)
  })

  it('shows an extension with the tabs permission both addresses, apart', async () => {
    const call = setup(loadingTab(THEIRS, MINE), {}, ['tabs'])
    const seen = await call('tabs.get', 1)
    expect(seen.url).toBe(THEIRS)
    expect(seen.pendingUrl).toBe(MINE)
    expect(await call('tabs.query', { url: 'https://mine.example/*' })).toHaveLength(1)
  })

  it('keeps the next address from an extension that only has the page that is there', async () => {
    const call = setup(loadingTab(MINE, THEIRS))
    const seen = await call('tabs.get', 1)
    expect(seen.url).toBe(MINE)
    expect(seen.pendingUrl).toBeUndefined()
  })

  it('goes by the page that is there while a step back is on its way', async () => {
    const tab = { ...loadingTab(THEIRS, MINE), getURL: () => THEIRS }
    const call = setup(tab)
    const seen = await call('tabs.get', 1)
    expect(seen.url).toBeUndefined()
    expect(seen.title).toBeUndefined()
    await expect(call('tabs.insertCSS', 1, { code: 'body {}' })).rejects.toThrow(/host access/)
  })

  it('still answers for a tab whose renderer is gone', async () => {
    const tab = loadingTab(MINE, MINE)
    Object.defineProperty(tab, 'mainFrame', { value: { get url (): string { throw new Error('Render frame was disposed') } } })
    expect((await setup(tab)('tabs.get', 1)).url).toBe(MINE)
  })

  it('names the address being loaded for a tab that holds nothing yet', async () => {
    const seen = await setup(loadingTab(undefined, MINE))('tabs.get', 1)
    expect(seen.url).toBe(MINE)
    expect(seen.pendingUrl).toBeUndefined()
  })

  it.each([[THEIRS, MINE], [MINE, THEIRS]])('takes no sheet while %s is there and %s is coming', async (committed, loading) => {
    const tab = loadingTab(committed, loading)
    await expect(setup(tab)('tabs.insertCSS', 1, { code: 'body {}' })).rejects.toThrow(/host access/)
    expect(tab.insertCSS).not.toHaveBeenCalled()
  })

  it('takes a sheet when the extension has the page', async () => {
    const tab = loadingTab(MINE, MINE)
    await setup(tab)('tabs.insertCSS', 1, { code: 'body {}' })
    expect(tab.insertCSS).toHaveBeenCalledWith('body {}')
  })
})

describe('tabs.update when the page does not load', () => {
  it('answers the tab, and nothing of the failure', async () => {
    const navigateTab = vi.fn(async () => { throw new Error(`ERR_CONNECTION_REFUSED (-102) loading '${THEIRS}?code=1'`) })
    const call = setup(loadingTab(THEIRS, THEIRS), { navigateTab }, [], [])
    const answer = await call('tabs.update', 1, { url: MINE })
    expect(navigateTab).toHaveBeenCalled()
    expect(JSON.stringify(answer)).not.toContain('theirs.example/inbox')
    expect(answer.id).toBe(1)
  })
})
