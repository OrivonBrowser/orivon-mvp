// chrome.action's values: per tab and general, what is refused, and what a new document drops.
import { describe, expect, it, vi } from 'vitest'
import { A, B, extensionOf, rig } from './action-fixtures.js'
import { cssColor, toToolbar } from '../action-values.js'

vi.mock('electron', () => ({ Menu: {}, nativeImage: {}, session: {} }))
vi.mock('../../popup/popup.js', async () => ({ createPopup: (await import('./action-fake-popup.js')).fakeCreatePopup }))

describe('chrome.action values', () => {
  it('keeps a value set for one tab, and one set for every tab', () => {
    const r = rig()
    r.call('setTitle', { title: 'every tab' })
    r.call('setTitle', { tabId: 7, title: 'this tab' })
    r.call('setBadgeText', { tabId: 7, text: '3' })
    r.call('setBadgeBackgroundColor', { color: [0, 0, 0, 255] })
    r.call('setIcon', { tabId: 7, path: { 16: 'icon.png' } })
    expect(r.actions.listAll(7)[0]).toMatchObject({ title: 'this tab', badge: '3' })
    expect(r.call('getTitle', { tabId: 7 })).toBe('this tab')
    expect(r.call('getTitle', {})).toBe('every tab')
    expect(r.call('getTitle')).toBe('every tab')
    expect(r.call('getBadgeBackgroundColor', { tabId: 7 })).toEqual([0, 0, 0, 255])
  })

  it('takes a null or zero tab as every tab, and a missing value as the default', () => {
    const r = rig()
    r.call('setBadgeText', { tabId: null, text: '1' })
    expect(r.call('getBadgeText', {})).toBe('1')
    r.call('setBadgeText', { text: null })
    expect(r.call('getBadgeText', {})).toBeUndefined()
    r.call('setTitle', { tabId: 0, title: 't' })
    expect(r.call('getTitle', {})).toBe('t')
    r.call('setTitle', {})
    expect(r.call('getTitle', {})).toBe('Alpha')
  })

  it("answers the general value for a property the tab has none of, and lets the tab's own '' win", () => {
    const r = rig()
    r.call('setTitle', { title: 'every tab' })
    r.call('setBadgeText', { text: '9' })
    r.call('setBadgeText', { tabId: 7, text: '' })
    expect(r.call('getTitle', { tabId: 7 })).toBe('every tab')
    expect(r.call('getBadgeText', { tabId: 7 })).toBe('')
    r.call('setBadgeText', { tabId: 7, text: null })
    expect(r.call('getBadgeText', { tabId: 7 })).toBe('9')
  })

  it.each(['name', '7', 1.5, {}, Number.NaN])('refuses the tab %j and changes nothing', (tabId) => {
    const r = rig()
    for (const name of ['setTitle', 'setBadgeText', 'setPopup', 'setBadgeBackgroundColor', 'setIcon']) {
      expect(() => r.call(name, { tabId, title: 't', text: 't', popup: 'p.html', color: 'red', path: 'i.png' })).toThrow(new TypeError('tabId must be an integer'))
    }
    for (const name of ['getTitle', 'getBadgeText', 'getPopup', 'getBadgeBackgroundColor']) expect(() => r.call(name, { tabId })).toThrow(/tabId/)
    expect(r.call('getTitle')).toBe('Alpha')
    expect(r.call('getBadgeText')).toBeUndefined()
  })

  it.each([
    ['setTitle', 'title', 5], ['setBadgeText', 'text', {}], ['setPopup', 'popup', ['a']], ['setBadgeBackgroundColor', 'color', 3],
    ['setBadgeBackgroundColor', 'color', ['red']]
  ])('refuses %s with %s of another type', (name, property, value) => {
    expect(() => rig().call(name, { [property]: value })).toThrow(new TypeError(`${property} has a type chrome.action does not take`))
  })

  it('makes no button for an extension whose manifest declares none', () => {
    const r = rig({ extensions: [extensionOf(A, { action: undefined }), extensionOf(B, { manifest_version: 2 })] })
    r.call('setBadgeText', { text: '1' })
    r.actions.setBadgeText(A, 7, '2')
    expect(r.call('getBadgeText')).toBeUndefined()
    expect(r.actions.listAll()).toEqual([])
  })

  it('starts from the manifest, a browser_action too, and again after a reload', () => {
    const manifest = { manifest_version: 2, action: undefined, browser_action: { default_title: 'Mine', default_popup: 'p.html' } }
    const r = rig({ extensions: [extensionOf(A, manifest)] })
    expect(r.call('getTitle')).toBe('Mine')
    expect(r.call('getPopup')).toBe('p.html')
    r.call('setTitle', { title: 'changed' })
    r.call('setTitle', { tabId: 7, title: 'tab' })
    r.sessionEvents.emit('extension-unloaded', {}, extensionOf(A, manifest))
    r.sessionEvents.emit('extension-loaded', {}, extensionOf(A, manifest))
    expect(r.call('getTitle', { tabId: 7 })).toBe('Mine')
  })

  it('answers getUserSettings until the browser does', () => {
    expect(rig().call('getUserSettings')).toEqual({ isOnToolbar: true })
  })

  it('gives the toolbar a colour only as CSS writes one', () => {
    expect(cssColor([255, 0, 0, 255])).toBe('rgba(255, 0, 0, 1)')
    expect(cssColor([0, 0, 0])).toBe('rgba(0, 0, 0, 1)')
    expect(cssColor('#f00')).toBe('#f00')
    expect(cssColor('rgb(1 2 3 / 50%)')).toBe('rgb(1 2 3 / 50%)')
    expect(cssColor('url(https://a.example/x)')).toBeUndefined()
    expect(cssColor('u\\72l(x)')).toBeUndefined()
    expect(cssColor([1, 2])).toBeUndefined()
  })

  it.each([
    [[0, 0, 0, 0]], [[255, 0, 0, 0]], ['transparent'], ['#0000'], ['#ff000000'],
    ['rgba(0, 0, 0, 0)'], ['rgb(1 2 3 / 0%)'], ['hsla(0, 0%, 0%, 0.0)']
  ])('counts %j as no colour, over the general one too', (color) => {
    expect(toToolbar({ color }).color).toBe('')
  })

  it('keeps a colour that shows at all', () => {
    for (const color of [[0, 0, 0, 1], '#000f', '#00000001', 'rgba(0, 0, 0, 0.5)', 'rgb(0, 0, 0)', 'hsl(0, 0%, 0%)', '#000']) {
      expect(toToolbar({ color }).color).not.toBe('')
    }
  })
})

