import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contentsById, FakeTab, FakeWindow } from './fakes.js'

vi.mock('electron', () => ({ webContents: { fromId: (id: number) => contentsById.get(id) } }))

const { createTabRecord } = await import('../tab-record.js')

const session = { name: 'own' }

beforeEach(() => { vi.restoreAllMocks() })

function setup (host: Record<string, unknown> = {}) {
  const calls: unknown[][] = []
  const record = createTabRecord(session as never, {
    selectTab: (tab: unknown, window: unknown) => { calls.push(['selectTab', tab, window]) },
    removeTab: (tab: unknown, window: unknown) => { calls.push(['removeTab', tab, window]) },
    ...host
  } as never)
  for (const notice of ['window-added', 'front-changed', 'tab-added', 'tab-removed', 'tab-moved', 'window-focused', 'window-closed'] as const) {
    record.on(notice, ((...args: unknown[]) => { calls.push([notice, ...args]) }) as never)
  }
  const tab = (of: unknown = session): any => new FakeTab(of)
  const window = (): any => new FakeWindow()
  const add = (w: any = window()): { tab: any, window: any } => {
    const t = tab()
    record.add(t, w)
    return { tab: t, window: w }
  }
  const names = (): unknown[] => calls.map((c) => c[0])
  return { record, calls, tab, window, add, names }
}

describe('adding a tab', () => {
  it('tells the window, then the front, then the tab, and tells the shell of the front tab', () => {
    const { record, calls, add, names } = setup()
    const { tab, window } = add()
    expect(names()).toEqual(['window-added', 'selectTab', 'front-changed', 'tab-added'])
    expect(calls[2]).toEqual(['front-changed', window, tab])
    expect(record.tabById(tab.id)).toBe(tab)
    expect(record.windowById(window.id)).toBe(window)
    expect(record.windowOf(tab)).toBe(window)
    expect(record.frontTab(window)).toBe(tab)
  })

  it('keeps the front tab when another opens behind it, and keeps the order of adding', () => {
    const { record, add, names, calls } = setup()
    const first = add()
    calls.length = 0
    const second = add(first.window)
    expect(names()).toEqual(['tab-added'])
    expect(record.frontTab(first.window)).toBe(first.tab)
    expect(record.tabs()).toEqual([first.tab, second.tab])
  })

  it('does nothing for a tab it holds already, whatever window is named', () => {
    const { record, add, window, calls } = setup()
    const one = add()
    calls.length = 0
    record.add(one.tab, window())
    expect(calls).toEqual([])
    expect(record.windowOf(one.tab)).toBe(one.window)
  })

  it('listens to a tab and a window once, however often they come back', () => {
    const { record, add } = setup()
    const { tab, window } = add()
    for (let i = 0; i < 3; i++) {
      record.remove(tab)
      record.add(tab, window)
    }
    expect(tab.listenerCount('destroyed')).toBe(1)
    for (const event of ['focus', 'close', 'closed']) expect(window.listenerCount(event)).toBe(1)
  })

  it('tells of a window once, though it is forgotten and recorded again', () => {
    const { record, add, names } = setup()
    const { tab, window } = add()
    record.remove(tab)
    add(window)
    expect(names().filter((n) => n === 'window-added')).toHaveLength(1)
  })

  it('goes on when a notice listener or the shell throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { record, add } = setup({ selectTab: () => { throw new Error('no') } })
    record.on('window-added', () => { throw new Error('bad listener') })
    const { tab, window } = add()
    expect(record.frontTab(window)).toBe(tab)
    expect(error).toHaveBeenCalledTimes(2)
  })
})

