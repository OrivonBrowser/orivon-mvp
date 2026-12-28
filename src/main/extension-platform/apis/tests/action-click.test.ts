// A click, whoever starts it: what it acts on, what counts as a use of the extension, and the one popup.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { A, ANCHOR, B, extensionOf, popups, rig } from './action-fixtures.js'
import { popupUrl } from '../action-click.js'
import { readPress } from '../action.js'

vi.mock('electron', () => ({ Menu: {}, nativeImage: {}, session: {} }))
vi.mock('../../popup/popup.js', async () => ({ createPopup: (await import('./action-fake-popup.js')).fakeCreatePopup }))

const recorder = vi.fn()
const interceptor = vi.fn(() => false)
const make = (options: { popup?: boolean, policy?: object, manifest?: object } = {}): any => rig({
  extensions: [extensionOf(A, { action: options.popup === false ? {} : { default_popup: 'popup.html' }, ...options.manifest }), extensionOf(B)],
  policy: { recordInvocation: recorder, takesClick: interceptor, ...options.policy }
})
const open = (r: any): any => r.actions.openPopup()

beforeEach(() => { recorder.mockClear(); interceptor.mockClear(); interceptor.mockImplementation(() => false) })

describe('a popup the browser could not give its rules', () => {
  it('does not open', () => {
    const r = make()
    r.popupCreated.mockImplementationOnce(() => { throw new Error('no rules') })
    r.tab(10)
    expect(() => { r.press() }).toThrow('no rules')
    expect(popups.at(-1)!.isDestroyed()).toBe(true)
    expect(open(r)).toBeUndefined()
  })
})

describe('a click over a tab of the session', () => {
  it('acts on the tab now in front, whatever tab the button names', () => {
    const r = make()
    r.tab(10)
    const second = r.tab(11)
    r.press({ tabId: 10 })
    expect(recorder).toHaveBeenCalledWith(A, second)
    expect(interceptor).toHaveBeenCalledWith(A, second, r.main)
    expect(open(r).tabId).toBe(11)
    expect(popups[0]!.request).toMatchObject({ url: `chrome-extension://${A}/popup.html`, parent: r.main, anchorRect: ANCHOR, extensionId: A })
    expect(r.popupCreated).toHaveBeenCalledWith(popups[0])
    expect(r.actions.popupParentOf(popups[0]!.webContents)).toBe(r.main)
  })

  it("uses the tab's own popup, and none for a tab that set ''", () => {
    const r = make()
    r.tab(10)
    r.call('setPopup', { tabId: 10, popup: 'other.html' })
    r.press()
    expect(popups[0]!.request.url).toBe(`chrome-extension://${A}/other.html`)
    r.press()
    r.call('setPopup', { tabId: 10, popup: '' })
    r.press()
    expect(popups).toHaveLength(1)
    expect(r.router.send).toHaveBeenCalledWith(A, 'browserAction.onClicked', { id: 10 })
  })

  it('sends onClicked with the tab as the extension may see it, to that extension alone', () => {
    const r = make({ popup: false })
    const tab = r.tab(10)
    r.press()
    expect(r.details.asInvoked).toHaveBeenCalledWith(r.extensions.get(A), tab)
    expect(r.router.send.mock.calls).toEqual([[A, 'browserAction.onClicked', { id: 10 }]])
  })

  it('stops after the use is counted when the browser takes the click', () => {
    const r = make()
    r.tab(10)
    interceptor.mockReturnValue(true)
    r.press()
    expect(recorder).toHaveBeenCalledTimes(1)
    expect(popups).toHaveLength(0)
    expect(r.router.send).not.toHaveBeenCalled()
  })

  it('closes its own popup on the next click, and replaces another extension\'s', () => {
    const r = make()
    r.tab(10)
    r.press()
    r.press()
    expect(popups).toHaveLength(1)
    expect(popups[0]!.isDestroyed()).toBe(true)
    expect(open(r)).toBeUndefined()
    r.press()
    r.call('setPopup', { popup: 'b.html' }, B)
    r.press({ extensionId: B })
    expect(popups[1]!.isDestroyed()).toBe(true)
    expect(open(r).popup.extensionId).toBe(B)
  })

  it.each([
    ['a mouse', ['mouseDown'], []],
    ['a finger', ['touchStart'], ['gestureTapDown']],
    ['a finger where only the tap is told', ['gestureTapDown'], []]
  ])('does not reopen a popup that the press itself closed: %s', (_name, before, after) => {
    const r = make()
    r.tab(10)
    r.toolbarCall('watch')
    r.press()
    for (const type of before) r.toolbar.emit('input-event', {}, { type })
    popups[0]!.destroy()
    for (const type of after) r.toolbar.emit('input-event', {}, { type })
    r.press()
    expect(popups).toHaveLength(1)
    r.press()
    expect(popups).toHaveLength(2)
  })

  it('closes a popup still open at the press once, and opens for a press after a key or another extension', () => {
    const r = make()
    r.tab(10)
    r.toolbarCall('watch')
    r.press()
    r.toolbar.emit('input-event', {}, { type: 'mouseDown' })
    r.press()
    expect(popups[0]!.isDestroyed()).toBe(true)
    expect(popups).toHaveLength(1)
    r.press()
    r.toolbar.emit('input-event', {}, { type: 'mouseDown' })
    popups[1]!.destroy()
    r.toolbar.emit('input-event', {}, { type: 'keyDown' })
    r.press()
    expect(popups).toHaveLength(3)
    r.toolbar.emit('input-event', {}, { type: 'mouseDown' })
    r.call('setPopup', { popup: 'b.html' }, B)
    r.press({ extensionId: B })
    expect(popups).toHaveLength(4)
  })

  it('closes the popup a turn after its extension is unloaded, and reports none meanwhile', async () => {
    const r = make()
    r.tab(10)
    r.press()
    r.sessionEvents.emit('extension-unloaded', {}, extensionOf(A))
    expect(popups[0]!.isDestroyed()).toBe(false)
    expect(open(r)).toBeUndefined()
    await new Promise((resolve) => setImmediate(resolve))
    expect(popups[0]!.isDestroyed()).toBe(true)
  })

  it('records nothing and opens nothing for an extension with no button', () => {
    const r = make()
    r.tab(10)
    r.press({ extensionId: 'c'.repeat(32) })
    expect(recorder).not.toHaveBeenCalled()
    expect(popups).toHaveLength(0)
  })
})

