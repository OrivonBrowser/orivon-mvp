import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'

// A page that opens tabs and windows by itself is bounded across the process (popups.ts's `pageOpenedTabs`), not
// only per window: these tests drive the open handler of several windows at once, as a page that fans out does.
vi.mock('../page-started-load.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../page-started-load.js')>(), loadForPage: () => {} }))
vi.mock('electron', () => ({
  WebContentsView: vi.fn().mockImplementation(function (this: { webContents: unknown }, options: { webContents?: unknown }) {
    this.webContents = options.webContents ?? new EventEmitter()
  })
}))

const { windowOpenHandler, processWindowBudget, pageOpenedTabs, MAX_NEW_WINDOWS_PER_MINUTE_PROCESS, MAX_PAGE_OPENED_TABS, MAX_PAGE_OPENED_TABS_PER_ORIGIN } = await import('../popups.js')
const { MAX_TABS } = await import('../tab-limits.js')

type Host = Parameters<typeof windowOpenHandler>[0]
type Handle = ReturnType<typeof windowOpenHandler>
type Details = Parameters<Handle>[0]
type Tab = WebContents & EventEmitter

const SPREAD = 'https://spread.example'
const POPUP_FEATURES = 'width=500,height=600'

const details = (url: string, disposition: Details['disposition'] = 'foreground-tab', features = ''): Details => ({
  url, frameName: '', features, disposition, referrer: { url: '', policy: 'default' }
})

/** A tab the shell made: it announces its end as Electron's webContents does. */
function fakeTab (): Tab {
  return new EventEmitter() as Tab
}

/** What Electron does with the handler's answer: an allowed open is made by `createWindow`, with the guest webContents Chromium built if it built one. */
function open (handle: Handle, request: Details, guest?: Tab): ReturnType<Handle> {
  const response = handle(request)
  if (response.action === 'allow') response.createWindow?.({ ...(guest === undefined ? {} : { webContents: guest }), webPreferences: {} } as never)
  return response
}

/** One window's host: every tab it opens is kept, so a test can close it. */
function windowHost (overrides: Partial<Host> = {}): { host: Host, opened: Tab[] } {
  const opened: Tab[] = []
  const host: Host = {
    atCapacity: () => false,
    openTab: vi.fn(() => { const tab = fakeTab(); opened.push(tab); return tab }),
    adoptPopup: vi.fn(),
    openBlobTab: vi.fn(() => undefined),
    openWindow: () => undefined,
    partitionFor: () => undefined,
    webPreferencesFor: () => ({}),
    isApp: () => false,
    ...overrides
  }
  return { host, opened }
}

const openerAt = (origin: string): (() => { url: string, partition: undefined }) => () => ({ url: `${origin}/`, partition: undefined })

interface Win { tabs: number, open: (disposition?: Details['disposition']) => void }

/** A process of windows, each holding up to MAX_TABS tabs and each running the same page, whose opener is `SPREAD`. */
function fleet (): { windows: Win[], total: () => number } {
  const windows: Win[] = []
  const addWindow = (): WebContents => {
    const win: Win = { tabs: 1, open: (disposition = 'foreground-tab') => { open(handle, details('https://other.example/', disposition)) } }
    const { host } = windowHost({
      atCapacity: () => win.tabs >= MAX_TABS,
      openTab: () => { win.tabs += 1; return fakeTab() },
      openWindow: () => addWindow()
    })
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    windows.push(win)
    return fakeTab()
  }
  addWindow()
  return { windows, total: () => windows.reduce((sum, win) => sum + win.tabs, 0) }
}

