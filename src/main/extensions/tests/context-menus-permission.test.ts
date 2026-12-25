import { describe, expect, it, vi } from 'vitest'

// An extension adds entries to the page's menu only when it declares `contextMenus`, as in Chrome.
vi.mock('electron', () => ({ Menu: class {}, MenuItem: class {}, nativeImage: {} }))

const { ContextMenusAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/context-menus.js')

describe('the chrome.contextMenus handlers', () => {
  it('are registered for extensions holding the permission alone', () => {
    const registered = new Map<string, unknown>()
    void new ContextMenusAPI({
      router: { apiHandler: () => (name: string, _handler: unknown, options?: unknown) => { registered.set(name, options) } },
      session: { extensions: { on: vi.fn() } },
      store: {}
    } as never)
    expect([...registered]).toEqual(['create', 'remove', 'removeAll'].map((name) => [`contextMenus.${name}`, { permission: 'contextMenus' }]))
  })
})
