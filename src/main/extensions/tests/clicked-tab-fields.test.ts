import { afterAll, describe, expect, it, vi } from 'vitest'

// A click on an extension's button or menu entry hands it the tab: the address, title and icon only with `tabs`, a
// matching host permission or `activeTab`, as chrome.tabs gives them.
vi.mock('electron', () => ({ Menu: class {}, MenuItem: class {}, nativeImage: {}, BrowserWindow: {} }))

const { setTabUrlAccessCheck, tabAsInvoked } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/tabs.js')
const { apiOrHostAccessFor } = await import('../extension-host-access.js')
const { BrowserActionAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/browser-action.js')
const { ContextMenusAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/context-menus.js')

setTabUrlAccessCheck((manifest, url, extensionId, tabId) => apiOrHostAccessFor(extensionId, manifest, 'tabs', url, tabId))
afterAll(() => { setTabUrlAccessCheck(undefined as never) })

const ID = 'a'.repeat(32)
const TAB = { id: 3, index: 0, url: 'https://a.example/page', title: 'A page', favIconUrl: 'https://a.example/i.png' }
const HIDDEN = { id: 3, index: 0 }

const extension = (manifest: object): any => ({ id: ID, manifest: { manifest_version: 3, name: 'x', version: '1', ...manifest } })

describe('the tab a click hands an extension', () => {
  it.each([
    ['tabs', { permissions: ['tabs'] }], ['activeTab', { permissions: ['activeTab'] }], ['the host', { host_permissions: ['https://a.example/*'] }]
  ])('is whole with %s', (_name, manifest) => {
    expect(tabAsInvoked(extension(manifest), TAB)).toEqual(TAB)
  })

  it('has no address, title or icon without any of them', () => {
    expect(tabAsInvoked(extension({ permissions: ['contextMenus'], host_permissions: ['https://b.example/*'] }), TAB)).toEqual(HIDDEN)
    expect(TAB.url).toBe('https://a.example/page')
  })

  it("gives activeTab nothing on another extension's page", () => {
    const tab = { ...TAB, url: `chrome-extension://${'b'.repeat(32)}/options.html` }
    expect(tabAsInvoked(extension({ permissions: ['activeTab'] }), tab)).toEqual(HIDDEN)
  })

  it('is what action.onClicked and contextMenus.onClicked send', () => {
    const sent: unknown[] = []
    const ctx: any = {
      router: { apiHandler: () => vi.fn(), sendEvent: (_id: string, _name: string, ...args: unknown[]) => { sent.push(args.at(-1)) } },
      session: { extensions: { on: vi.fn(), getExtension: () => extension({}) } },
      store: { on: vi.fn(), impl: {}, tabDetailsCache: new Map([[3, TAB]]), getTabById: () => ({ id: 3 }), tabToWindow: new Map() }
    }
    ;(new BrowserActionAPI(ctx) as any).activateClick({ eventType: 'click', extensionId: ID, tabId: 3, anchorRect: {} })
    ;(new ContextMenusAPI(ctx) as any).onClicked(ID, 'item', { id: 3, isDestroyed: () => false })
    expect(sent).toEqual([HIDDEN, HIDDEN])
  })
})
