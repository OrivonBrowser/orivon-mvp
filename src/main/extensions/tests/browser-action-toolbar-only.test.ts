import { describe, expect, it, vi } from 'vitest'

// The toolbar's own calls answer every extension's actions, so no extension may make them: they arrive over
// crx-msg-remote, which names no extension.
vi.mock('electron', () => ({ Menu: class {}, MenuItem: class {}, nativeImage: {} }))

const { BrowserActionAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/browser-action.js')

const EXTENSION = { id: 'a'.repeat(32), manifest: {} }

function handlers (): Map<string, (event: unknown) => any> {
  const made = new Map<string, (event: unknown) => any>()
  void new BrowserActionAPI({
    router: { apiHandler: () => (name: string, handler: (event: unknown) => unknown) => { made.set(name, handler) } },
    session: { extensions: { on: vi.fn(), getExtension: () => undefined } },
    store: { on: vi.fn(), impl: {}, getActiveTabOfCurrentWindow: () => ({ id: 4 }) }
  } as never)
  return made
}

describe("the toolbar's browserAction calls", () => {
  const sender = { once: vi.fn() }

  it.each(['getState', 'addObserver', 'removeObserver'])('refuses %s from an extension', (name) => {
    expect(() => handlers().get(`browserAction.${name}`)!({ type: 'frame', sender, extension: EXTENSION })).toThrow(/refused/)
  })

  it('answers the toolbar', () => {
    const toolbar = { type: 'frame', sender, extension: undefined }
    const made = handlers()
    expect(made.get('browserAction.getState')!(toolbar)).toMatchObject({ activeTabId: 4 })
    made.get('browserAction.addObserver')!(toolbar)
    made.get('browserAction.removeObserver')!(toolbar)
  })
})
