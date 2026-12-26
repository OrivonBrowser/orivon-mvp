// What the toolbar is told: its state per window, the lists the browser reads, and when it is told to ask again.
import { describe, expect, it, vi } from 'vitest'
import { A, B, extensionOf, fakeContents, rig } from './action-fixtures.js'

vi.mock('electron', () => ({ Menu: {}, nativeImage: {}, session: {} }))
vi.mock('../../popup/popup.js', async () => ({ createPopup: (await import('./action-fake-popup.js')).fakeCreatePopup }))

const told = async (): Promise<void> => { await Promise.resolve() }

describe("the toolbar's calls", () => {
  it('are registered where no extension can reach them', () => {
    const r = rig()
    expect([...r.toolbarCalls.keys()].sort()).toEqual(['press', 'state', 'unwatch', 'watch'])
    for (const name of ['state', 'press', 'watch', 'unwatch', 'getState', 'activate', 'addObserver', 'removeObserver']) {
      expect(r.handlers.has(name) || r.handlers.has(`browserAction.${name}`)).toBe(false)
    }
  })

  it('answer the tab in front of the window asking, and the last focused one to an unknown caller', () => {
    const r = rig()
    const other = r.window(2)
    const otherToolbar = fakeContents(101)
    r.toolbarWindows.set(otherToolbar, other)
    r.tab(10)
    r.tab(20, other)
    expect(r.toolbarCall('state').activeTabId).toBe(10)
    expect(r.toolbarCall('state', undefined, otherToolbar).activeTabId).toBe(20)
    r.state.current = other
    expect(r.toolbarCall('state', undefined, fakeContents(102)).activeTabId).toBe(20)
    r.front.delete(r.main)
    expect('activeTabId' in r.toolbarCall('state')).toBe(false)
  })

  it('order by name whatever was made first, carry its first letter, and only what is set', () => {
    const r = rig({ extensions: [extensionOf(A, {}, 'zeta tools'), extensionOf(B, {}, ' alpha tools')] })
    r.call('setBadgeText', { tabId: 7, text: '' })
    r.call('setBadgeBackgroundColor', { color: [0, 0, 255, 255] })
    expect(r.actions.list().map((entry: { id: string }) => entry.id)).toEqual([B, A])
    expect(r.toolbarCall('state').actions).toEqual([
      { id: B, letter: 'A', title: ' alpha tools', tabs: {} },
      { id: A, letter: 'Z', title: 'zeta tools', color: 'rgba(0, 0, 255, 1)', tabs: { 7: { text: '' } } }
    ])
  })

  it('order and letter the buttons from the names read when they were made', () => {
    const r = rig()
    const read = vi.spyOn(r.session.extensions, 'getExtension')
    r.toolbarCall('state')
    r.actions.list()
    r.actions.listAll()
    expect(read).not.toHaveBeenCalled()
  })

  it('leave out an extension the visibility check hides, in the list too but not in listAll', () => {
    const r = rig({ policy: { showsAction: (id) => id === B } })
    r.call('setPopup', { popup: 'p.html' })
    r.call('setBadgeText', { text: '7' })
    r.call('setBadgeText', { tabId: 5, text: 'tab' }, B)
    r.call('setTitle', { tabId: 5, title: 'Beta here' }, B)
    r.call('setPopup', { tabId: 5, popup: 'p.html' }, B)
    expect(r.toolbarCall('state').actions.map((entry: { id: string }) => entry.id)).toEqual([B])
    r.call('setTitle', {}, B)
    expect(r.actions.list()).toEqual([{ id: B, title: 'Beta', hasPopup: false }])
    expect(r.actions.listAll()).toEqual([{ id: A, title: 'Alpha', hasPopup: true, badge: '7' }, { id: B, title: 'Beta', hasPopup: false, badge: '' }])
    expect(r.actions.listAll(5)[1]).toEqual({ id: B, title: 'Beta here', hasPopup: true, badge: 'tab' })
  })
})

describe('telling the toolbars', () => {
  it('tells each once for the changes of one tick, and stops after unwatch or destroy', async () => {
    const r = rig()
    const other = fakeContents(101)
    r.toolbarCall('watch')
    r.toolbarCall('watch')
    r.toolbarCall('watch', undefined, other)
    r.actions.notifyChanged()
    r.actions.notifyChanged()
    await told()
    expect(r.toolbar.send).toHaveBeenCalledTimes(1)
    expect(r.toolbar.send).toHaveBeenCalledWith('orivon-extensions:toolbar-changed')
    expect(r.toolbar.count('destroyed')).toBe(1)
    r.toolbarCall('unwatch')
    other.destroyed = true
    r.actions.notifyChanged()
    await told()
    expect(r.toolbar.send).toHaveBeenCalledTimes(1)
    expect(other.send).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a set', (r: any) => r.call('setTitle', { title: 't' })],
    ['an icon', (r: any) => r.call('setIcon', { path: 'i.png' })],
    ["the browser's badge", (r: any) => r.actions.setBadgeText(A, 7, '1')],
    ['another tab in front', (r: any) => r.notices.emit('front-changed', r.main, undefined)],
    ['a tab removed', (r: any) => r.notices.emit('tab-removed', 7, 1, false)],
    ['an extension loaded', (r: any) => r.sessionEvents.emit('extension-loaded', {}, extensionOf(A))],
    ['an extension unloaded', (r: any) => { r.actions.list(); r.call('getTitle'); r.sessionEvents.emit('extension-unloaded', {}, extensionOf(A)) }]
  ])('happens after %s', async (_what, change) => {
    const r = rig()
    await told()
    r.toolbarCall('watch')
    change(r)
    await told()
    expect(r.toolbar.send).toHaveBeenCalledTimes(1)
  })

  it("happens when a new document drops a tab's values, and not when there were none", async () => {
    const r = rig()
    const tab = r.tab(7)
    await told()
    r.toolbarCall('watch')
    tab.emit('did-navigate')
    await told()
    expect(r.toolbar.send).not.toHaveBeenCalled()
    r.call('setTitle', { tabId: 7, title: 't' })
    await told()
    tab.emit('did-navigate')
    await told()
    expect(r.toolbar.send).toHaveBeenCalledTimes(2)
  })
})
