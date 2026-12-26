import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app, fakeHost, FakePage, FakeWindow, later, pageOf, request, resetFakes, settle, turn } from './fake-electron.js'

vi.mock('electron', async () => (await import('./fake-electron.js')).electronFake)

const { createPopup } = await import('../popup.js')

beforeEach(resetFakes)

async function open (host = fakeHost(), parent = new FakeWindow()) {
  app.windows = [parent]
  const popup = createPopup(request(parent, host), () => {})
  await settle()
  return { popup, parent, host, page: pageOf(popup) }
}

const unmounts = (host: { calls: string[] }): number => host.calls.filter((call) => call === 'unmount').length

describe('closing a popup', () => {
  it.each(['move', 'resize', 'minimize', 'closed'])('closes a turn after its window emits %s', async (name) => {
    const { popup, parent } = await open()
    parent.emit(name)
    expect(popup.isDestroyed()).toBe(false)
    await turn()
    expect(popup.isDestroyed()).toBe(true)
    expect(popup.parent).toBeUndefined()
  })

  it('closes a turn after Escape, not after another key', async () => {
    const { popup, page } = await open()
    page.emit('before-input-event', {}, { type: 'keyDown', key: 'a' })
    page.emit('before-input-event', {}, { type: 'keyUp', key: 'Escape' })
    await turn()
    expect(popup.isDestroyed()).toBe(false)
    page.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' })
    expect(popup.isDestroyed()).toBe(false)
    await turn()
    expect(popup.isDestroyed()).toBe(true)
  })

  it('closes when its page closes itself or its renderer dies', async () => {
    const closed = await open()
    closed.page.die()
    await turn()
    expect(closed.popup.isDestroyed()).toBe(true)
    expect(unmounts(closed.host)).toBe(1)
    const crashed = await open()
    crashed.page.emit('render-process-gone', {}, { reason: 'crashed' })
    await turn()
    expect(crashed.popup.isDestroyed()).toBe(true)
  })

  it('takes a crashed page out of its window and never asks it to close', async () => {
    const { popup, host, page } = await open()
    const told = vi.fn()
    popup.onClosed(told)
    page.crashed = true
    page.emit('render-process-gone', {}, { reason: 'oom' })
    await turn()
    expect(popup.isDestroyed()).toBe(true)
    expect(unmounts(host)).toBe(1)
    expect(page.closed).toBe(0)
    expect(told).toHaveBeenCalledTimes(1)
  })

  it('unmounts once, closes the page and tells once, however many triggers fire', async () => {
    const { popup, parent, host, page } = await open()
    const told = vi.fn()
    popup.onClosed(told)
    parent.emit('resize')
    popup.destroy()
    popup.destroy()
    await turn()
    expect(unmounts(host)).toBe(1)
    expect(page.closed).toBe(1)
    expect(told).toHaveBeenCalledTimes(1)
  })

  it('leaves no listener on its window or its page', async () => {
    const { popup, parent, page } = await open()
    popup.destroy()
    for (const name of ['move', 'resize', 'minimize', 'closed']) expect(parent.listenerCount(name)).toBe(0)
    for (const name of ['blur', 'devtools-closed', 'before-input-event', 'preferred-size-changed', 'destroyed', 'render-process-gone']) {
      expect(page.listenerCount(name)).toBe(0)
    }
  })

  it('mounts and unmounts nothing when it closed before the load ended', async () => {
    const host = fakeHost()
    const popup = createPopup(request(new FakeWindow(), host), () => {})
    popup.destroy()
    await settle()
    expect(host.calls).toEqual([])
    expect(pageOf(popup).closed).toBe(1)
  })

  it('takes the view out again when showing it fails part-way, and closes', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const calls: string[] = []
    const host = fakeHost({
      mount: () => { calls.push('mount'); throw new Error('a panel could not be lifted') },
      unmount: () => { calls.push('unmount') }
    })
    const { popup, page } = await open(host)
    await turn()
    expect(popup.isDestroyed()).toBe(true)
    expect(calls).toEqual(['mount', 'unmount'])
    expect(page.closed).toBe(1)
    error.mockRestore()
  })

  it('closes DevTools first, and survives a host that cannot unmount', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { popup, page } = await open(fakeHost({ unmount: () => { throw new Error('window gone') } }))
    page.devTools = true
    expect(() => { popup.destroy() }).not.toThrow()
    expect(page.devTools).toBe(false)
    expect(page.closed).toBe(1)
    error.mockRestore()
  })

  it('touches neither the host nor the view once its window is gone', async () => {
    const host = fakeHost()
    const parent = new FakeWindow()
    const popup = createPopup(request(parent, host), () => {})
    parent.end()
    pageOf(popup).emit('preferred-size-changed', {}, { width: 111, height: 222 })
    await settle()
    expect(host.calls).toEqual([])
    expect(popup.isDestroyed()).toBe(true)
  })

  it('still unmounts from a window that was destroyed before the close ran', async () => {
    const { popup, parent, host } = await open()
    parent.end()
    await turn()
    expect(popup.isDestroyed()).toBe(true)
    expect(unmounts(host)).toBe(1)
  })
})

