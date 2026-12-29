import { describe, expect, it, vi } from 'vitest'
import type { HostCallbacks } from '../../types.js'
import { installWindows } from '../windows.js'
import { fakeWindow, setup } from './window-fakes.js'

function windows (host: HostCallbacks = {}) {
  const s = setup(host)
  installWindows(s.core, s.details, s.callerWindow)
  return s
}

/** Two windows, the first one last focused. */
function two (host: HostCallbacks = {}) {
  const s = windows(host)
  const [a, b] = [fakeWindow(), fakeWindow()]
  s.add(a)
  s.add(b)
  s.current.window = a
  return { ...s, a, b }
}

describe('which window chrome.windows means', () => {
  it('is the one the id names, and {id: -1} for one it does not know', () => {
    const s = two()
    expect(s.call('windows.get', s.b.id).id).toBe(s.b.id)
    expect(s.call('windows.get', 9999)).toEqual({ id: -1 })
    expect(s.call('windows.get', 'x')).toEqual({ id: -1 })
  })

  it("takes -2 for the caller's own window", () => {
    const s = two()
    s.current.caller = s.b
    expect(s.call('windows.get', -2).id).toBe(s.b.id)
    s.call('windows.update', -2, { state: 'maximized' })
    expect(s.b.maximize).toHaveBeenCalled()
    expect(s.a.maximize).not.toHaveBeenCalled()
  })

  it('takes -2 for the last focused window when the caller has none of these', () => {
    const s = two()
    expect(s.call('windows.get', -2).id).toBe(s.a.id)
    s.current.caller = fakeWindow()
    s.call('windows.remove')
    expect(s.record.removeWindow.mock.calls[0]?.[0] === s.a).toBe(true)
  })

  it("answers getCurrent with the window the caller's page is in, else the last focused", () => {
    const s = two()
    expect(s.call('windows.getCurrent', {}).id).toBe(s.a.id)
    s.current.caller = s.b
    expect(s.call('windows.getCurrent').id).toBe(s.b.id)
  })

  it('passes over a destroyed window of the caller', () => {
    const s = two()
    s.current.caller = s.b
    s.b.state.destroyed = true
    expect(s.call('windows.getCurrent', {}).id).toBe(s.a.id)
  })
})

describe('the windows an extension can tell apart', () => {
  const popups = new Set<unknown>()
  function mixed () {
    const s = two({ windowType: (window) => popups.has(window) ? 'popup' : 'normal' })
    popups.add(s.b)
    s.current.window = s.b
    return s
  }

  it('reports the type the host gives, and normal where it gives none', () => {
    const s = mixed()
    expect([s.call('windows.get', s.a.id).type, s.call('windows.get', s.b.id).type]).toEqual(['normal', 'popup'])
    expect(two().call('windows.getAll', {}).map((w: any) => w.type)).toEqual(['normal', 'normal'])
  })

  it('lists only the types asked for, and every one for none', () => {
    const s = mixed()
    const ids = (options?: object): number[] => s.call('windows.getAll', options).map((w: any) => w.id)
    expect(ids({ windowTypes: ['popup'] })).toEqual([s.b.id])
    expect(ids({ windowTypes: ['normal'] })).toEqual([s.a.id])
    expect(ids({ windowTypes: ['normal', 'popup'] })).toHaveLength(2)
    expect(ids({ windowTypes: [] })).toHaveLength(2)
    expect(ids()).toHaveLength(2)
  })

  it('answers the last focused of the types asked for, a focused one first, else the earliest', () => {
    const s = mixed()
    const last = (windowTypes?: string[]): any => s.call('windows.getLastFocused', { windowTypes })
    expect(last().id).toBe(s.b.id)
    expect(last(['normal']).id).toBe(s.a.id)
    expect(last(['panel'])).toBeNull()
    const c = fakeWindow()
    s.add(c)
    c.state.focused = true
    expect(last(['normal']).id).toBe(c.id)
  })
})

