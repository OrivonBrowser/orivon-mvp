import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { provideVerifierAccess } from '../../verifier/verifier-access.js'
import { openSnapshot } from '../open-snapshot.js'
import { fakeTabs } from './tabs-fake.js'
import { GATEWAY_TABLE } from '../../name-gateways/gateway-table.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })
// The gateways in force for this file: the two a name resolver of `.eth` lists.
GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }])

describe('openSnapshot', () => {
  it('opens the address as a tab, pinned when it was', () => {
    const fake = fakeTabs()
    const id = openSnapshot(fake.tabs, { url: 'https://a.example/', title: 'A', pinned: true }, true)
    expect(id).toBeDefined()
    expect(fake.calls).toEqual(['create https://a.example/ front'])
    expect(fake.records.get(id ?? '')?.pinned).toBe(true)
  })

  it('gives the new tab its back and forward list, ending on the entry that was shown', () => {
    const fake = fakeTabs()
    const entries = [{ url: 'https://a.example/1', title: 'One' }, { url: 'https://a.example/2', title: 'Two' }]
    const id = openSnapshot(fake.tabs, { url: 'https://a.example/2', title: 'Two', pinned: false, entries, index: 1 }, true)
    const wc = fake.records.get(id ?? '')?.view.webContents as unknown as { stop: ReturnType<typeof vi.fn>, reload: ReturnType<typeof vi.fn>, navigationHistory: { restore: ReturnType<typeof vi.fn> } }
    expect(wc.navigationHistory.restore).toHaveBeenCalledExactlyOnceWith({ entries, index: 1 })
    // The load createTab began is stopped first and the restored entry loaded once after.
    expect(wc.stop.mock.invocationCallOrder[0]).toBeLessThan(wc.navigationHistory.restore.mock.invocationCallOrder[0] ?? 0)
    expect(wc.reload).toHaveBeenCalledTimes(1)
  })

  it('leaves the tab on its address when the list cannot be restored', () => {
    const fake = fakeTabs()
    const original = fake.tabs.createTab
    fake.tabs.createTab = ((url?: string, active?: boolean) => {
      const id = original(url, active)
      ;(fake.records.get(id)?.view.webContents as unknown as { navigationHistory: { restore: () => never } }).navigationHistory.restore = () => { throw new Error('refused') }
      return id
    }) as never
    const entries = [{ url: 'https://a.example/1', title: '' }, { url: 'https://a.example/2', title: '' }]
    expect(openSnapshot(fake.tabs, { url: 'https://a.example/2', title: '', pinned: false, entries, index: 1 }, true)).toBeDefined()
  })

  it('opens the tab with the tunnel choice it had, so its first address loads through it', () => {
    const fake = fakeTabs()
    const id = openSnapshot(fake.tabs, { url: 'https://a.example/', title: 'A', pinned: false, tunnelChoice: 'socks5' }, true)
    expect(fake.records.get(id ?? '')?.tunnelChoice).toBe('socks5')
    const plain = openSnapshot(fake.tabs, { url: 'https://b.example/', title: 'B', pinned: false }, true)
    expect(fake.records.get(plain ?? '')).not.toHaveProperty('tunnelChoice')
  })

  it('opens it behind the tab in front when asked', () => {
    const fake = fakeTabs()
    openSnapshot(fake.tabs, { url: 'https://a.example/', title: '', pinned: false }, false)
    expect(fake.calls).toEqual(['create https://a.example/ back'])
  })

  it('opens a local file through the file path, with its history restored', () => {
    const fake = fakeTabs()
    const entries = [{ url: 'file:///home/u/a.html', title: '' }, { url: 'file:///home/u/b.html', title: '' }]
    const id = openSnapshot(fake.tabs, { url: 'file:///home/u/b.html', title: 'B', pinned: true, entries, index: 1 }, false)
    expect(fake.calls).toEqual(['file file:///home/u/b.html back'])
    expect(fake.records.get(id ?? '')?.pinned).toBe(true)
  })

  it('refuses an address a tab would refuse, even from a snapshot that was not checked', () => {
    const fake = fakeTabs()
    for (const url of ['javascript:alert(1)', 'file://server/share/passwd', 'view-source:https://a.example/', 'chrome://gpu', 'about:blank']) {
      expect(openSnapshot(fake.tabs, { url, title: '', pinned: false }, true), url).toBeUndefined()
    }
    expect(fake.calls).toEqual([])
  })

  it('refuses an internal page that does not exist, and opens one that does through the shell', () => {
    const fake = fakeTabs()
    expect(openSnapshot(fake.tabs, { url: 'orivon://nope/', title: '', pinned: false, internal: { page: 'nope' as never, path: '/' } }, true)).toBeUndefined()
    const id = openSnapshot(fake.tabs, { url: 'orivon://settings/search', title: 'S', pinned: true, internal: { page: 'settings', path: '/search' } }, true)
    expect(fake.calls).toEqual(['internal settings/search'])
    expect(fake.records.get(id ?? '')?.pinned).toBe(true)
  })

  it('leaves alone an internal page that is already open, and does not pin it', () => {
    const fake = fakeTabs()
    const first = openSnapshot(fake.tabs, { url: 'orivon://history/', title: '', pinned: false, internal: { page: 'history', path: '/' } }, true)
    const second = openSnapshot(fake.tabs, { url: 'orivon://history/', title: '', pinned: true, internal: { page: 'history', path: '/' } }, true)
    expect(second).toBe(first)
    expect(fake.records.get(first ?? '')?.pinned).toBe(false)
    expect(fake.order).toHaveLength(1)
  })

  it('opens a page of the shell with the tunnel choice it had, and gives one already open none', () => {
    const fake = fakeTabs()
    const id = openSnapshot(fake.tabs, { url: 'orivon://history/', title: '', pinned: false, internal: { page: 'history', path: '/' }, tunnelChoice: 'nym' }, true)
    expect(fake.records.get(id ?? '')?.tunnelChoice).toBe('nym')
    expect(fake.calls).toEqual(['internal history/', `choice ${id ?? ''} nym`])
    const again = openSnapshot(fake.tabs, { url: 'orivon://history/', title: '', pinned: false, internal: { page: 'history', path: '/' }, tunnelChoice: 'socks5' }, true)
    expect(again).toBe(id)
    expect(fake.records.get(id ?? '')?.tunnelChoice).toBe('nym')
    const plain = openSnapshot(fake.tabs, { url: 'orivon://downloads/', title: '', pinned: false, internal: { page: 'downloads', path: '/' } }, true)
    expect(fake.records.get(plain ?? '')).not.toHaveProperty('tunnelChoice')
  })

  it('opens nothing when the window has no room', () => {
    const fake = fakeTabs(false)
    expect(openSnapshot(fake.tabs, { url: 'https://a.example/', title: '', pinned: false }, true)).toBeUndefined()
    expect(fake.calls).toEqual([])
  })
})

describe('openSnapshot with the gateway redirect on', () => {
  afterEach(() => { provideVerifierAccess({ start: () => {}, ready: async () => {} }) })

  it('gives the new tab its saved entries with a gateway address replaced by the .eth name', () => {
    provideVerifierAccess({ start: () => {}, ready: async () => {}, servesName: () => true })
    const fake = fakeTabs(true, { services: { settings: { get: () => true } } })
    const entries = [{ url: 'https://site.eth.limo/a', title: 'One' }, { url: 'https://site.eth.limo/b#f', title: 'Two' }]
    const id = openSnapshot(fake.tabs, { url: 'https://site.eth.limo/b#f', title: 'Two', pinned: false, entries, index: 1 }, true)
    const wc = fake.records.get(id ?? '')?.view.webContents as unknown as { navigationHistory: { restore: ReturnType<typeof vi.fn> } }
    expect(wc.navigationHistory.restore).toHaveBeenCalledExactlyOnceWith({
      entries: [{ url: 'https://site.eth/a', title: 'One' }, { url: 'https://site.eth/b#f', title: 'Two' }],
      index: 1
    })
  })
})