describe('removing a tab', () => {
  it('tells the shell, then the notice with the window it was in', () => {
    const { record, add, calls } = setup()
    const front = add()
    add(front.window)
    calls.length = 0
    record.remove(front.tab)
    expect(calls).toEqual([
      ['front-changed', front.window, undefined],
      ['removeTab', front.tab, front.window],
      ['tab-removed', front.tab.id, front.window.id, false]
    ])
    expect(record.frontTab(front.window)).toBeUndefined()
  })

  it('tells of it once, though the shell closes the tab while being told and asks again', () => {
    let record: ReturnType<typeof setup>['record']
    const made = setup({ removeTab: (tab: any) => { record.remove(tab); tab.end() } })
    record = made.record
    const { tab } = made.add()
    record.remove(tab)
    record.remove(tab)
    expect(made.names().filter((n) => n === 'tab-removed')).toHaveLength(1)
  })

  it('forgets a window left with no tab, without saying it closed; a later tab takes its front', () => {
    const { record, add, names } = setup()
    const { tab, window } = add()
    record.remove(tab)
    expect(record.windows()).toEqual([])
    expect(names()).not.toContain('window-closed')
    const back = add(window)
    expect(record.frontTab(window)).toBe(back.tab)
  })

  it('hands the front to a view that replaces the front tab, and back', () => {
    const { record, add, tab, window } = setup()
    const w = window()
    const app = add(w).tab
    const site = tab()
    record.remove(app)
    record.add(site, w)
    expect(record.frontTab(w)).toBe(site)
    record.remove(site)
    record.add(app, w)
    expect(record.frontTab(w)).toBe(app)
  })

  it('drops a tab destroyed without being removed, reading nothing of it and not handing it to the shell', () => {
    const { record, add, calls } = setup()
    const { tab, window } = add()
    const id = tab.id
    calls.length = 0
    tab.end()
    expect(calls).toEqual([['front-changed', window, undefined], ['tab-removed', id, window.id, false]])
    expect(record.tabs()).toEqual([])
  })

  it('never answers a tab that is destroyed before its event', () => {
    const { record, add } = setup()
    const { tab, window } = add()
    const id = tab.id
    tab.vanish()
    expect(record.tabs()).toEqual([])
    expect(record.tabById(id)).toBeUndefined()
    expect(record.frontTab(window)).toBeUndefined()
    expect(() => { record.select(tab) }).not.toThrow()
    const next = add(window)
    expect(record.frontTab(window)).toBe(next.tab)
  })

  it('says the window is closing while it closes, and not after a close that was held back', async () => {
    const { record, add, calls } = setup()
    const a = add()
    const b = add(a.window)
    const c = add(a.window)
    const id = a.window.id
    a.window.on('close', () => { record.remove(a.tab) })
    a.window.emit('close')
    expect(calls).toContainEqual(['tab-removed', a.tab.id, id, true])
    await Promise.resolve()
    record.remove(b.tab)
    expect(calls).toContainEqual(['tab-removed', b.tab.id, id, false])
    a.window.vanish()
    record.remove(c.tab)
    expect(calls).toContainEqual(['tab-removed', c.tab.id, id, true])
  })
})

describe('selecting and clearing the front', () => {
  it('tells the shell before the notice, only for a change', () => {
    const { record, add, calls } = setup()
    const a = add()
    const b = add(a.window)
    calls.length = 0
    record.select(a.tab)
    expect(calls).toEqual([])
    record.select(b.tab)
    expect(calls).toEqual([['selectTab', b.tab, a.window], ['front-changed', a.window, b.tab]])
  })

  it('leaves the other window as it is', () => {
    const { record, add } = setup()
    const a = add()
    const b = add()
    const behind = add(b.window)
    record.select(behind.tab)
    expect(record.frontTab(a.window)).toBe(a.tab)
    expect(record.frontTab(b.window)).toBe(behind.tab)
  })

  it('says nothing for a tab it does not hold', () => {
    const { record, tab, calls } = setup()
    record.select(tab())
    record.remove(tab())
    expect(calls).toEqual([])
  })

  it('clears the front of one window once, with no word to the shell', () => {
    const { record, add, calls } = setup()
    const a = add()
    const b = add()
    calls.length = 0
    record.clearFront(a.window)
    record.clearFront(a.window)
    expect(calls).toEqual([['front-changed', a.window, undefined]])
    expect(record.frontTab(b.window)).toBe(b.tab)
    const fresh = add(a.window)
    expect(record.frontTab(a.window)).toBe(fresh.tab)
  })

  it('stays with what the shell chose while being told', () => {
    let record: ReturnType<typeof setup>['record']
    let other: any
    let target: any
    const made = setup({ selectTab: (tab: unknown) => { if (tab === target) record.select(other) } })
    record = made.record
    const a = made.add()
    other = a.tab
    target = made.add(a.window).tab
    made.calls.length = 0
    record.select(target)
    expect(record.frontTab(a.window)).toBe(other)
    expect(made.calls.filter((c) => c[0] === 'front-changed')).toEqual([['front-changed', a.window, other]])
  })
})