describe('a click over a page no session tracks', () => {
  it('opens the popup in the toolbar\'s window with no tab, ignoring the id it holds', () => {
    const r = make()
    r.tab(10)
    r.front.delete(r.main)
    r.press({ tabId: 10 })
    expect(recorder).not.toHaveBeenCalled()
    expect(interceptor).toHaveBeenCalledWith(A, undefined, r.main)
    expect(open(r).tabId).toBe(-1)
    expect(popups[0]!.request.parent).toBe(r.main)
  })

  it('tells nobody when the action has no popup, and the browser may still take it', () => {
    const r = make({ popup: false })
    r.press()
    expect(interceptor).toHaveBeenCalledWith(A, undefined, r.main)
    expect(r.router.send).not.toHaveBeenCalled()
  })

  it('refuses a window with a tab of another session in front, and says so', () => {
    const r = make()
    r.state.frontTracked = true
    expect(() => { r.press() }).toThrow('Unable to get active tab')
    expect(() => { r.actions.activate(A, r.main, ANCHOR) }).toThrow('Unable to get active tab')
    expect(popups).toHaveLength(0)
    expect(recorder).not.toHaveBeenCalled()
    expect(interceptor).not.toHaveBeenCalled()
  })
})

describe('a click that names no window', () => {
  it('reads the tab id it names, else the last window\'s tab', () => {
    const r = make()
    const second = r.window(2)
    r.tab(10, second)
    r.press({ tabId: 10 }, { })
    expect(open(r).tabId).toBe(10)
    expect(popups[0]!.request.parent).toBe(second)
    r.press({}, {})
    r.state.current = second
    r.press({ tabId: -1 }, {})
    expect(popups).toHaveLength(2)
  })

  it('refuses a tab nothing tracks, and no tab at all, a toolbar whose window is gone included', () => {
    const r = make()
    expect(() => { r.press({ tabId: 99 }, {}) }).toThrow('Unable to get active tab')
    expect(() => { r.press({}, {}) }).toThrow('Unable to get active tab')
    r.main.destroyed = true
    expect(() => { r.press() }).toThrow('Unable to get active tab')
    expect(recorder).not.toHaveBeenCalled()
  })

  it('refuses a popup whose tab has no window left', () => {
    const r = make()
    const second = r.window(2)
    r.tab(10, second)
    second.destroyed = true
    expect(() => { r.press({ tabId: 10 }, {}) }).toThrow('Unable to get BrowserWindow from active tab')
  })
})