describe('losing the keyboard', () => {
  function blur (page: ReturnType<typeof pageOf>): void {
    page.focused = false
    page.emit('blur')
  }

  it.each(['blur', 'devtools-closed'])('closes a turn after %s while the browser is focused', async (name) => {
    const { popup, page } = await open()
    page.focused = false
    page.emit(name)
    expect(popup.isDestroyed()).toBe(false)
    await turn()
    expect(popup.isDestroyed()).toBe(true)
  })

  it('stays open while DevTools is open', async () => {
    const { popup, page } = await open()
    page.devTools = true
    blur(page)
    await turn()
    expect(popup.isDestroyed()).toBe(false)
  })

  it('does not ask the host about a window that is gone', async () => {
    const keep = vi.fn(() => true)
    const { popup, parent, page } = await open(fakeHost({ keepOpenOnBlur: keep }))
    parent.destroyed = true
    expect(() => { blur(page) }).not.toThrow()
    await turn()
    expect(keep).not.toHaveBeenCalled()
    expect(popup.isDestroyed()).toBe(true)
  })

  /** Kept open by the host for a hand-over of 10 ms. */
  async function kept () {
    let keep = true
    const asked = vi.fn(() => keep)
    const opened = await open(fakeHost({ keepOpenOnBlur: asked, focusHandoverMs: 10 }))
    blur(opened.page)
    await turn()
    expect(opened.popup.isDestroyed()).toBe(false)
    expect(asked).toHaveBeenCalledWith({ extensionId: 'a'.repeat(32), parent: opened.parent })
    return { ...opened, release: () => { keep = false } }
  }

  it('takes the keyboard back after the hand-over, so the next click elsewhere closes it', async () => {
    const { popup, page, release } = await kept()
    expect(page.focused).toBe(false)
    await later(40)
    expect(page.focused).toBe(true)
    release()
    blur(page)
    await turn()
    expect(popup.isDestroyed()).toBe(true)
  })

  it('closes, taking no focus, when another window of the browser has it', async () => {
    const { popup, parent, page } = await kept()
    parent.focused = false
    app.windows = [parent, new FakeWindow()]
    await later(40)
    expect(page.focused).toBe(false)
    expect(popup.isDestroyed()).toBe(true)
  })

  it('takes no focus while the person is elsewhere, and closes at the next focus', async () => {
    const { popup, parent, page } = await kept()
    parent.focused = false
    await later(40)
    expect(page.focused).toBe(false)
    expect(popup.isDestroyed()).toBe(false)
    parent.emit('focus')
    await turn()
    expect(popup.isDestroyed()).toBe(true)
  })

  it('closes when its window is destroyed before the keyboard is taken back', async () => {
    const { popup, parent } = await kept()
    parent.destroyed = true
    await later(40)
    expect(popup.isDestroyed()).toBe(true)
  })

  it('takes nothing back once closed', async () => {
    const { popup, page } = await kept()
    popup.destroy()
    await later(40)
    expect(page.focused).toBe(false)
  })

  /** Blurred while no window of the browser is focused. */
  async function away () {
    const tab = { webContents: new FakePage(), children: [] }
    const parent = new FakeWindow()
    parent.contentView.children.push(tab)
    const opened = await open(fakeHost(), parent)
    parent.focused = false
    blur(opened.page)
    blur(opened.page)
    await turn()
    expect(opened.popup.isDestroyed()).toBe(false)
    return { ...opened, tab: tab.webContents }
  }

  it.each(['window', 'page'])('closes at the next focus of a %s of the browser', async (which) => {
    const { popup, parent, tab } = await away()
    expect(parent.listenerCount('focus')).toBe(1)
    const source = which === 'window' ? parent : tab
    source.emit('focus')
    await turn()
    expect(popup.isDestroyed()).toBe(true)
    expect(parent.listenerCount('focus') + tab.listenerCount('focus')).toBe(0)
  })

  it('stays when the focus came back to its own page, and waits again the next time', async () => {
    const { popup, parent, page } = await away()
    parent.emit('focus')
    page.focused = true
    await turn()
    expect(popup.isDestroyed()).toBe(false)
    blur(page)
    expect(parent.listenerCount('focus')).toBe(1)
    popup.destroy()
    expect(parent.listenerCount('focus')).toBe(0)
    expect(() => { parent.emit('focus') }).not.toThrow()
  })
})