describe('the window object', () => {
  it('is read from the window at each call', () => {
    const s = two()
    Object.assign(s.a.state, { focused: true, position: [5, 6], size: [300, 200], minimized: true })
    expect(s.call('windows.get', s.a.id)).toEqual({
      id: s.a.id, focused: true, left: 5, top: 6, width: 300, height: 200, state: 'minimized',
      alwaysOnTop: false, type: 'normal', incognito: false, sessionId: 'default'
    })
  })

  it('carries tabs only when asked, stripped for the extension that asks', () => {
    const s = two()
    expect(s.call('windows.getAll')[0].tabs).toBeUndefined()
    expect(s.call('windows.get', s.a.id, { populate: false }).tabs).toBeUndefined()
    const hidden = s.call('windows.getAll', { populate: true })[0].tabs
    expect(hidden).toHaveLength(1)
    expect(hidden[0].url).toBeUndefined()
    expect(hidden[0].title).toBeUndefined()
    expect(s.callWith(['tabs'], 'windows.get', s.a.id, { populate: true }).tabs[0].url).toBe('https://a.example/')
    expect(s.callWith(['tabs'], 'windows.update', s.a.id, {}).tabs).toBeUndefined()
  })

  it('leaves out a window that is destroyed, reading nothing of it', () => {
    const s = two()
    s.a.state.destroyed = true
    expect(s.call('windows.getAll').map((w: any) => w.id)).toEqual([s.b.id])
    expect(s.call('windows.getLastFocused').id).toBe(s.b.id)
  })
})

describe('chrome.windows.create', () => {
  function creating (answer: 'window' | 'private' = 'window') {
    const made = fakeWindow()
    const asked: any[] = []
    let add = (): void => {}
    const s = windows({
      createWindow: async (details) => {
        asked.push(details)
        if (answer === 'private') return undefined
        add()
        return made
      }
    })
    add = () => { s.add(made) }
    return { ...s, made, asked }
  }

  it('resolves addresses against the extension, keeping their shape, and answers the window with its tabs', async () => {
    const s = creating()
    const window = await s.callWith(['tabs'], 'windows.create', { url: 'page.html', type: 'popup', width: 'wide', tabId: 3 })
    expect(s.asked).toEqual([{ url: 'chrome-extension://x/page.html', type: 'popup' }])
    expect(window.tabs).toHaveLength(1)
    await s.call('windows.create', { url: ['a.html', 'https://b.example'] })
    expect(s.asked[1].url).toEqual(['chrome-extension://x/a.html', 'https://b.example/'])
    expect(s.sent('windows.onCreated')).toHaveLength(1)
  })

  it('takes an empty address for none', async () => {
    const s = creating()
    await s.call('windows.create', { url: '' })
    expect(s.asked[0]).not.toHaveProperty('url')
  })

  it.each(['javascript:alert(1)', 'chrome://settings', 'http://[', 4, ['a.html', 'javascript:1']])('refuses %j before any window exists', async (url) => {
    const s = creating()
    await expect(s.call('windows.create', { url })).rejects.toThrow('Invalid URL')
    expect(s.asked).toEqual([])
  })

  it('answers null for a window the extension may not see', async () => {
    const s = creating('private')
    expect(await s.call('windows.create', { incognito: true })).toBeNull()
    expect(s.events).toEqual([])
  })

  it('is refused when the shell opens no windows', async () => {
    await expect(windows().call('windows.create')).rejects.toThrow('createWindow is not implemented')
  })
})

