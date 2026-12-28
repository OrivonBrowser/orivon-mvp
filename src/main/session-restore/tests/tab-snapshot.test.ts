import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import type { TabRecord } from '../../shell/tab-types.js'
import { boundHistory, MAX_HISTORY_ENTRIES, MAX_TITLE_LENGTH, MAX_URL_LENGTH, rememberOpenedFrom, sanitizeSnapshot, snapshotOf } from '../tab-snapshot.js'

interface FakePage {
  url?: string
  title?: string
  destroyed?: boolean
  entries?: Array<{ url: string, title: string, pageState?: string }>
  active?: number
}

function wcOf (page: FakePage): WebContents {
  return {
    isDestroyed: () => page.destroyed === true,
    getURL: () => page.url ?? 'https://a.example/',
    getTitle: () => page.title ?? 'A',
    navigationHistory: { getAllEntries: () => page.entries ?? [], getActiveIndex: () => page.active ?? 0 }
  } as unknown as WebContents
}

const recordOf = (extra: Partial<TabRecord> = {}): TabRecord => ({ isDashboardTab: false, internalPage: null, pinned: false, ...extra } as unknown as TabRecord)

describe('snapshotOf', () => {
  it('writes down the address, the title and whether the tab is pinned', () => {
    expect(snapshotOf(recordOf({ pinned: true }), wcOf({ url: 'https://a.example/x', title: 'A page' }))).toEqual({ url: 'https://a.example/x', title: 'A page', pinned: true })
  })

  it('does not record the new-tab page, a destroyed page, or an address a tab would refuse', () => {
    expect(snapshotOf(recordOf({ isDashboardTab: true }), wcOf({ url: 'https://localhost:5173/newtab/' }))).toBeNull()
    expect(snapshotOf(recordOf(), wcOf({ destroyed: true }))).toBeNull()
    for (const url of ['view-source:https://a.example/', 'blob:https://a.example/1', 'about:blank', 'javascript:alert(1)', 'file://server/share/passwd', 'chrome://gpu']) {
      expect(snapshotOf(recordOf(), wcOf({ url })), url).toBeNull()
    }
  })

  it('does not record a new-tab page that holds a tunnel choice and has not navigated, and keeps the choice of a tab that has', () => {
    expect(snapshotOf(recordOf({ isDashboardTab: true, tunnelChoice: 'nym' }), wcOf({ url: 'https://localhost:5173/newtab/' }))).toBeNull()
    expect(snapshotOf(recordOf({ tunnelChoice: 'nym' }), wcOf({ url: 'https://a.example/x', title: 'A page' }))).toEqual({ url: 'https://a.example/x', title: 'A page', pinned: false, tunnelChoice: 'nym' })
  })

  it('keeps a restored tab on the address it was opened from until its page commits, then follows the page', () => {
    const record = recordOf({ pinned: true })
    rememberOpenedFrom(record, { url: 'https://slow.example/a', title: 'Saved title', pinned: false })
    expect(snapshotOf(record, wcOf({ url: '', title: '' }))).toEqual({ url: 'https://slow.example/a', title: 'Saved title', pinned: true })
    expect(snapshotOf(record, wcOf({ url: '', title: 'Now' }))?.title).toBe('Now')
    expect(snapshotOf(record, wcOf({ url: 'https://slow.example/b', title: 'B' }))?.url).toBe('https://slow.example/b')
    // Once committed it is not the address to fall back to again.
    expect(snapshotOf(record, wcOf({ url: '', title: '' }))).toBeNull()
  })

  it('does not write down a website open through an app\'s tunnel, whose address would reopen outside it', () => {
    const record = recordOf({ partition: 'orivon-route-tab-1' })
    expect(snapshotOf(record, wcOf({ url: 'https://news.example/story' }))).toBeNull()
  })

  it('writes down the app a tab left for such a website', () => {
    const record = recordOf({ partition: 'orivon-route-tab-1', outer: { back: [{ url: 'https://app.example/', title: 'App' }], forward: [] } })
    expect(snapshotOf(record, wcOf({ url: 'https://news.example/story' }))).toEqual({ url: 'https://app.example/', title: 'App', pinned: false })
  })

  it('records an internal page by its id and path', () => {
    const snapshot = snapshotOf(recordOf({ internalPage: 'settings' }), wcOf({ url: 'orivon://settings/search?q=zoom', title: 'Settings' }))
    expect(snapshot).toEqual({ url: 'orivon://settings/search?q=zoom', title: 'Settings', pinned: false, internal: { page: 'settings', path: '/search?q=zoom' } })
  })

  it('records a package page at the address a person sees, and brings it back there', () => {
    const snapshot = snapshotOf(recordOf({ internalPage: 'package-gui' }), wcOf({ url: 'orivon://integrations/GUI/com.example.app', title: 'App' }))
    expect(snapshot).toEqual({ url: 'orivon://integrations/GUI/com.example.app', title: 'App', pinned: false, internal: { page: 'package-gui', path: '/GUI/com.example.app' } })
    expect(sanitizeSnapshot({ title: 'App', internal: { page: 'package-gui', path: '/GUI/com.example.app' } })).toEqual(snapshot)
  })

  it('does not bring a package page back at a place that is not one, or at a built-in package\'s, which another page shows', () => {
    for (const path of ['/', '/health', '/GUI', '/GUI/orivon.wallet', '/GUI/a/b']) expect(sanitizeSnapshot({ title: 'App', internal: { page: 'package-gui', path } }), path).toBeNull()
  })

  it('falls back to the page root when an internal tab shows no address yet, and never records the private start page', () => {
    expect(snapshotOf(recordOf({ internalPage: 'history' }), wcOf({ url: '' }))?.internal).toEqual({ page: 'history', path: '/' })
    expect(snapshotOf(recordOf({ internalPage: 'private' }), wcOf({ url: 'orivon://private/' }))).toBeNull()
  })

  it('writes a reader tab down as the page it was read from, its article being in memory only', () => {
    expect(snapshotOf(recordOf({ internalPage: 'reader', reader: { source: 't1', address: 'https://news.example/story' } }), wcOf({ url: 'orivon://reader/', title: 'Story' })))
      .toEqual({ url: 'https://news.example/story', title: 'Story', pinned: false })
    expect(snapshotOf(recordOf({ internalPage: 'reader' }), wcOf({ url: 'orivon://reader/' }))).toBeNull()
  })

  it('caps the title and refuses an oversize address instead of cutting it', () => {
    expect(snapshotOf(recordOf(), wcOf({ title: 'x'.repeat(1000) }))?.title).toHaveLength(MAX_TITLE_LENGTH)
    expect(snapshotOf(recordOf(), wcOf({ url: `https://a.example/${'x'.repeat(MAX_URL_LENGTH)}` }))).toBeNull()
  })

  it('keeps back and forward as address and title only, never the page state', () => {
    const entries = [
      { url: 'https://a.example/1', title: 'One', pageState: 'SECRET-FORM-DATA' },
      { url: 'https://a.example/2', title: 'Two', pageState: 'SECRET-FORM-DATA' },
      { url: 'https://a.example/3', title: 'Three', pageState: 'SECRET-FORM-DATA' }
    ]
    const snapshot = snapshotOf(recordOf(), wcOf({ url: 'https://a.example/2', title: 'Two', entries, active: 1 }))
    expect(snapshot?.index).toBe(1)
    expect(snapshot?.entries).toEqual([{ url: 'https://a.example/1', title: 'One' }, { url: 'https://a.example/2', title: 'Two' }, { url: 'https://a.example/3', title: 'Three' }])
    expect(JSON.stringify(snapshot)).not.toContain('SECRET')
    expect(JSON.stringify(snapshot)).not.toContain('pageState')
  })

  it('leaves history out for a tab with one entry, and when the history cannot be read', () => {
    expect(snapshotOf(recordOf(), wcOf({ entries: [{ url: 'https://a.example/', title: 'A' }] }))).not.toHaveProperty('entries')
    const broken = wcOf({})
    Object.defineProperty(broken, 'navigationHistory', { get: () => { throw new Error('gone') } })
    expect(snapshotOf(recordOf(), broken)).toEqual({ url: 'https://a.example/', title: 'A', pinned: false })
  })
})

