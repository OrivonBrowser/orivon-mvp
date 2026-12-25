import { describe, expect, it, vi } from 'vitest'

// chrome.action's setters and getters take what Chrome documents and nothing else: per-tab state is
// kept under a tab's number only.
vi.mock('electron', () => ({ Menu: class {}, MenuItem: class {}, nativeImage: {} }))

const { BrowserActionAPI } = await import(
  '../../../../vendor/electron-chrome-extensions/src/browser/api/browser-action.js'
)

const EXTENSION = { id: 'a'.repeat(32), manifest: { manifest_version: 3, name: 'x', action: {} } }

function api (): { call: (name: string, details: unknown) => unknown, listed: () => Array<{ title: string, badge: string }> } {
  const handlers = new Map<string, (event: unknown, details: unknown) => unknown>()
  const made = new BrowserActionAPI({
    router: { apiHandler: () => (name: string, handler: (event: unknown, details: unknown) => unknown) => { handlers.set(name, handler) } },
    session: { extensions: { on: vi.fn(), getExtension: () => undefined } },
    store: { on: vi.fn() }
  } as never)
  return {
    call: (name, details) => handlers.get(`browserAction.${name}`)!({ extension: EXTENSION }, details),
    listed: () => made.listAllActions(7)
  }
}

describe('chrome.action details', () => {
  it('keeps a value set for one tab, and one set for every tab', () => {
    const action = api()
    action.call('setTitle', { title: 'every tab' })
    action.call('setTitle', { tabId: 7, title: 'this tab' })
    action.call('setBadgeText', { tabId: 7, text: '3' })
    action.call('setBadgeBackgroundColor', { color: [0, 0, 0, 255] })
    action.call('setIcon', { tabId: 7, path: { 16: 'icon.png' } })
    expect(action.listed()).toMatchObject([{ title: 'this tab', badge: '3' }])
    expect(action.call('getTitle', { tabId: 7 })).toBe('this tab')
    expect(action.call('getTitle', {})).toBe('every tab')
  })

  it('accepts a null tab as no tab, and a missing value as the default', () => {
    const action = api()
    action.call('setBadgeText', { tabId: null, text: '1' })
    expect(action.call('getBadgeText', {})).toBe('1')
    action.call('setBadgeText', { text: null })
    expect(action.call('getBadgeText', {})).toBeUndefined()
  })

  it.each(['name', '7', 1.5, {}])('refuses the tab %j', (tabId) => {
    const action = api()
    for (const name of ['setTitle', 'setBadgeText', 'setPopup', 'setBadgeBackgroundColor']) {
      expect(() => action.call(name, { tabId, title: 't', text: 't', popup: 'p.html', color: 'red' })).toThrow(/tabId/)
    }
    expect(() => action.call('setIcon', { tabId, path: 'icon.png' })).toThrow(/tabId/)
    expect(() => action.call('getTitle', { tabId })).toThrow(/tabId/)
    expect(Object.keys(Object.prototype)).toEqual([])
  })

  it.each([
    ['setTitle', { title: 5 }], ['setBadgeText', { text: {} }], ['setPopup', { popup: ['a'] }], ['setBadgeBackgroundColor', { color: 3 }]
  ])('refuses %s with a value of another type', (name, details) => {
    expect(() => api().call(name, details)).toThrow(/type/)
  })
})

describe('a tab that goes to another document', () => {
  function watched () {
    const handlers = new Map<string, (event: unknown, details: unknown) => unknown>()
    const added: Array<(tab: unknown) => void> = []
    const made = new BrowserActionAPI({
      router: { apiHandler: () => (name: string, handler: (event: unknown, details: unknown) => unknown) => { handlers.set(name, handler) } },
      session: { extensions: { on: vi.fn(), getExtension: () => undefined } },
      store: { on: (name: string, fn: (tab: unknown) => void) => { if (name === 'tab-added') added.push(fn) } }
    } as never)
    let navigate = (): void => {}
    for (const fn of added) fn({ id: 7, on: (name: string, listener: () => void) => { if (name === 'did-navigate') navigate = listener } })
    const call = (name: string, details: unknown): unknown => handlers.get(`browserAction.${name}`)!({ extension: EXTENSION }, details)
    return { made, call, navigate: () => { navigate() } }
  }

  it('drops what the extension set for that tab, and keeps what it set for every tab', () => {
    const action = watched()
    action.call('setTitle', { title: 'every tab' })
    action.call('setTitle', { tabId: 7, title: 'this page' })
    action.call('setBadgeText', { tabId: 7, text: '3' })
    action.call('setTitle', { tabId: 8, title: 'another tab' })
    action.navigate()
    expect(action.call('getTitle', { tabId: 7 })).toBe('every tab')
    expect(action.call('getBadgeText', { tabId: 7 })).toBeUndefined()
    expect(action.call('getTitle', { tabId: 8 })).toBe('another tab')
  })

  it('keeps a badge the browser set, which counts the new page\'s own requests', () => {
    const action = watched()
    action.made.setBadgeTextFromMain(EXTENSION.id, 7, '1')
    action.navigate()
    expect(action.call('getBadgeText', { tabId: 7 })).toBe('1')
  })
})