describe('chrome.windows.update', () => {
  it.each([
    [{ state: 'maximized', left: 10 }],
    [{ state: 'minimized', width: 600 }],
    [{ state: 'fullscreen', top: 0 }],
    [{ state: 'minimized', focused: true }],
    [{ state: 'maximized', focused: false }],
    [{ state: 'fullscreen', focused: false }]
  ])('refuses %j, and changes nothing', (props) => {
    const updateWindow = vi.fn()
    const s = two({ updateWindow })
    expect(() => s.call('windows.update', s.a.id, props)).toThrow(/Invalid value for/)
    for (const change of [s.a.maximize, s.a.minimize, s.a.restore, s.a.setFullScreen, updateWindow]) expect(change).not.toHaveBeenCalled()
  })

  it.each([
    [{ state: 'normal', left: 10, top: 20 }, { left: 10, top: 20 }],
    [{ state: 'maximized', focused: true }, { focused: true }],
    [{ state: 'minimized', focused: false }, { focused: false }],
    [{ left: 10, focused: true, drawAttention: true, junk: 1, height: '5' }, { left: 10, focused: true, drawAttention: true }]
  ])('hands %j to the host', (props, handed) => {
    const updateWindow = vi.fn()
    const s = two({ updateWindow })
    expect(s.call('windows.update', s.a.id, props).id).toBe(s.a.id)
    expect(updateWindow).toHaveBeenCalledWith(s.a, handed)
  })

  it('applies the state', () => {
    const s = two()
    s.call('windows.update', s.a.id, { state: 'normal' })
    expect(s.a.restore).not.toHaveBeenCalled()
    s.a.state.maximized = true
    s.call('windows.update', s.a.id, { state: 'normal' })
    expect(s.a.restore).toHaveBeenCalled()
    s.call('windows.update', s.a.id, { state: 'minimized' })
    expect(s.a.minimize).toHaveBeenCalled()
    s.call('windows.update', s.a.id, { state: 'fullscreen' })
    expect(s.a.setFullScreen).not.toHaveBeenCalled()
    s.a.state.fullscreen = true
    s.call('windows.update', s.a.id, { state: 'normal' })
    expect(s.a.setFullScreen).toHaveBeenLastCalledWith(false)
  })

  it('does nothing for a window it does not know', () => {
    const updateWindow = vi.fn()
    expect(two({ updateWindow }).call('windows.update', 9999, { state: 'maximized' })).toBeUndefined()
    expect(updateWindow).not.toHaveBeenCalled()
  })
})

describe('chrome.windows events', () => {
  it('tells of a window once, before its tabs have details', () => {
    const s = windows()
    const window = fakeWindow()
    s.add(window)
    s.notice('window-added', window)
    expect(s.sent('windows.onCreated')).toMatchObject([{ id: window.id, tabs: [] }])
  })

  it('tells onRemoved once when windows.remove closes a window and the record says so too', () => {
    const s = two()
    const id = s.a.id
    s.call('windows.remove', id)
    s.notice('window-closed', id)
    expect(s.sent('windows.onRemoved')).toEqual([id])
  })

  it('tells onRemoved when the window closes, not while it refuses to', () => {
    const s = two({ removeWindow: () => {} })
    const id = s.a.id
    s.call('windows.remove', id)
    expect(s.sent('windows.onRemoved')).toEqual([])
    s.a.end()
    s.notice('window-closed', id)
    expect(s.sent('windows.onRemoved')).toEqual([id])
  })

  it('does nothing when asked to remove a window it does not know', () => {
    const s = two()
    s.call('windows.remove', 9999)
    s.call('windows.remove', null)
    expect(s.record.removeWindow).not.toHaveBeenCalled()
  })

  it('announces new bounds, with the whole tabs, on a resize and on a move', () => {
    const s = two()
    s.a.state.size = [100, 100]
    s.a.emit('resize')
    s.a.state.position = [9, 9]
    s.a.emit('move')
    expect(s.sent('windows.onBoundsChanged')).toMatchObject([{ width: 100, tabs: [{ url: 'https://a.example/' }] }, { left: 9 }])
  })

  it('listens to a window once however often it is recorded', () => {
    const s = two()
    s.notice('window-added', s.a)
    expect(s.a.listenerCount('resize')).toBe(1)
    // The record says when a window has closed: a second listener on it would count towards Node's warning.
    expect(s.a.listenerCount('closed')).toBe(0)
  })

  it('tells of the focused window by id, and nothing for a destroyed one', () => {
    const s = two()
    s.notice('window-focused', s.b)
    s.a.state.destroyed = true
    s.notice('window-focused', s.a)
    expect(s.sent('windows.onFocusChanged')).toEqual([s.b.id])
  })
})
