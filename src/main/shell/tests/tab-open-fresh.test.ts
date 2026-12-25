import { describe, expect, it, vi } from 'vitest'
import { TabOpener } from '../tab-open.js'
import type { TabOpenerHost } from '../tab-open.js'
import type { TabFactory } from '../tab-factory.js'
import { openWebContent } from '../../startup/web-ready.js'

// Web pages may load: tab-open-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

function setup (capacity = false): { opener: TabOpener, fresh: ReturnType<typeof vi.fn>, contents: object, trusted: ReturnType<typeof vi.fn> } {
  const contents = { loadURL: vi.fn(() => Promise.resolve()) }
  const fresh = vi.fn()
  const host: TabOpenerHost = {
    add: vi.fn(), activate: vi.fn(), changed: vi.fn(), atCapacity: () => capacity, activeId: () => 'front', records: () => [], freshTabInFront: fresh
  }
  const built = { id: 't1', target: 'file:///dashboard', record: { view: { webContents: contents } } }
  const trusted = vi.fn(() => built)
  const factory = { content: () => built, trusted }
  return { opener: new TabOpener(host, factory as unknown as TabFactory), fresh, contents, trusted }
}

describe('TabOpener.createTab: a fresh tab in front', () => {
  it('reports a tab opened with no address, in front', () => {
    const { opener, fresh, contents } = setup()
    expect(opener.createTab()).toBe('t1')
    expect(fresh).toHaveBeenCalledWith('t1', contents)
  })

  it('reports no tab opened with an address, or behind the current one, or refused at the limit', () => {
    const a = setup()
    a.opener.createTab('https://a.example/')
    const b = setup()
    b.opener.createTab(undefined, false)
    const c = setup(true)
    c.opener.createTab()
    expect(a.fresh).not.toHaveBeenCalled()
    expect(b.fresh).not.toHaveBeenCalled()
    expect(c.fresh).not.toHaveBeenCalled()
  })
})

describe('TabOpener.openTrusted: a fresh tab in front', () => {
  it('reports a tab opened with no address, as an extension\'s tabs.create({}) does', () => {
    const { opener, fresh, contents } = setup()
    expect(opener.openTrusted()?.[0]).toBe('t1')
    expect(fresh).toHaveBeenCalledWith('t1', contents)
  })

  it('reports no tab opened with an address, or refused at the limit', () => {
    const a = setup()
    a.opener.openTrusted('https://a.example/')
    const b = setup(true)
    b.opener.openTrusted()
    expect(a.fresh).not.toHaveBeenCalled()
    expect(b.fresh).not.toHaveBeenCalled()
  })
})

describe('TabOpener.openTrusted: a tab with a tunnel choice', () => {
  it('hands the session and the choice to the factory, so the tab is built in the profile the choice calls for', () => {
    const { opener, trusted } = setup()
    opener.openTrusted('view-source:https://a.example/', 'persist:tunnel-profile', 'nym')
    expect(trusted).toHaveBeenCalledWith('view-source:https://a.example/', 'persist:tunnel-profile', 'nym')
  })
  it('leaves a tab asked for behind where it is', () => {
    const host: TabOpenerHost = { add: vi.fn(), activate: vi.fn(), changed: vi.fn(), atCapacity: () => false, activeId: () => 'front', records: () => [], freshTabInFront: vi.fn() }
    const built = { id: 't1', target: 'x', record: { view: { webContents: { loadURL: vi.fn(() => Promise.resolve()) } } } }
    const opener = new TabOpener(host, { content: () => built, trusted: () => built } as unknown as TabFactory)
    expect(opener.openTrusted('https://a.example/', undefined, undefined, false)?.[0]).toBe('t1')
    opener.openTrusted(undefined, undefined, undefined, false)
    expect(host.activate).not.toHaveBeenCalled()
    expect(host.freshTabInFront).not.toHaveBeenCalled()
    expect(host.changed).toHaveBeenCalledTimes(2)
  })
})

describe('TabOpener.openInternal in a kiosk', () => {
  it('opens no page of the browser\'s own, and does outside one', () => {
    const open = (kiosk: boolean): ReturnType<typeof vi.fn> => {
      const add = vi.fn()
      const host: TabOpenerHost = { add, activate: vi.fn(), changed: vi.fn(), atCapacity: () => false, activeId: () => 'front', records: () => [], kiosk: () => kiosk }
      const internal = vi.fn(() => ({ id: 'i1', record: { view: { webContents: { loadURL: vi.fn(() => Promise.resolve()) } } } }))
      new TabOpener(host, { internal } as unknown as TabFactory).openInternal('settings')
      return add
    }
    expect(open(true)).not.toHaveBeenCalled()
    expect(open(false)).toHaveBeenCalledTimes(1)
  })
})
