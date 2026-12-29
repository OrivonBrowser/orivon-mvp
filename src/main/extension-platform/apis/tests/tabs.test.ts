import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ session: {} }))

const { fakeTab, fakeWindow, setup } = await import('./tab-harness.js')

function twoWindows (options: Parameters<typeof setup>[0] = {}) {
  const ctl = setup(options)
  const a = fakeWindow()
  const b = fakeWindow()
  const tabA = fakeTab('https://a.example/', { title: 'First' })
  const tabB = fakeTab('https://b.example/', { title: 'Second' })
  ctl.add(tabA, a)
  ctl.add(tabB, b)
  const page = {}
  ctl.windowsOfPages.set(page, b)
  return { ...ctl, a, b, tabA, tabB, page }
}

const ids = (tabs: Array<{ id: number }>): number[] => tabs.map((tab) => tab.id)

describe('which window a call means', () => {
  it("takes the caller's own window for currentWindow, else the last focused one", () => {
    const { callFrom, call, page, tabA, tabB } = twoWindows()
    expect(ids(callFrom(page, 'tabs.query', { active: true, currentWindow: true }))).toEqual([tabB.tabId])
    expect(ids(call('tabs.query', { currentWindow: true }))).toEqual([tabA.tabId])
    expect(ids(call('tabs.query', { currentWindow: false }))).toEqual([tabB.tabId])
  })

  it('passes over a caller window that has been destroyed', () => {
    const { callFrom, page, b, tabA } = twoWindows()
    b.gone()
    expect(ids(callFrom(page, 'tabs.query', { currentWindow: true }))).toEqual([tabA.tabId])
  })

  it('answers the last focused window for lastFocusedWindow, and the others for false', () => {
    const { callFrom, page, state, b, tabA, tabB } = twoWindows()
    state.current = b
    expect(ids(callFrom(page, 'tabs.query', { lastFocusedWindow: true }))).toEqual([tabB.tabId])
    expect(ids(callFrom(page, 'tabs.query', { lastFocusedWindow: false }))).toEqual([tabA.tabId])
  })

  it("reads -2 as the caller's window, in query and getAllInWindow", () => {
    const { callFrom, page, tabB } = twoWindows()
    expect(ids(callFrom(page, 'tabs.query', { windowId: -2 }))).toEqual([tabB.tabId])
    expect(ids(callFrom(page, 'tabs.getAllInWindow'))).toEqual([tabB.tabId])
    expect(ids(callFrom(page, 'tabs.getAllInWindow', -2))).toEqual([tabB.tabId])
  })

  it('answers the tabs of a named window, and none for an unknown one', () => {
    const { call, b, tabB } = twoWindows()
    expect(ids(call('tabs.getAllInWindow', b.id))).toEqual([tabB.tabId])
    expect(call('tabs.getAllInWindow', 9999)).toEqual([])
  })

  it('takes the last focused window, not the caller\'s, for a call without a tab id', () => {
    const { callFrom, page, tabA, tabB } = twoWindows()
    callFrom(page, 'tabs.reload')
    callFrom(page, 'tabs.goBack')
    callFrom(page, 'tabs.goForward', 0)
    callFrom(page, 'tabs.update', { muted: true })
    expect(tabA.reload).toHaveBeenCalled()
    expect(tabA.navigationHistory.goBack).toHaveBeenCalled()
    expect(tabA.navigationHistory.goForward).toHaveBeenCalled()
    expect(tabA.audioMuted).toBe(true)
    expect(tabB.reload).not.toHaveBeenCalled()
  })
})

describe('tabs.get and tabs.getCurrent', () => {
  it('answers the tab object', () => {
    const { call, a, tabA } = twoWindows()
    expect(call('tabs.get', tabA.tabId)).toEqual({
      id: tabA.tabId, windowId: a.id, index: -1, groupId: -1, active: true, highlighted: false, selected: true,
      pinned: false, incognito: false, discarded: false, frozen: false, autoDiscardable: true,
      url: 'https://a.example/', title: 'First', status: 'complete', audible: false, mutedInfo: { muted: false },
      width: 800, height: 600
    })
  })

  it('answers id -1 for a tab that is not known', () => {
    const { call } = setup()
    expect(call('tabs.get', 4242)).toEqual({ id: -1 })
    expect(call('tabs.get', 'x')).toEqual({ id: -1 })
  })

  it("answers getCurrent with the asking page's own tab, and nothing outside a tab", () => {
    const { callFrom, call, tabB } = twoWindows()
    expect(callFrom(tabB, 'tabs.getCurrent')).toMatchObject({ id: tabB.tabId })
    expect(call('tabs.getCurrent')).toBeUndefined()
    expect(callFrom({ id: tabB.tabId }, 'tabs.getCurrent')).toBeUndefined()
  })

  it('lets the shell complete the details', () => {
    const { call, add } = setup({ host: { assignTabDetails: (details) => { details.pinned = true } } })
    const tab = fakeTab()
    add(tab, fakeWindow())
    expect(call('tabs.get', tab.tabId).pinned).toBe(true)
    expect(call('tabs.query', { pinned: true })).toHaveLength(1)
  })

  it('puts no window and no size on a tab whose window is gone', () => {
    const { call, add, record, named } = setup()
    const window = fakeWindow()
    const front = fakeTab()
    const behind = fakeTab()
    add(front, window)
    add(behind, window)
    window.gone()
    expect(() => { record.select(behind) }).not.toThrow()
    const gone = fakeTab()
    add(gone, window)
    expect(call('tabs.get', gone.tabId)).toMatchObject({ windowId: -1, width: 0, height: 0, active: false })
    expect(named('tabs.onActivated')).toHaveLength(1)
  })
})

