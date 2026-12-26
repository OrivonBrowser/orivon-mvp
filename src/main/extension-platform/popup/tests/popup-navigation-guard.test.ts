import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app, fakeHost, FakePage, FakeWindow, pageOf, request, resetFakes, settle, turn } from './fake-electron.js'

vi.mock('electron', async () => (await import('./fake-electron.js')).electronFake)

const { createPopup } = await import('../popup.js')

beforeEach(resetFakes)

/** A popup opened while `tab` is navigating, in a window that also holds a toolbar. */
async function openedOver () {
  const tab = new FakePage()
  const toolbar = new FakePage()
  const parent = new FakeWindow()
  parent.contentView.children.push({ webContents: toolbar, children: [] }, { children: [{ webContents: tab, children: [] }] })
  app.windows = [parent]
  const popup = createPopup(request(parent, fakeHost({ navigationInFlight: () => tab as never })), () => {})
  await settle()
  return { popup, parent, tab, toolbar, page: pageOf(popup) }
}

async function blur (page: FakePage): Promise<void> {
  page.focused = false
  page.emit('blur')
  await turn()
}

describe('a popup opened over a navigating page', () => {
  it('stays through the blur of the commit and takes the keyboard back after it', async () => {
    const { popup, tab, page } = await openedOver()
    await blur(page)
    expect(popup.isDestroyed()).toBe(false)
    expect(page.focused).toBe(false)
    tab.emit('did-navigate')
    expect(page.focused).toBe(true)
    await blur(page)
    expect(popup.isDestroyed()).toBe(true)
  })

  it('takes no keyboard when nothing blurred it', async () => {
    const { tab, page } = await openedOver()
    page.focused = false
    tab.emit('did-navigate')
    expect(page.focused).toBe(false)
  })

  it.each([
    ['a commit', (tab: FakePage) => { tab.emit('did-navigate') }],
    ['a failed load of the main frame', (tab: FakePage) => { tab.emit('did-fail-load', {}, -105, '', '', true) }],
    ['the end of the loading', (tab: FakePage) => { tab.emit('did-stop-loading') }],
    ['the page going away', (tab: FakePage) => { tab.die() }]
  ])('closes on a blur after %s', async (_name, end) => {
    const { popup, tab, page } = await openedOver()
    end(tab)
    await blur(page)
    expect(popup.isDestroyed()).toBe(true)
  })

  it('waits through a failed load of a subframe', async () => {
    const { popup, tab, page } = await openedOver()
    tab.emit('did-fail-load', {}, -105, '', '', false)
    await blur(page)
    expect(popup.isDestroyed()).toBe(false)
  })

  it.each(['tab', 'toolbar'] as const)('closes on a blur after a click in the %s', async (which) => {
    const opened = await openedOver()
    opened[which].emit('input-event', {}, { type: 'mouseDown' })
    await blur(opened.page)
    expect(opened.popup.isDestroyed()).toBe(true)
  })

  it('closes when the click arrives after the blur it caused', async () => {
    const { popup, tab, page } = await openedOver()
    await blur(page)
    tab.emit('input-event', {}, { type: 'mouseDown' })
    await turn()
    expect(popup.isDestroyed()).toBe(true)
  })

  it('counts no mouse move and no key as a click', async () => {
    const { popup, tab, page } = await openedOver()
    tab.emit('input-event', {}, { type: 'mouseMove' })
    tab.emit('input-event', {}, { type: 'keyDown' })
    await blur(page)
    expect(popup.isDestroyed()).toBe(false)
  })

  it('closes, raising nothing, when the person went to another window of the browser', async () => {
    const { popup, parent, tab, page } = await openedOver()
    await blur(page)
    parent.focused = false
    app.windows = [parent, new FakeWindow()]
    const focus = vi.spyOn(page, 'focus')
    tab.emit('did-navigate')
    await turn()
    expect(focus).not.toHaveBeenCalled()
    expect(popup.isDestroyed()).toBe(true)
  })

  it('closes at the next focus when the person was in another program at the commit', async () => {
    const { popup, parent, tab, page } = await openedOver()
    await blur(page)
    parent.focused = false
    tab.emit('did-navigate')
    expect(page.focused).toBe(false)
    parent.emit('focus')
    await turn()
    expect(popup.isDestroyed()).toBe(true)
  })

  it('stops listening to the pages once it closes', async () => {
    const { popup, tab, toolbar } = await openedOver()
    popup.destroy()
    for (const name of ['did-navigate', 'did-fail-load', 'did-stop-loading', 'destroyed', 'input-event']) expect(tab.listenerCount(name)).toBe(0)
    expect(toolbar.listenerCount('input-event')).toBe(0)
  })
})
