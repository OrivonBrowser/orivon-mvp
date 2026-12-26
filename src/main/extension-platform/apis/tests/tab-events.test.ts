import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ session: {} }))

const { fakeTab, fakeWindow, setup } = await import('./tab-harness.js')

function one (options: Parameters<typeof setup>[0] = {}) {
  const ctl = setup(options)
  const window = fakeWindow()
  const tab = fakeTab()
  ctl.add(tab, window)
  return { ...ctl, window, tab }
}

describe('a tab coming', () => {
  it('announces the first tab of a window as created and then activated', () => {
    const { events, tab, window } = one()
    expect(events.map((event) => event[0])).toEqual(['tabs.onCreated', 'tabs.onActivated'])
    expect(events[0]?.[1]).toMatchObject({ id: tab.tabId, windowId: window.id, active: true })
    expect(events[1]?.[1]).toEqual({ tabId: tab.tabId, windowId: window.id })
  })

  it('says nothing but its creation of a tab opened behind', () => {
    const { add, named, window } = one()
    add(fakeTab(), window)
    expect(named('tabs.onCreated')).toHaveLength(2)
    expect(named('tabs.onActivated')).toHaveLength(1)
  })

  it('announces a selected tab once', () => {
    const { add, record, named, window } = one()
    const second = fakeTab()
    add(second, window)
    record.select(second)
    record.select(second)
    expect(named('tabs.onActivated').slice(1)).toEqual([[{ tabId: second.tabId, windowId: window.id }]])
  })

  it('announces the view that replaces the front tab, and a page that comes back', () => {
    const { add, record, named, window, tab } = one()
    const site = fakeTab()
    record.remove(tab)
    add(site, window)
    record.remove(site)
    add(tab, window)
    expect(named('tabs.onActivated').map(([info]) => info.tabId)).toEqual([tab.tabId, site.tabId, tab.tabId])
  })

  it('does not create again, or listen twice, a tab that comes back', () => {
    const { add, record, named, window, tab } = one()
    record.remove(tab)
    add(tab, window)
    expect(named('tabs.onCreated')).toHaveLength(1)
    expect(tab.listenerCount('did-navigate')).toBe(1)
    expect(tab.listenerCount('destroyed')).toBe(1)
  })
})

describe('tabs.onUpdated', () => {
  it('carries only what changed, and the whole tab', () => {
    const { named, tab } = one()
    tab.state.title = 'New'
    tab.emit('page-title-updated')
    expect(named('tabs.onUpdated')).toEqual([[tab.tabId, { title: 'New' }, expect.objectContaining({ id: tab.tabId, title: 'New' })]])
  })

  it.each([
    'did-start-loading', 'did-stop-loading', 'media-started-playing', 'media-paused', 'did-start-navigation',
    'did-redirect-navigation', 'did-navigate', 'did-navigate-in-page', 'page-favicon-updated', 'tab-updated'
  ])('looks again on %s', (event) => {
    const { named, tab } = one()
    tab.state.title = 'New'
    tab.emit(event, 'https://a.example/')
    expect(named('tabs.onUpdated')).toHaveLength(1)
  })

  it('is silent when nothing differs, a pending address alone included', () => {
    const { named, tab } = one()
    tab.emit('page-title-updated')
    expect(named('tabs.onUpdated')).toEqual([])
    tab.state.loading = true
    tab.emit('did-start-loading')
    tab.state.url = 'https://next.example/'
    tab.emit('did-start-navigation')
    expect(named('tabs.onUpdated').map((args) => args[1])).toEqual([{ status: 'loading' }])
  })

  it('follows tabs.update', () => {
    const { call, named, tab } = one()
    call('tabs.update', tab.tabId, { muted: true })
    expect(named('tabs.onUpdated').map((args) => args[1])).toEqual([{ mutedInfo: { muted: true } }])
  })

  it("keeps the first icon of the last list, and forgets it on another site's page", () => {
    const { call, tab } = one()
    tab.emit('page-favicon-updated', ['https://a.example/i.png', 'https://a.example/j.png'])
    tab.emit('page-favicon-updated', [])
    expect(call('tabs.get', tab.tabId).favIconUrl).toBe('https://a.example/i.png')
    tab.emit('did-navigate', 'https://a.example/other')
    expect(call('tabs.get', tab.tabId).favIconUrl).toBe('https://a.example/i.png')
    tab.state.committed = tab.state.url = 'https://b.example/'
    tab.emit('did-navigate', 'https://b.example/')
    expect(call('tabs.get', tab.tabId).favIconUrl).toBeUndefined()
  })

  it('names no field without a value: an icon that went away is not told', () => {
    const { named, tab } = one()
    tab.emit('page-favicon-updated', ['https://a.example/i.png'])
    const before = named('tabs.onUpdated').length
    tab.state.committed = tab.state.url = 'https://b.example/'
    tab.emit('did-navigate', 'https://b.example/')
    expect(named('tabs.onUpdated').slice(before).map(([, changes]) => Object.keys(changes))).toEqual([['url']])
  })

  it('does not let a listener change what is kept', () => {
    const { named, call, tab } = one()
    named('tabs.onCreated')[0]?.[0] && delete named('tabs.onCreated')[0]?.[0].url
    expect(call('tabs.get', tab.tabId).url).toBe('https://a.example/')
  })
})