beforeEach(() => {
  processWindowBudget.reset()
  pageOpenedTabs.reset()
  vi.useFakeTimers()
  vi.setSystemTime(0)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const opensOf = (host: Host): number => vi.mocked(host.openTab).mock.calls.length

describe('a page that fans out into windows', () => {
  it('cannot hold more tabs across them than one window may', () => {
    const { windows, total } = fleet()
    let seconds = 0
    // Every window's copy of the page shift-clicks itself, a second apart, until the process has used its window budget.
    for (let i = 0; i < windows.length && windows.length <= MAX_NEW_WINDOWS_PER_MINUTE_PROCESS; i++) {
      for (let click = 0; click < 5; click++) {
        vi.setSystemTime(++seconds * 1000)
        windows[i]?.open('new-window')
      }
    }
    expect(windows.length).toBeGreaterThan(1) // the page did fan out
    // Then every window fills itself with ordinary tabs: window opens are refused, tab opens are not.
    for (const win of windows) {
      for (let attempt = 0; attempt < MAX_TABS * 2; attempt++) win.open('foreground-tab')
    }
    expect(total()).toBeLessThanOrEqual(MAX_TABS)
    expect(total() - 1).toBeLessThanOrEqual(MAX_PAGE_OPENED_TABS_PER_ORIGIN) // -1: the window the person opened
  })
})

describe('the tabs a page opens by itself', () => {
  it('stop at the bound for one opener origin: no tab, nothing told to the page, one line in the log', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { host } = windowHost()
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) expect(open(handle, details(`https://t${String(n)}.example/`)).action).toBe('allow')
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN)

    expect(open(handle, details('https://one-more.example/'))).toEqual({ action: 'deny' })
    expect(open(handle, details('https://and-another.example/'))).toEqual({ action: 'deny' })
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('spread.example')
  })

  it('stop at the bound for the whole process, though the opener has used little of its own', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { host } = windowHost()
    const origins = Math.ceil(MAX_PAGE_OPENED_TABS / MAX_PAGE_OPENED_TABS_PER_ORIGIN)
    for (let o = 0; o < origins; o++) {
      const handle = windowOpenHandler(host, openerAt(`https://site${String(o)}.example`))
      for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) open(handle, details(`https://t${String(n)}.example/`))
    }
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS)

    expect(open(windowOpenHandler(host, openerAt('https://fresh.example')), details('https://t.example/'))).toEqual({ action: 'deny' })
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS)
  })

  it('free a slot when the tab closes, and the log says it again if the page is refused again', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { host, opened } = windowHost()
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) open(handle, details('https://t.example/'))
    open(handle, details('https://t.example/'))
    expect(warn).toHaveBeenCalledTimes(1)

    opened[0]?.emit('destroyed')
    expect(open(handle, details('https://t.example/')).action).toBe('allow')
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN + 1)
    expect(open(handle, details('https://t.example/'))).toEqual({ action: 'deny' })
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN + 1)
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('say a refusal by the total again after any tab closes, though the origin holds none of its own', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { host, opened } = windowHost()
    const origins = Math.ceil(MAX_PAGE_OPENED_TABS / MAX_PAGE_OPENED_TABS_PER_ORIGIN)
    for (let o = 0; o < origins; o++) {
      const handle = windowOpenHandler(host, openerAt(`https://site${String(o)}.example`))
      for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) open(handle, details('https://t.example/'))
    }
    const fresh = windowOpenHandler(host, openerAt('https://fresh.example'))
    open(fresh, details('https://t.example/'))
    open(fresh, details('https://t.example/'))
    expect(warn).toHaveBeenCalledTimes(1)
    opened[0]?.emit('destroyed')
    open(windowOpenHandler(host, openerAt('https://other.example')), details('https://t.example/'))
    open(fresh, details('https://t.example/'))
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('keep a slot when the tab swaps its web contents, and free it when the new one is destroyed', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { host, opened } = windowHost()
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) open(handle, details('https://t.example/'))
    expect(pageOpenedTabs.room(SPREAD)).toBe(false)
    const next = fakeTab()
    pageOpenedTabs.moved(opened[0] as Tab, next)
    opened[0]?.emit('destroyed')
    expect(pageOpenedTabs.room(SPREAD)).toBe(false)
    next.emit('destroyed')
    expect(pageOpenedTabs.room(SPREAD)).toBe(true)
  })

  it('count the tab an over-budget window falls back to', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (let n = 0; n < MAX_NEW_WINDOWS_PER_MINUTE_PROCESS; n++) processWindowBudget.allow()
    const openWindow = vi.fn(() => undefined)
    const { host } = windowHost({ openWindow })
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    for (let n = 0; n <= MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) open(handle, details('https://t.example/', 'new-window'))
    expect(openWindow).not.toHaveBeenCalled()
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN)
  })

  it('count a popup the page keeps a handle on, and refuse it before Chromium builds one', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { host } = windowHost()
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    const guests: Tab[] = []
    for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) {
      guests.push(fakeTab())
      expect(open(handle, details('https://accounts.example/auth', 'new-window', POPUP_FEATURES), guests[n]).action).toBe('allow')
    }
    expect(host.adoptPopup).toHaveBeenCalledTimes(MAX_PAGE_OPENED_TABS_PER_ORIGIN)

    expect(handle(details('https://accounts.example/auth', 'new-window', POPUP_FEATURES))).toEqual({ action: 'deny' })
    guests[0]?.emit('destroyed')
    expect(handle(details('https://accounts.example/auth', 'new-window', POPUP_FEATURES)).action).toBe('allow')
  })

  it('count a tab opened with no guest, however the shell makes it', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { host } = windowHost()
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) open(handle, details('https://accounts.example/auth', 'new-window', POPUP_FEATURES))
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN)
    expect(handle(details('https://accounts.example/auth', 'new-window', POPUP_FEATURES))).toEqual({ action: 'deny' })
  })

  it('include every open when no source of the person\'s input is wired, as in a test host', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { host } = windowHost()
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    for (let n = 0; n <= MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) open(handle, details('https://t.example/', 'background-tab'))
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN)
  })
})

