// The menu of a right-click on a button: the browser's own template, or the platform's small one.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { A, extensionOf, rig } from './action-fixtures.js'

const shown: Array<{ template: any[], at: unknown }> = []
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: (template: any[]) => ({ popup: (at: unknown) => { shown.push({ template, at }) } }) },
  nativeImage: {},
  session: {}
}))
vi.mock('../../popup/popup.js', async () => ({ createPopup: (await import('./action-fake-popup.js')).fakeCreatePopup }))

const rightClick = (r: any, extensionId = A): void => { r.press({ kind: 'contextmenu', extensionId, anchor: { x: 10.7, y: 20, width: 30, height: 5 } }) }
const labels = (): unknown[] => shown[0]!.template.map((item) => item.label ?? item.type)

beforeEach(() => { shown.length = 0 })

describe('the menu of a button', () => {
  it('is what the browser builds from the extension\'s own items, under the button, and counts as no use', () => {
    const recorder = vi.fn()
    const build = vi.fn(() => [{ label: 'Mine' }])
    const r = rig({ policy: { buildActionMenu: build, recordInvocation: recorder } })
    r.menus.actionItems.mockReturnValue([{ label: 'own' }])
    r.tab(10)
    rightClick(r)
    expect(r.menus.actionItems).toHaveBeenCalledWith(A, r.main)
    expect(build).toHaveBeenCalledWith(A, [{ label: 'own' }], r.session)
    expect(shown).toEqual([{ template: [{ label: 'Mine' }], at: { x: 10, y: 25, window: r.main } }])
    expect(recorder).not.toHaveBeenCalled()
  })

  it('is otherwise the name, the items, and Options, each opening a tab', async () => {
    const r = rig({ extensions: [extensionOf(A, { options_ui: { page: 'o.html' }, homepage_url: 'https://a.example/' })] })
    r.menus.actionItems.mockReturnValue([{ label: 'own' }])
    rightClick(r)
    expect(labels()).toEqual(['Alpha', 'separator', 'own', 'separator', 'Options'])
    shown[0]!.template[0].click()
    shown[0]!.template[4].click()
    expect(r.record.createTab.mock.calls).toEqual([[{ url: 'https://a.example/', windowId: 1 }], [{ url: `chrome-extension://${A}/o.html`, windowId: 1 }]])
  })

  it('has Options disabled without a page of its own, and never opens a homepage that is no web address', () => {
    const r = rig({ extensions: [extensionOf(A, { options_page: 'https://evil.example/', homepage_url: 'file:///etc/passwd' })] })
    rightClick(r)
    expect(labels()).toEqual(['Alpha', 'separator', 'Options'])
    expect(shown[0]!.template[2].enabled).toBe(false)
    shown[0]!.template[0].click()
    expect(r.record.createTab).toHaveBeenCalledWith({ url: `https://chrome.google.com/webstore/detail/${A}`, windowId: 1 })
  })

  it('logs a tab that could not be opened', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = rig()
    r.record.createTab.mockRejectedValue(new Error('no window'))
    rightClick(r)
    shown[0]!.template[0].click()
    await Promise.resolve()
    await Promise.resolve()
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('is refused for an extension that is not loaded', () => {
    expect(() => { rightClick(rig(), 'c'.repeat(32)) }).toThrow(`Unregistered extension '${'c'.repeat(32)}'`)
  })
})