describe('a tab going', () => {
  it('is told once when its page is destroyed', () => {
    const { named, tab, window, record } = one()
    tab.destroy()
    record.remove(tab)
    expect(named('tabs.onRemoved')).toEqual([[tab.tabId, { windowId: window.id, isWindowClosing: false }]])
  })

  it('waits for the page to be destroyed when the record drops it first, with what the record said', () => {
    const { named, tab, window, record } = one()
    record.remove(tab, true)
    expect(named('tabs.onRemoved')).toEqual([])
    tab.destroy()
    expect(named('tabs.onRemoved')).toEqual([[tab.tabId, { windowId: window.id, isWindowClosing: true }]])
  })

  it('is told at once by tabs.remove, and not again when the page goes', () => {
    const shell = { removeTab: vi.fn() }
    const { call, named, tab, window } = one({ host: shell })
    call('tabs.remove', tab.tabId)
    tab.destroy()
    expect(shell.removeTab).toHaveBeenCalledTimes(1)
    expect(named('tabs.onRemoved')).toEqual([[tab.tabId, { windowId: window.id, isWindowClosing: false }]])
  })

  it('is told once when the shell destroys it inside removeTab', () => {
    const { call, named, tab } = one({ host: { removeTab: (contents) => { (contents as unknown as { destroy: () => void }).destroy() } } })
    expect(() => call('tabs.remove', tab.tabId)).not.toThrow()
    expect(named('tabs.onRemoved')).toHaveLength(1)
  })

  it('reads nothing from a destroyed page', () => {
    const { named, tab } = one()
    tab.destroy()
    expect(() => { tab.emit('page-title-updated') }).not.toThrow()
    expect(named('tabs.onUpdated')).toEqual([])
  })
})

describe('a tab moved to another window', () => {
  it('keeps its id, names the new window, and says detached, attached, then activated', () => {
    const { add, record, events, call, window, tab } = one()
    const other = fakeWindow()
    add(fakeTab(), other)
    events.length = 0
    record.move(tab, other)
    expect(events).toEqual([
      ['tabs.onDetached', tab.tabId, { oldWindowId: window.id, oldPosition: 0 }],
      ['tabs.onAttached', tab.tabId, { newWindowId: other.id, newPosition: 0 }]
    ])
    expect(call('tabs.get', tab.tabId)).toMatchObject({ windowId: other.id, active: false })
  })

  it('says it is activated when it takes the front there', () => {
    const { record, events, tab } = one()
    const empty = fakeWindow()
    events.length = 0
    record.move(tab, empty)
    expect(events.map((event) => event[0])).toEqual(['tabs.onDetached', 'tabs.onAttached', 'tabs.onActivated'])
  })
})
