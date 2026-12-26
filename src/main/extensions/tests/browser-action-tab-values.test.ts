import { afterEach, describe, expect, it, vi } from 'vitest'

// chrome.action's rule for a value set for one tab and one set for every tab: the tab's own wins, and a
// property the tab has none of is the general one. The toolbar button and the getters both follow it.
let mainWorld: (() => void) | undefined
let shown: any

vi.mock('electron', () => ({
  Menu: class {},
  MenuItem: class {},
  nativeImage: {},
  ipcRenderer: { invoke: vi.fn(), on: vi.fn() },
  webFrame: {},
  contextBridge: {
    exposeInMainWorld: vi.fn(),
    executeInMainWorld: ({ func }: { func: () => void }) => { mainWorld = func }
  }
}))

const { injectBrowserAction } = await import('../../../../vendor/electron-chrome-extensions/src/browser-action.js')
const { BrowserActionAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/browser-action.js')

const ID = 'a'.repeat(32)

afterEach(() => { vi.unstubAllGlobals() })

/** The toolbar's own button, built from the script the preload runs in the page, showing `action` on tab 7. */
function button (action: unknown): { title: string, badge: string | undefined } {
  const defined = new Map<string, any>()
  class Element {
    attributes = new Map<string, string>()
    children: any[] = []
    title = ''
    isConnected = false
    classList = { toggle: vi.fn() }
    style: Record<string, string> = {}
    dataset: Record<string, string> = {}
    getAttribute (name: string): string | null { return this.attributes.get(name) ?? null }
    setAttribute (name: string, value: string): void { this.attributes.set(name, value) }
    addEventListener (): void {}
    appendChild (child: any): void { this.children.push(child) }
  }
  vi.stubGlobal('HTMLButtonElement', Element)
  vi.stubGlobal('HTMLElement', Element)
  vi.stubGlobal('customElements', { define: (name: string, made: unknown) => { defined.set(name, made) } })
  vi.stubGlobal('document', { createElement: () => new Element() })
  vi.stubGlobal('Image', class {})
  vi.stubGlobal('browserAction', { getAction: () => action })
  const isolated = Object.getOwnPropertyDescriptor(process, 'contextIsolated')
  Object.defineProperty(process, 'contextIsolated', { value: true, configurable: true })
  injectBrowserAction()
  if (isolated === undefined) delete (process as any).contextIsolated
  mainWorld!()
  shown = new (defined.get('browser-action'))()
  shown.id = ID
  shown.tab = 7
  shown.updateCallback()
  return { title: shown.title, badge: shown.badge?.textContent }
}

describe('the toolbar button', () => {
  it("shows the tab's own badge and title over the general ones", () => {
    expect(button({ text: '', title: 'every tab', tabs: { 7: { text: '3', title: 'this tab' } } }))
      .toEqual({ title: 'this tab', badge: '3' })
  })

  it('shows the general ones where the tab has none, and on a tab with nothing of its own', () => {
    expect(button({ text: '9', title: 'every tab', tabs: { 7: { text: undefined } } })).toEqual({ title: 'every tab', badge: '9' })
    expect(button({ text: '9', title: 'every tab', tabs: {} })).toEqual({ title: 'every tab', badge: '9' })
  })

  it('shows no badge on a tab that cleared its own', () => {
    expect(button({ text: '9', title: 't', tabs: { 7: { text: '' } } }).badge).toBeUndefined()
  })
})

describe('the chrome.action getters', () => {
  it('answer the general value for a property the tab has none of', () => {
    const handlers = new Map<string, (event: unknown, details: unknown) => unknown>()
    void new BrowserActionAPI({
      router: { apiHandler: () => (name: string, handler: (event: unknown, details: unknown) => unknown) => { handlers.set(name, handler) } },
      session: { extensions: { on: vi.fn(), getExtension: () => undefined } },
      store: { on: vi.fn() }
    } as never)
    const call = (name: string, details: unknown): unknown => handlers.get(`browserAction.${name}`)!({ extension: { id: ID, manifest: {} } }, details)
    call('setTitle', { title: 'every tab' })
    call('setBadgeText', { tabId: 7, text: '3' })
    expect(call('getTitle', { tabId: 7 })).toBe('every tab')
    expect(call('getBadgeText', { tabId: 7 })).toBe('3')
  })
})