describe('a tab\'s tunnel choice in a snapshot', () => {
  it('is written down with the tab, so a restored or reopened tab loads its first address through it', () => {
    expect(snapshotOf(recordOf({ tunnelChoice: 'nym' }), wcOf({ url: 'https://a.example/x', title: 'A page' }))).toEqual({ url: 'https://a.example/x', title: 'A page', pinned: false, tunnelChoice: 'nym' })
    for (const choice of ['socks5', 'direct'] as const) expect(snapshotOf(recordOf({ tunnelChoice: choice }), wcOf({}))?.tunnelChoice).toBe(choice)
  })

  it('is written down for a tab asleep, one whose page has not committed, and one reading', () => {
    const asleep = recordOf({ tunnelChoice: 'socks5', sleeping: { url: 'https://a.example/z', title: 'Z', entries: [], index: 0 } } as never)
    expect(snapshotOf(asleep, wcOf({}))?.tunnelChoice).toBe('socks5')
    const loading = recordOf({ tunnelChoice: 'nym' })
    rememberOpenedFrom(loading, { url: 'https://slow.example/a', title: 'Saved title', pinned: false })
    expect(snapshotOf(loading, wcOf({ url: '', title: '' }))).toEqual({ url: 'https://slow.example/a', title: 'Saved title', pinned: false, tunnelChoice: 'nym' })
  })

  it('is written down for a tab showing a page of the shell, which a person can type an address into', () => {
    const history = recordOf({ internalPage: 'history', tunnelChoice: 'nym' })
    expect(snapshotOf(history, wcOf({ url: 'orivon://history/', title: 'History' }))).toEqual({ url: 'orivon://history/', title: 'History', pinned: false, internal: { page: 'history', path: '/' }, tunnelChoice: 'nym' })
    expect(snapshotOf(recordOf({ internalPage: 'history' }), wcOf({ url: 'orivon://history/' }))).not.toHaveProperty('tunnelChoice')
  })

  it('is absent for a tab with none', () => {
    expect(snapshotOf(recordOf(), wcOf({}))).not.toHaveProperty('tunnelChoice')
  })

  it('is read back from a file as data: only the three choices survive, on a page with an address', () => {
    for (const choice of ['nym', 'socks5', 'direct']) expect(sanitizeSnapshot({ url: 'https://a.example/', tunnelChoice: choice })?.tunnelChoice).toBe(choice)
    for (const bad of ['off', '', 'NYM', 3, null, {}, ['nym']]) expect(sanitizeSnapshot({ url: 'https://a.example/', tunnelChoice: bad }), JSON.stringify(bad)).not.toHaveProperty('tunnelChoice')
  })

  it('is read back from a file for a page of the shell as well, and dropped there when it is not one of the three', () => {
    const internal = { page: 'history', path: '/' }
    for (const choice of ['nym', 'socks5', 'direct']) expect(sanitizeSnapshot({ url: 'x', internal, tunnelChoice: choice })?.tunnelChoice).toBe(choice)
    for (const bad of ['off', '', 'NYM', 3, null, {}, ['nym']]) expect(sanitizeSnapshot({ url: 'x', internal, tunnelChoice: bad }), JSON.stringify(bad)).not.toHaveProperty('tunnelChoice')
  })
})