describe('what the person opens', () => {
  /** A window whose page has used up its share, and a switch for whether the person's input led to the next open. */
  function filledWindow (): { host: Host, handle: Handle, person: { input: boolean }, spendInput: ReturnType<typeof vi.fn> } {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const person = { input: false }
    const spendInput = vi.fn()
    const { host } = windowHost({ personInput: () => person.input, spendInput })
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) open(handle, details('https://t.example/'))
    expect(open(handle, details('https://t.example/'))).toEqual({ action: 'deny' })
    return { host, handle, person, spendInput }
  }

  it('is never refused: a middle click past the bound opens its tab behind the current one', () => {
    const { host, handle, person } = filledWindow()
    person.input = true
    expect(open(handle, details('https://link.example/', 'background-tab')).action).toBe('allow')
    expect(host.openTab).toHaveBeenLastCalledWith('https://link.example/', false, undefined)
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN + 1)
  })

  it('takes no share from the page: a hundred tabs the person opened leave it all of its own', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const person = { input: true }
    const { host } = windowHost({ personInput: () => person.input, spendInput: () => {} })
    const handle = windowOpenHandler(host, openerAt(SPREAD))
    for (let n = 0; n < MAX_TABS; n++) open(handle, details('https://link.example/', 'background-tab'))
    person.input = false
    for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN; n++) expect(open(handle, details('https://t.example/')).action).toBe('allow')
    expect(open(handle, details('https://t.example/'))).toEqual({ action: 'deny' })
    expect(opensOf(host)).toBe(MAX_TABS + MAX_PAGE_OPENED_TABS_PER_ORIGIN)
  })

  it('is one open per click or key press: the next open on the same input is the page\'s', () => {
    const { host, handle, person, spendInput } = filledWindow()
    person.input = true
    open(handle, details('https://link.example/', 'background-tab'))
    expect(spendInput).toHaveBeenCalledTimes(1)
    person.input = false
    expect(open(handle, details('https://link.example/', 'background-tab'))).toEqual({ action: 'deny' })
    expect(spendInput).toHaveBeenCalledTimes(1)
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN + 1)
  })

  it('reads the input before the blocker can spend it, and spends it only for an open the blocker let through', () => {
    const order: string[] = []
    const allowed = windowHost({
      personInput: () => { order.push('read'); return true },
      popupBlocked: () => { order.push('block'); return false },
      spendInput: () => { order.push('spend') }
    })
    open(windowOpenHandler(allowed.host, openerAt(SPREAD)), details('https://link.example/'))
    expect(order).toEqual(['read', 'block', 'spend'])

    order.length = 0
    const refused = windowHost({
      personInput: () => { order.push('read'); return true },
      popupBlocked: () => { order.push('block'); return true },
      spendInput: () => { order.push('spend') }
    })
    open(windowOpenHandler(refused.host, openerAt(SPREAD)), details('https://link.example/'))
    expect(order).toEqual(['read', 'block'])
  })

  it('includes the tab its answer to the leave question opens', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const leave = { kind: 'website', origin: 'https://news.example', app: 'https://routed.example' } as const
    const { host } = windowHost({ leaveFor: () => leave, chooseLeave: async () => ({ kind: 'direct' }) })
    const handle = windowOpenHandler(host, () => ({ url: 'https://routed.example/app', partition: 'persist:app-routed' }))
    for (let n = 0; n < MAX_PAGE_OPENED_TABS_PER_ORIGIN + 5; n++) {
      handle(details('https://news.example/story'))
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(opensOf(host)).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN + 5)
  })
})