describe('moving a tab to another window', () => {
  it('keeps the tab, tells where from, and removes nothing', () => {
    const { record, add, calls, names } = setup()
    const a = add()
    const b = add()
    const from = a.window.id
    calls.length = 0
    record.move(a.tab, b.window)
    expect(names()).toEqual(['front-changed', 'tab-moved'])
    expect(calls[1]).toEqual(['tab-moved', a.tab, { id: from }, b.window])
    expect(record.windowOf(a.tab)).toBe(b.window)
    expect(record.windows()).toEqual([b.window])
    expect(record.frontTab(b.window)).toBe(b.tab)
  })

  it('takes the front of a window that has none', () => {
    const { record, add, window } = setup()
    const a = add()
    const to = window()
    record.move(a.tab, to)
    expect(record.frontTab(to)).toBe(a.tab)
  })

  it('does nothing for its own window, a destroyed one or an unknown tab', () => {
    const { record, add, tab, window, calls } = setup()
    const a = add()
    const dead = window()
    dead.vanish()
    calls.length = 0
    record.move(a.tab, a.window)
    record.move(a.tab, dead)
    record.move(tab(), window())
    expect(calls).toEqual([])
  })
})

describe('windows that end', () => {
  it('reads nothing of a window destroyed with no close', () => {
    const { record, add, calls } = setup()
    const a = add()
    const behind = add(a.window)
    const id = a.window.id
    calls.length = 0
    a.window.vanish()
    expect(() => { record.select(behind.tab) }).not.toThrow()
    expect(() => { record.clearFront(a.window) }).not.toThrow()
    expect(() => { record.focusWindow(a.window) }).not.toThrow()
    expect(calls).toEqual([])
    expect(record.windowOf(a.tab)).toBeUndefined()
    expect(record.frontTab(a.window)).toBeUndefined()
    expect(record.windowById(id)).toBeUndefined()
    expect(record.windows()).toEqual([])
    expect(record.currentWindow()).toBeUndefined()
    expect(record.lastOrdinaryWindow()).toBeUndefined()
  })

  it('tells once of a close, also of a window left out for having no tab', () => {
    const { record, add, calls } = setup()
    const a = add()
    const id = a.window.id
    record.remove(a.tab)
    a.window.destroy()
    expect(calls.filter((c) => c[0] === 'window-closed')).toEqual([['window-closed', id]])
  })

  it('removes a recorded window through the shell, and keeps it until it closes', () => {
    const removeWindow = vi.fn()
    const { record, add, window } = setup({ removeWindow })
    const a = add()
    record.removeWindow(window())
    expect(removeWindow).not.toHaveBeenCalled()
    record.removeWindow(a.window)
    expect(removeWindow).toHaveBeenCalledWith(a.window)
    expect(record.windows()).toEqual([a.window])
  })

  it('destroys it where the shell has no way to remove one', () => {
    const { record, add, names } = setup()
    const a = add()
    record.removeWindow(a.window)
    expect(a.window.destroy).toHaveBeenCalled()
    expect(record.windows()).toEqual([])
    expect(names()).toContain('window-closed')
  })
})