describe('sanitizeSnapshot', () => {
  it('refuses what is not an object, or has no usable address', () => {
    for (const bad of [null, 'x', 4, [], {}, { url: 4 }, { url: 'javascript:alert(1)' }, { url: '' }]) expect(sanitizeSnapshot(bad), JSON.stringify(bad)).toBeNull()
  })

  it('drops history whose shown entry does not match the address, or that has a refused entry in it kept out', () => {
    const base = { url: 'https://a.example/2', title: 'T', pinned: false }
    expect(sanitizeSnapshot({ ...base, entries: [{ url: 'https://a.example/1', title: '' }, { url: 'https://a.example/9', title: '' }], index: 1 })).toEqual(base)
    const kept = sanitizeSnapshot({ ...base, entries: [{ url: 'javascript:1', title: '' }, { url: 'https://a.example/1', title: 'One' }, { url: 'https://a.example/2', title: 'Two' }], index: 2 })
    expect(kept?.entries).toEqual([{ url: 'https://a.example/1', title: 'One' }, { url: 'https://a.example/2', title: 'Two' }])
    expect(kept?.index).toBe(1)
  })

  it('brings a tab saved on a page that moved back on the place it moved to', () => {
    expect(sanitizeSnapshot({ url: 'x', internal: { page: 'extensions', path: '/' } })).toMatchObject({ internal: { page: 'settings', path: '/integrations/type/extension' }, url: 'orivon://settings/integrations/type/extension' })
    expect(sanitizeSnapshot({ url: 'x', internal: { page: 'extensions', path: '/details?id=abc' } })).toMatchObject({ internal: { page: 'settings', path: '/integrations/type/extension/details?id=abc' } })
    expect(sanitizeSnapshot({ url: 'x', internal: { page: 'integrations', path: '/type/web3-score' } })).toMatchObject({ internal: { page: 'settings', path: '/integrations/type/web3-score' }, url: 'orivon://settings/integrations/type/web3-score' })
    for (const internal of [{ page: 'Extensions', path: '/' }, { page: 'extensions', path: 'x' }, { page: 'extensions', path: `/${'x'.repeat(3000)}` }]) {
      expect(sanitizeSnapshot({ url: 'https://a.example/', internal }), JSON.stringify(internal)).toBeNull()
    }
  })

  it('accepts an internal page that exists and refuses one that does not, a path without a slash, the private start page or a reader page, which has no article to show', () => {
    expect(sanitizeSnapshot({ url: 'x', internal: { page: 'history', path: '/' } })).toMatchObject({ internal: { page: 'history', path: '/' }, url: 'orivon://history/' })
    for (const internal of [{ page: 'nope', path: '/' }, { page: 'settings', path: 'x' }, { page: 'settings', path: 4 }, { page: 'private', path: '/' }, { page: 'reader', path: '/' }, { page: 'settings', path: `/${'x'.repeat(3000)}` }]) {
      expect(sanitizeSnapshot({ url: 'https://a.example/', internal }), JSON.stringify(internal)).toBeNull()
    }
  })

  it('treats anything but true as not pinned', () => {
    expect(sanitizeSnapshot({ url: 'https://a.example/', pinned: 'yes' })?.pinned).toBe(false)
  })
})

describe('boundHistory', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ url: `https://a.example/${String(i)}`, title: '' }))

  it('keeps the entries nearest the one shown, and moves the index with them', () => {
    for (const shown of [0, 60, 119]) {
      const bounded = boundHistory(many, shown)
      expect(bounded.entries).toHaveLength(MAX_HISTORY_ENTRIES)
      expect(bounded.entries[bounded.index]).toBe(many[shown])
    }
  })

  it('leaves a short list alone', () => {
    expect(boundHistory(many.slice(0, 3), 2)).toEqual({ entries: many.slice(0, 3), index: 2 })
  })
})