describe('tabs.query filters', () => {
  it('matches every filter given, and ignores undefined, windowType and index', () => {
    const { call, tabA, tabB } = twoWindows()
    tabB.audioMuted = true
    tabB.emit('media-playing')
    tabB.emit('tab-updated')
    expect(ids(call('tabs.query', { title: 'F*', active: undefined, windowType: 'popup', index: 7 }))).toEqual([tabA.tabId])
    expect(ids(call('tabs.query', { muted: true }))).toEqual([tabB.tabId])
    expect(ids(call('tabs.query', { status: 'complete', highlighted: false, frozen: false, groupId: -1, discarded: false, autoDiscardable: true, audible: false }))).toEqual([tabA.tabId, tabB.tabId])
    expect(call('tabs.query', { status: 'loading' })).toEqual([])
    expect(ids(call('tabs.query', { url: ['https://b.example/*'] }))).toEqual([tabB.tabId])
    expect(ids(call('tabs.query', { url: '<all_urls>' }))).toEqual([tabA.tabId, tabB.tabId])
    expect(call('tabs.query', { url: 5 })).toEqual([])
    expect(call('tabs.query', { title: 5 })).toEqual([])
    expect(call('tabs.query')).toHaveLength(2)
  })

  it('numbers the answers by their place, in the order the tabs were added', () => {
    const { call } = twoWindows()
    expect(call('tabs.query', {}).map((tab: { index: number }) => tab.index)).toEqual([0, 1])
    expect(call('tabs.query', { title: 'Second' })[0].index).toBe(0)
  })

  it('finds no active tab in a window with none in front', () => {
    const { call, record, a, tabA, tabB } = twoWindows()
    record.clearFront(a)
    expect(ids(call('tabs.query', { active: true }))).toEqual([tabB.tabId])
    expect(ids(call('tabs.query', { active: false }))).toEqual([tabA.tabId])
  })

  it('flips active only for the tabs of the window concerned', () => {
    const { call, add, record, b, tabA, tabB } = twoWindows()
    const second = fakeTab()
    add(second, b)
    record.select(second)
    expect(ids(call('tabs.query', { active: true })).sort()).toEqual([tabA.tabId, second.tabId].sort())
    expect(call('tabs.get', tabB.tabId).active).toBe(false)
  })
})

describe('tabs.create', () => {
  const asked = (created: Array<Record<string, unknown>>) => created.at(-1)

  it('names the last ordinary window, not the last focused one, when the call names none', async () => {
    const { call, created, state, a, b } = twoWindows()
    state.current = b
    await call('tabs.create')
    expect(asked(created)).toEqual({ windowId: a.id })
    await call('tabs.create', { windowId: 0 })
    expect(asked(created)).toEqual({ windowId: a.id })
  })

  it('leaves the window to the shell when there is no ordinary one', async () => {
    const { call, created, state } = twoWindows()
    delete state.ordinary
    await call('tabs.create', {})
    expect(asked(created)).toEqual({})
  })

  it('keeps a window the call names, and reads -2 as the caller\'s own', async () => {
    const { callFrom, created, page, b } = twoWindows()
    await callFrom(page, 'tabs.create', { windowId: 77 })
    expect(asked(created)).toEqual({ windowId: 77 })
    await callFrom(page, 'tabs.create', { windowId: -2 })
    expect(asked(created)).toEqual({ windowId: b.id })
  })

  it("resolves the address against the extension's own", async () => {
    const { call, created, extension } = setup()
    await call('tabs.create', { url: 'options.html' })
    expect(created.at(-1)?.['url']).toBe(`chrome-extension://${extension.id}/options.html`)
  })

  it.each(['javascript:alert(1)', 'chrome://settings', 'http://[', 5])('refuses %s and opens nothing', async (url) => {
    const { call, created } = setup()
    await expect(call('tabs.create', { url })).rejects.toThrow('Invalid URL')
    expect(created).toEqual([])
  })

  it('brings an active tab to the front a moment later', async () => {
    const { call, add } = setup()
    add(fakeTab(), fakeWindow())
    const answer = await call('tabs.create', { active: true })
    await Promise.resolve()
    expect(call('tabs.get', answer.id).active).toBe(true)
  })

  it('leaves it behind without active', async () => {
    const { call, add } = setup()
    add(fakeTab(), fakeWindow())
    const answer = await call('tabs.create', { active: false })
    await Promise.resolve()
    expect(call('tabs.get', answer.id).active).toBe(false)
  })
})