describe('the window in use', () => {
  it('starts as the first one recorded and follows focus, telling each change once', () => {
    const { record, add, calls } = setup()
    const a = add()
    const b = add()
    expect(record.currentWindow()).toBe(a.window)
    a.window.emit('focus')
    b.window.emit('focus')
    b.window.emit('focus')
    expect(record.currentWindow()).toBe(b.window)
    expect(calls.filter((c) => c[0] === 'window-focused')).toEqual([['window-focused', b.window]])
  })

  it('falls back to the one used before when it closes', () => {
    const { record, add } = setup()
    const a = add()
    const b = add()
    add()
    b.window.emit('focus')
    a.window.emit('focus')
    a.window.destroy()
    expect(record.currentWindow()).toBe(b.window)
  })

  it('stays itself while its only view is replaced', () => {
    const { record, add } = setup()
    add()
    const b = add()
    b.window.emit('focus')
    record.remove(b.tab)
    add(b.window)
    expect(record.currentWindow()).toBe(b.window)
  })

  it('keeps popups out of the last ordinary window, and names none once it closed', () => {
    const popups = new Set<unknown>()
    const { record, add, window } = setup({ windowType: (w: unknown) => popups.has(w) ? 'popup' : 'normal' })
    const popup = window()
    popups.add(popup)
    add(popup)
    const a = add()
    add()
    expect(record.lastOrdinaryWindow()).toBe(a.window)
    popup.emit('focus')
    expect(record.currentWindow()).toBe(popup)
    expect(record.lastOrdinaryWindow()).toBe(a.window)
    a.window.destroy()
    expect(record.lastOrdinaryWindow()).toBeUndefined()
  })
})

describe('opening a tab', () => {
  const opened = (result: (tab: any, window: any) => unknown, of: unknown = session) => {
    const tab = new FakeTab(of) as any
    const window = new FakeWindow() as any
    const createTab = vi.fn(async () => result(tab, window))
    return { ...setup({ createTab }), tab, window, createTab }
  }

  it('records what the shell opened and answers it', async () => {
    const made = opened((t, w) => [t, w])
    await expect(made.record.createTab({ url: 'u' })).resolves.toBe(made.tab)
    expect(made.record.windowOf(made.tab)).toBe(made.window)
    expect(made.createTab).toHaveBeenCalledWith({ url: 'u' })
  })

  it('names the last ordinary window where none or the current one is meant, and keeps a named one', async () => {
    const made = opened((t, w) => [t, w])
    const a = made.add()
    for (const details of [{}, { windowId: 0 }, { windowId: -2 }]) await made.record.createTab(details)
    await made.record.createTab({ windowId: 999 })
    expect((made.createTab.mock.calls as any[]).map((c) => c[0].windowId)).toEqual([a.window.id, a.window.id, a.window.id, 999])
    a.window.destroy()
    await made.record.createTab({ windowId: -2 })
    expect((made.createTab.mock.calls as any[]).at(-1)[0]).toEqual({})
  })

  it('refuses a tab of another session, and never records it', async () => {
    const made = opened((t, w) => [t, w], { name: 'other' })
    await expect(made.record.createTab({})).rejects.toThrow(/extensions session/)
    expect(made.names()).not.toContain('tab-added')
    expect(made.record.tabs()).toEqual([])
  })

  it.each([
    ['createTab must return an array of [tab, window]', () => undefined],
    ['createTab must return a WebContents', () => [null, new FakeWindow()]],
    ['createTab must return a WebContents', () => { const t = new FakeTab(session); t.vanish(); return [t, new FakeWindow()] }],
    ['createTab must return a BrowserWindow', (t: any) => [t, undefined]],
    ['createTab must return a BrowserWindow', (t: any) => { const w = new FakeWindow(); w.vanish(); return [t, w] }]
  ])('rejects with "%s"', async (words, result) => {
    const made = opened(result)
    await expect(made.record.createTab({})).rejects.toThrow(words)
    expect(made.record.tabs()).toEqual([])
  })

  it('refuses where the shell opens none', async () => {
    const { record } = setup()
    await expect(record.createTab({})).rejects.toThrow('createTab is not implemented')
    await expect(record.createWindow({})).rejects.toThrow('createWindow is not implemented')
  })

  it('records a new window at once, and nothing for one extensions may not see', async () => {
    const window = new FakeWindow() as any
    let answer: unknown = window
    const { record, names } = setup({ createWindow: async () => answer })
    await expect(record.createWindow({})).resolves.toBe(window)
    expect(record.windows()).toEqual([window])
    answer = undefined
    await expect(record.createWindow({})).resolves.toBeUndefined()
    expect(names()).toEqual(['window-added'])
  })
})
