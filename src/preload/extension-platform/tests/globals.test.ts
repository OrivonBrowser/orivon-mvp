// An extension page may close off its globals after setup, as LavaMoat does: every later read of one then throws.
import { runInContext } from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deliver, inject, invoke, reset, settle } from './harness.js'
import type { PageOptions } from './harness.js'

vi.mock('electron', async () => (await import('./electron-mock.js')).electronMock)

const manifest = { manifest_version: 3, action: {}, permissions: ['webNavigation'] }
const PIXELS = { width: 1, height: 1, data: [0, 0, 0, 0] }

/** A canvas as a page has one, or as a worker has one, which only answers later. */
const canvas = (worker: boolean): Record<string, unknown> => {
  const context = { putImageData: () => {} }
  if (!worker) {
    return { document: { createElement: () => ({ getContext: () => context, toDataURL: () => 'data:page' }) } }
  }
  class OffscreenCanvas {
    getContext (): object { return context }
    async convertToBlob (): Promise<object> { return { arrayBuffer: async () => new ArrayBuffer(3) } }
  }
  return { OffscreenCanvas }
}

/** Sets up, then closes off every global the setup could have read. Only what a test took before stays in reach. */
function closedOff (options: PageOptions & { worker: boolean }): any {
  const page = inject({
    manifest,
    ...options,
    chrome: { tabs: { executeScript: options.chrome?.['run'] } },
    globals: canvas(options.worker)
  })
  const { chrome } = page
  runInContext(`(() => {
    const define = Reflect.defineProperty
    const Fail = Error
    const root = globalThis
    for (const name of Object.getOwnPropertyNames(root)) {
      define(root, name, { configurable: true, get: () => { throw new Fail(name + ' read after setup') } })
    }
  })()`, page)
  expect(() => page.Promise).toThrow('read after setup')
  return chrome
}

const errors = vi.fn()
beforeEach(() => {
  reset()
  errors.mockClear()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(errors)
})

describe.each([false, true])('with the globals closed off (worker: %s)', (worker) => {
  it('calls, calls back and answers an inert member', async () => {
    invoke.mockResolvedValue('t')
    const chrome = closedOff({ worker })
    const callback = vi.fn()
    await expect(chrome.action.getTitle({})).resolves.toBe('t')
    await chrome.action.getTitle({}, callback)
    expect(callback).toHaveBeenCalledWith('t')
    await expect(chrome.extension.isAllowedIncognitoAccess(callback)).resolves.toBe(false)
    await expect(chrome.storage.managed.get()).resolves.toEqual({})
    await expect(chrome.storage.managed.set({})).rejects.toThrow('read-only')
    await expect(chrome.privacy.services.passwordSavingEnabled.get({})).resolves.toHaveProperty('value', true)
    expect(errors).not.toHaveBeenCalled()
  })

  it('sets an icon from picture data', async () => {
    const chrome = closedOff({ worker })
    await chrome.action.setIcon({ imageData: PIXELS })
    await chrome.action.setIcon({ imageData: { 16: PIXELS, 32: PIXELS } })
    const url = worker ? 'data:image/png;base64,AAAA' : 'data:page'
    expect(invoke.mock.calls.map((call) => call[3])).toEqual([{ imageData: url }, { imageData: { 16: url, 32: url } }])
    expect(errors).not.toHaveBeenCalled()
  })

  it('opens a native port and disconnects it with the browser\'s words', async () => {
    invoke.mockRejectedValue(new Error('no such program'))
    const chrome = closedOff({ worker })
    const seen: unknown[] = []
    chrome.runtime.connectNative('a').onDisconnect.addListener(() => { seen.push(chrome.runtime.lastError?.message) })
    await settle()
    expect(seen).toEqual(['no such program'])
    expect(errors).not.toHaveBeenCalled()
  })

  it('adds a menu click, a filtered listener, and runs a script in the tab in front', async () => {
    const run = vi.fn()
    invoke.mockResolvedValue([{ id: 9 }])
    const chrome = closedOff({ worker, chrome: { run } })
    const clicked = vi.fn()
    const navigated = vi.fn()
    chrome.contextMenus.create({ onclick: clicked })
    chrome.webNavigation.onCommitted.addListener(navigated, {
      url: [{ hostSuffix: 'b.test', urlMatches: 'https', ports: [443], schemes: ['https'] }, { cidrBlocks: ['10.0.0.0/8', 'fe80::/10'] }]
    })
    await chrome.tabs.executeScript(null, { code: 'x' })
    deliver('contextMenus.onClicked', { menuItemId: '1' }, { id: 9 })
    deliver('webNavigation.onCommitted', { url: 'https://a.b.test/' })
    deliver('webNavigation.onCommitted', { url: 'http://10.1.2.3/' })
    expect(clicked).toHaveBeenCalled()
    expect(navigated).toHaveBeenCalledTimes(2)
    expect(run).toHaveBeenCalledWith(9, { code: 'x' })
    expect(errors).not.toHaveBeenCalled()
  })
})