describe('tabs.update, reload and remove', () => {
  it('hands the address to the shell, or loads it itself', () => {
    const navigateTab = vi.fn()
    const shell = twoWindows({ host: { navigateTab } })
    shell.call('tabs.update', shell.tabB.tabId, { url: 'page.html' })
    expect(navigateTab).toHaveBeenCalledWith(shell.tabB, `chrome-extension://${shell.extension.id}/page.html`)
    const plain = twoWindows()
    plain.call('tabs.update', plain.tabB.tabId, { url: 'https://c.example/' })
    expect(plain.tabB.loadURL).toHaveBeenCalledWith('https://c.example/')
  })

  it("answers once the shell's load is under way, with the tab as it is then", async () => {
    let start = (): void => {}
    const s = twoWindows({ host: { navigateTab: async (tab: any) => { await new Promise<void>((resolve) => { start = () => { Object.assign(tab.state, { loading: true, url: 'https://c.example/' }); resolve() } }) } } })
    let answer: any
    const done = Promise.resolve(s.call('tabs.update', s.tabB.tabId, { url: 'https://c.example/', muted: true })).then((seen) => { answer = seen })
    await Promise.resolve()
    expect(answer).toBeUndefined()
    expect(s.tabB.audioMuted).toBe(false)
    start()
    await done
    expect(answer).toMatchObject({ status: 'loading', pendingUrl: 'https://c.example/', mutedInfo: { muted: true } })
  })

  it('still answers, and logs only the code, when the shell refuses the load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = twoWindows({ host: { navigateTab: async () => { throw Object.assign(new Error('secret address'), { code: 'ERR_X' }) } } })
    expect(await s.call('tabs.update', s.tabB.tabId, { url: 'https://c.example/' })).toMatchObject({ id: s.tabB.tabId })
    expect(JSON.stringify(error.mock.calls)).toContain('ERR_X')
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret')
    error.mockRestore()
  })

  it('does not wait for a load it starts itself', () => {
    const s = twoWindows()
    s.tabB.loadURL.mockReturnValue(new Promise(() => {}))
    expect(s.call('tabs.update', s.tabB.tabId, { url: 'https://c.example/' })).toMatchObject({ id: s.tabB.tabId })
  })

  it('takes an empty address for none', async () => {
    const navigateTab = vi.fn()
    const s = twoWindows({ host: { navigateTab } })
    s.call('tabs.update', s.tabB.tabId, { url: '' })
    expect(navigateTab).not.toHaveBeenCalled()
    await s.call('tabs.create', { url: '' })
    expect(s.created.at(-1)).not.toHaveProperty('url')
  })

  it('applies nothing when the address is refused', () => {
    const { call, tabA } = twoWindows()
    expect(() => call('tabs.update', tabA.tabId, { url: 'javascript:1', muted: true })).toThrow('Invalid URL')
    expect(tabA.audioMuted).toBe(false)
  })

  it('activates on active true and ignores false', () => {
    const { call, add, a, tabA } = twoWindows()
    const second = fakeTab()
    add(second, a)
    expect(call('tabs.update', second.tabId, { active: false }).active).toBe(false)
    expect(call('tabs.update', second.tabId, { active: true }).active).toBe(true)
    expect(call('tabs.get', tabA.tabId).active).toBe(false)
  })

  it('does nothing with no target', () => {
    const { call } = setup()
    expect(call('tabs.update', { muted: true })).toBeUndefined()
    expect(call('tabs.update', 55, { muted: true })).toBeUndefined()
    expect(() => { call('tabs.reload', 55); call('tabs.goBack'); call('tabs.remove', [55, 'x']) }).not.toThrow()
  })

  it('reloads past the cache when asked', () => {
    const { call, tabA, tabB } = twoWindows()
    call('tabs.reload', tabB.tabId, { bypassCache: true })
    call('tabs.reload', { bypassCache: true })
    call('tabs.reload', tabB.tabId)
    expect(tabB.reloadIgnoringCache).toHaveBeenCalledTimes(1)
    expect(tabA.reloadIgnoringCache).toHaveBeenCalledTimes(1)
    expect(tabB.reload).toHaveBeenCalledTimes(1)
  })

  it('removes one tab or several', () => {
    const { call, tabA, tabB } = twoWindows()
    call('tabs.remove', [tabA.tabId, tabB.tabId, 999])
    expect(call('tabs.query', {})).toEqual([])
  })
})