describe('a tab that goes to another document', () => {
  it('drops what was set for that tab, and keeps what was set for every tab and for others', () => {
    const r = rig()
    const tab = r.tab(7)
    r.call('setTitle', { title: 'every tab' })
    r.call('setTitle', { tabId: 7, title: 'this page' })
    r.call('setBadgeText', { tabId: 7, text: '3' })
    r.call('setPopup', { tabId: 7, popup: 'x.html' })
    r.call('setBadgeBackgroundColor', { tabId: 7, color: 'red' })
    r.call('setIcon', { tabId: 7, path: 'i.png' })
    r.call('setTitle', { tabId: 8, title: 'another tab' })
    r.call('setTitle', { tabId: 7, title: 'also here' }, B)
    tab.emit('did-navigate')
    expect(r.call('getTitle', { tabId: 7 })).toBe('every tab')
    expect(r.call('getTitle', { tabId: 7 }, B)).toBe('Beta')
    expect(r.call('getBadgeText', { tabId: 7 })).toBeUndefined()
    expect(r.call('getPopup', { tabId: 7 })).toBeUndefined()
    expect(r.call('getBadgeBackgroundColor', { tabId: 7 })).toBeUndefined()
    expect(r.call('getTitle', { tabId: 8 })).toBe('another tab')
    expect(r.toolbarCall('state').actions[0].tabs[7]).toBeUndefined()
  })

  it("keeps a badge the browser set, until the extension sets that tab's badge itself", () => {
    const r = rig()
    const tab = r.tab(7)
    r.call('setTitle', { tabId: 7, title: 'gone' })
    r.actions.setBadgeText(A, 7, '1')
    tab.emit('did-navigate')
    expect(r.call('getBadgeText', { tabId: 7 })).toBe('1')
    expect(r.call('getTitle', { tabId: 7 })).toBe('Alpha')
    r.call('setBadgeText', { tabId: 7, text: 'own' })
    tab.emit('did-navigate')
    expect(r.call('getBadgeText', { tabId: 7 })).toBeUndefined()
  })

  it('is watched once, keeps its values when added again, and loses them when removed', () => {
    const r = rig()
    const tab = r.tab(7)
    r.call('setBadgeText', { tabId: 7, text: '3' })
    r.notices.emit('tab-added', tab, r.window(2))
    expect(tab.count('did-navigate')).toBe(1)
    expect(tab.count('did-navigate-in-page')).toBe(0)
    expect(r.call('getBadgeText', { tabId: 7 })).toBe('3')
    r.notices.emit('tab-removed', 7, 1, false)
    expect(r.call('getBadgeText', { tabId: 7 })).toBeUndefined()
  })
})
