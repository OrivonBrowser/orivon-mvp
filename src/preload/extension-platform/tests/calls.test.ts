// The members that do more than pass a call on, and the names calls travel under.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EXTENSION_MAIN_WORLD_APIS } from '../../extension-apis/apis.js'
import { ID, deliver, inject, invoke, reset, settle } from './harness.js'
import type { PageOptions } from './harness.js'

vi.mock('electron', async () => (await import('./electron-mock.js')).electronMock)

const CALL = 'orivon-extensions:call'
const manifest = {
  manifest_version: 3, action: {},
  permissions: ['cookies', 'notifications', 'offscreen', 'tabCapture', 'webNavigation']
}
const page = (options: PageOptions = {}): any => inject({ manifest, ...options }, [...EXTENSION_MAIN_WORLD_APIS])
const calls = (): unknown[][] => invoke.mock.calls.map(([, , ...rest]) => rest)

beforeEach(() => {
  reset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('call names', () => {
  it('sends <namespace>.<member>, and browserAction for action', async () => {
    const { chrome } = page()
    await chrome.action.setTitle({ title: 't' })
    await chrome.cookies.get({ name: 'n' })
    await chrome.webNavigation.getFrame({ tabId: 1 })
    await chrome.offscreen.hasDocument()
    await chrome.tabCapture.getCapturedTabs()
    await chrome.declarativeNetRequest.updateDynamicRules({})
    await chrome.windows.getAll()
    await chrome.commands.getAll()
    await chrome.runtime.openOptionsPage()
    expect(calls().map(([name]) => name)).toEqual([
      'browserAction.setTitle', 'cookies.get', 'webNavigation.getFrame', 'offscreen.hasDocument', 'tabCapture.getCapturedTabs',
      'declarativeNetRequest.updateDynamicRules', 'windows.getAll', 'commands.getAll', 'runtime.openOptionsPage'
    ])
    expect(invoke.mock.calls[0]?.slice(0, 2)).toEqual([CALL, ID])
  })

  it('delivers action clicks under browserAction.onClicked', () => {
    const listener = vi.fn()
    page().chrome.action.onClicked.addListener(listener)
    deliver('browserAction.onClicked', { id: 3 })
    expect(listener).toHaveBeenCalledWith({ id: 3 })
  })
})

describe('members that do nothing', () => {
  it('answer at once, warn by name and reach no handler', async () => {
    const { chrome } = page()
    const callback = vi.fn()
    const cases: Array<[() => Promise<unknown>, unknown, string]> = [
      [() => chrome.action.enable(1, callback), undefined, 'browserAction.enable'],
      [() => chrome.downloads.download({}, callback), undefined, 'downloads.download'],
      [() => chrome.extension.isAllowedIncognitoAccess(callback), false, 'extension.isAllowedIncognitoAccess'],
      [() => chrome.contextMenus.update('1', {}, callback), undefined, 'contextMenus.update'],
      [() => chrome.topSites.get(callback), [], 'topSites.get']
    ]
    for (const [run, answer, name] of cases) {
      callback.mockClear()
      const result = run()
      expect(callback).toHaveBeenCalledWith(answer)
      await expect(result).resolves.toEqual(answer)
      expect(console.warn).toHaveBeenCalledWith(`${name} is not yet implemented.`)
    }
    await expect(chrome.userScripts.register([])).resolves.toBeUndefined()
    await expect(chrome.userScripts.getScripts()).resolves.toEqual([])
    expect(chrome.extension.getViews()).toEqual([])
    expect(invoke).not.toHaveBeenCalled()
  })

  it('leaves Electron\'s other members where they were', () => {
    const { chrome } = page({ chrome: { action: { isEnabled: 1 }, scripting: { x: 1 }, tabs: { sendMessage: 2 } } })
    expect(chrome.action.isEnabled).toBe(1)
    expect(chrome.tabs.sendMessage).toBe(2)
    expect(chrome.scripting).toEqual({ x: 1 })
  })
})

describe('chrome.action.setIcon', () => {
  const image = (width: number): object => ({ width, height: width, data: new Uint8Array(4) })
  const drawing = (put = vi.fn()): object => ({
    createElement: () => {
      const canvas = { width: 0, height: 0, getContext: () => ({ putImageData: put }), toDataURL: () => `data:${canvas.width}` }
      return canvas
    }
  })

  it.each([
    [2, 'browser_action', 'browserAction'], [3, 'action', 'action']
  ])('turns image data into data URLs for manifest version %i', async (version, key, ns) => {
    const { chrome } = inject({ manifest: { manifest_version: version, [key]: {} }, globals: { document: drawing() } })
    await chrome[ns].setIcon({ imageData: image(16), tabId: 1 })
    await chrome[ns].setIcon({ imageData: { 16: image(16), 32: image(32) } })
    await chrome[ns].setIcon({ path: 'i.png' })
    expect(calls()).toEqual([
      ['browserAction.setIcon', { imageData: 'data:16', tabId: 1 }],
      ['browserAction.setIcon', { imageData: { 16: 'data:16', 32: 'data:32' } }],
      ['browserAction.setIcon', { path: 'i.png' }]
    ])
  })

  it('draws off screen in a worker, and keeps the order of icons asked', async () => {
    class OffscreenCanvas {
      getContext (): object { return { putImageData: () => {} } }
      async convertToBlob (): Promise<Blob> { return new Blob(['ab']) }
    }
    const { chrome } = page({ worker: true, globals: { OffscreenCanvas } })
    const done = vi.fn()
    const first = chrome.action.setIcon({ imageData: image(16) })
    await Promise.all([first, chrome.action.setIcon({ path: 'i.png' }, done)])
    expect(calls().filter(([name]) => name !== 'runtime.takeInstalled')).toEqual([
      ['browserAction.setIcon', { imageData: 'data:image/png;base64,YWI=' }],
      ['browserAction.setIcon', { path: 'i.png' }]
    ])
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('sends null when there is no 2d context', async () => {
    const document = { createElement: () => ({ getContext: () => null }) }
    await page({ globals: { document } }).chrome.action.setIcon({ imageData: image(16) })
    expect(calls()).toEqual([['browserAction.setIcon', { imageData: null }]])
  })
})

describe('chrome.contextMenus', () => {
  it('numbers entries, returns the id at once and leaves the caller\'s object alone', () => {
    const { chrome } = page()
    const onclick = vi.fn()
    const properties = { title: 'a', onclick }
    expect(chrome.contextMenus.create(properties)).toBe('1')
    expect(chrome.contextMenus.create({ title: 'b' })).toBe('2')
    expect(chrome.contextMenus.create({ id: 'mine' })).toBe('mine')
    expect(properties).toEqual({ title: 'a', onclick })
    expect(calls()[0]).toEqual(['contextMenus.create', { title: 'a', id: '1' }])
  })

  it('calls onclick only for its entry and only with a tab, until the entry is removed', async () => {
    const { chrome } = page()
    const onclick = vi.fn()
    const other = vi.fn()
    chrome.contextMenus.create({ id: 'a', onclick })
    chrome.contextMenus.create({ id: 'b', onclick: other })
    deliver('contextMenus.onClicked', { menuItemId: 'a' })
    deliver('contextMenus.onClicked', { menuItemId: 'a' }, { id: 1 })
    expect(onclick.mock.calls).toEqual([[{ menuItemId: 'a' }, { id: 1 }]])
    await chrome.contextMenus.remove('a')
    deliver('contextMenus.onClicked', { menuItemId: 'a' }, { id: 1 })
    expect(onclick).toHaveBeenCalledTimes(1)
    await chrome.contextMenus.removeAll()
    deliver('contextMenus.onClicked', { menuItemId: 'b' }, { id: 1 })
    expect(other).not.toHaveBeenCalled()
  })

  it('gives create\'s callback to the call', async () => {
    const callback = vi.fn()
    page().chrome.contextMenus.create({ id: 'x' }, callback)
    await settle()
    expect(callback).toHaveBeenCalledTimes(1)
  })
})

describe('chrome.tabs.executeScript', () => {
  it('passes a given tab id to Electron\'s own, and finds the tab in front without one', async () => {
    const native = vi.fn()
    const { chrome } = page({ chrome: { tabs: { executeScript: native } } })
    const callback = vi.fn()
    chrome.tabs.executeScript(4, { code: 'x' }, callback)
    expect(native).toHaveBeenLastCalledWith(4, { code: 'x' }, callback)
    invoke.mockResolvedValue([{ id: 9 }])
    await chrome.tabs.executeScript({ code: 'y' }, callback)
    expect(native).toHaveBeenLastCalledWith(9, { code: 'y' }, callback)
    expect(calls()).toEqual([['tabs.query', { active: true, windowId: -2 }]])
  })

  it.each([null, undefined])('takes %s for the tab id as the tab in front, the other arguments in their places', async (none) => {
    const native = vi.fn()
    const callback = vi.fn()
    invoke.mockResolvedValue([{ id: 9 }])
    await page({ chrome: { tabs: { executeScript: native } } }).chrome.tabs.executeScript(none, { code: 'y' }, callback)
    expect(native).toHaveBeenLastCalledWith(9, { code: 'y' }, callback)
  })

  it('calls back and runs nothing when no tab is in front', async () => {
    const native = vi.fn()
    const callback = vi.fn()
    invoke.mockResolvedValue([])
    await page({ chrome: { tabs: { executeScript: native } } }).chrome.tabs.executeScript({ code: 'y' }, callback)
    expect(native).not.toHaveBeenCalled()
    expect(callback).toHaveBeenCalled()
  })
})

describe('chrome.runtime.connectNative', () => {
  const refuse = (): void => {
    invoke.mockRejectedValue(new Error(`Error invoking remote method '${CALL}': Error: Native messaging is not supported in Orivon`))
  }

  it('returns a port at once and disconnects it with main\'s words', async () => {
    refuse()
    const { chrome } = page()
    const port = chrome.runtime.connectNative('app')
    const seen: unknown[] = []
    port.onDisconnect.addListener((given: unknown) => { seen.push(given === port, chrome.runtime.lastError?.message) })
    port.onMessage.addListener(() => { seen.push('message') })
    expect(port.name).toBe('')
    await settle()
    expect(seen).toEqual([true, 'Native messaging is not supported in Orivon'])
    expect(chrome.runtime.lastError).toBeUndefined()
    expect(calls()).toEqual([['runtime.connectNative', '01'.repeat(16), 'app']])
    expect(() => port.postMessage({})).not.toThrow()
  })

  it('tells main of the page\'s own disconnect once, and fires nothing to the page that asked', async () => {
    refuse()
    const port = page().chrome.runtime.connectNative('app')
    const listener = vi.fn()
    port.onDisconnect.addListener(listener)
    port.disconnect()
    port.disconnect()
    await settle()
    expect(listener).not.toHaveBeenCalled()
    expect(calls().map(([name]) => name)).toEqual(['runtime.connectNative', 'runtime.disconnectNative'])
  })
})

describe('answers from the page', () => {
  it('reads every privacy setting as one no extension controls, and changes nothing', async () => {
    const { privacy } = page().chrome
    const callback = vi.fn()
    await expect(privacy.network.webRTCIPHandlingPolicy.get({})).resolves.toEqual({ value: 'default', levelOfControl: 'not_controllable' })
    expect(privacy.services.passwordSavingEnabled.get({}, callback)).toBeUndefined()
    await expect(privacy.websites.hyperlinkAuditingEnabled.set({ value: false })).resolves.toBeUndefined()
    await settle()
    expect(callback).toHaveBeenCalledWith({ value: true, levelOfControl: 'not_controllable' })
    privacy.network.networkPredictionEnabled.onChange.removeListener(() => {})
    expect(invoke).not.toHaveBeenCalled()
  })

  it('fills in i18n only where Electron has no getMessage, for manifest version 3', async () => {
    const { i18n } = page().chrome
    expect(i18n.getUILanguage()).toBe('en-US')
    expect(i18n.getMessage('name')).toBe('name')
    const callback = vi.fn()
    await expect(i18n.getAcceptLanguages()).resolves.toEqual(['en-US'])
    i18n.getAcceptLanguages(callback)
    await settle()
    expect(callback).toHaveBeenCalledWith(['en-US'])
    const native = { getMessage: () => 'own' }
    expect(page({ chrome: { i18n: native } }).chrome.i18n).toBe(native)
    expect(inject({ manifest: { manifest_version: 2 } }).chrome.i18n).toBeUndefined()
  })
})