describe('a click the browser starts', () => {
  it('counts like one on the button, and does nothing for a window that is gone', () => {
    const r = make()
    const tab = r.tab(10)
    r.actions.activate(A, r.main, ANCHOR)
    expect(recorder).toHaveBeenCalledWith(A, tab)
    expect(open(r).tabId).toBe(10)
    r.main.destroyed = true
    r.actions.activate(B, r.main, ANCHOR)
    expect(recorder).toHaveBeenCalledTimes(1)
    expect(popups).toHaveLength(1)
  })
})

describe('chrome.action.openPopup', () => {
  it('opens at the anchor the browser names, for the tab in front then, and counts nothing', async () => {
    const rect = { x: 700, y: 36, width: 28, height: 28 }
    const anchor = vi.fn(async () => { r.tab(11); return rect })
    const r = make({ policy: { popupAnchor: anchor } })
    r.tab(10)
    await r.call('openPopup')
    expect(anchor).toHaveBeenCalledWith(A, r.main)
    expect(popups[0]!.request.anchorRect).toEqual(rect)
    expect(open(r).tabId).toBe(11)
    expect(recorder).not.toHaveBeenCalled()
    expect(interceptor).not.toHaveBeenCalled()
  })

  it.each([
    ['no answer', async () => undefined],
    ['a failure', async () => { throw new Error('reloading') }]
  ])('uses the window\'s top right corner after %s', async (_what, popupAnchor) => {
    const r = make({ policy: { popupAnchor } })
    await r.call('openPopup')
    expect(popups[0]!.request.anchorRect).toEqual({ x: 736, y: 0, width: 64, height: 64 })
    expect(open(r).tabId).toBe(-1)
  })

  it('takes the window named, the current one for -2, and does nothing for a window that is not there', async () => {
    const r = make()
    const second = r.window(2)
    await r.call('openPopup', { windowId: 2 })
    expect(popups[0]!.request.parent).toBe(second)
    await r.call('openPopup', { windowId: 99 })
    second.destroyed = true
    await r.call('openPopup', { windowId: 2 })
    expect(popups).toHaveLength(1)
    await r.call('openPopup', { windowId: -2 }, B)
    await r.call('openPopup', { windowId: -2 })
    expect(popups.at(-1)!.request.parent).toBe(r.main)
  })

  it('opens nothing over a tab of another session, before or after the anchor is found, or once the window is gone', async () => {
    const r = make()
    r.state.frontTracked = true
    await r.call('openPopup')
    const late = make({ policy: { popupAnchor: async () => { late.state.frontTracked = true; return undefined } } })
    await late.call('openPopup')
    const gone = make({ policy: { popupAnchor: async () => { gone.main.destroyed = true; return undefined } } })
    await gone.call('openPopup')
    expect(popups).toHaveLength(0)
  })

  it('opens nothing without a popup, and sends onClicked when there is a tab', async () => {
    const r = make({ popup: false })
    await r.call('openPopup')
    expect(r.router.send).not.toHaveBeenCalled()
    r.tab(10)
    await r.call('openPopup')
    expect(popups).toHaveLength(0)
    expect(r.router.send).toHaveBeenCalledWith(A, 'browserAction.onClicked', { id: 10 })
  })
})

describe('the address of a popup', () => {
  it("is one of the extension's own pages or nothing", () => {
    expect(popupUrl(A, 'popup.html')).toBe(`chrome-extension://${A}/popup.html`)
    expect(popupUrl(A, `chrome-extension://${A}/sub/popup.html`)).toBe(`chrome-extension://${A}/sub/popup.html`)
    for (const other of ['https://evil.example/p.html', 'file:///etc/passwd', 'data:text/html,x', `chrome-extension://${B}/p.html`, `//${B}/p.html`, '', undefined]) {
      expect(popupUrl(A, other)).toBeUndefined()
    }
  })
})

describe('a press from the toolbar', () => {
  const good = { kind: 'click', extensionId: A, tabId: -1, anchor: ANCHOR }
  it('is read only in its shape', () => {
    expect(readPress({ ...good, alignment: 'right' })).toEqual({ ...good, alignment: 'right' })
    for (const bad of [undefined, 'click', { ...good, kind: 'drag' }, { ...good, extensionId: 3 }, { ...good, tabId: '1' }, { ...good, tabId: 1.5 },
      { ...good, anchor: null }, { ...good, anchor: { x: 1, y: 2, width: 3 } }, { ...good, anchor: { ...ANCHOR, x: Number.NaN } }]) {
      expect(readPress(bad)).toBeUndefined()
    }
  })

  it('does nothing otherwise', () => {
    const r = make()
    r.tab(10)
    r.toolbarCall('press', { kind: 'click', extensionId: A })
    expect(recorder).not.toHaveBeenCalled()
    expect(popups).toHaveLength(0)
  })
})
