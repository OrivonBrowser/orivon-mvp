import { describe, expect, it } from 'vitest'
import { parseStorageEntries, restoreConsumed, SESSION_STORAGE_LIMIT_CHARS, StorageHandoff, storageMayCross } from '../session-storage-snapshot.js'

describe('parseStorageEntries', () => {
  it('takes the pairs of strings a page reported, in the order it reported them', () => {
    expect(parseStorageEntries([['challenge', 'one'], ['theme', 'dark']])).toEqual({ ok: true, entries: [['challenge', 'one'], ['theme', 'dark']] })
    expect(parseStorageEntries([])).toEqual({ ok: true, entries: [] })
  })

  it('refuses anything that is not a list of pairs of strings: the renderer is not trusted to send the shape', () => {
    for (const bad of [null, undefined, 'x', 3, {}, [['a']], [['a', 'b', 'c']], [['a', 1]], [[1, 'b']], ['ab'], [null]]) {
      expect(parseStorageEntries(bad)).toEqual({ ok: false, why: 'malformed' })
    }
  })

  it('takes what fills the limit Chromium keeps, counting keys and values, and refuses one character more', () => {
    const half = SESSION_STORAGE_LIMIT_CHARS / 2
    expect(parseStorageEntries([['k'.repeat(half), 'v'.repeat(half)]]).ok).toBe(true)
    expect(parseStorageEntries([['k'.repeat(half), 'v'.repeat(half + 1)]])).toEqual({ ok: false, why: 'past the limit' })
    expect(parseStorageEntries([['a', 'v'.repeat(half)], ['b', 'v'.repeat(half)]])).toEqual({ ok: false, why: 'past the limit' })
  })

  it('refuses a report past the limit whole and never cuts it', () => {
    const parsed = parseStorageEntries([['small', 'one'], ['big', 'v'.repeat(SESSION_STORAGE_LIMIT_CHARS)]])
    expect(parsed).toEqual({ ok: false, why: 'past the limit' })
  })
})

describe('restoreConsumed', () => {
  it('keeps what the page holds now, as it holds it, and brings back what its document began with and the page has since removed', () => {
    const began = [['challenge', 'one'], ['theme', 'dark']] as const
    const now = [['theme', 'light'], ['made', 'x']] as const
    expect(restoreConsumed(began, now)).toEqual([['theme', 'light'], ['made', 'x'], ['challenge', 'one']])
  })

  it('is what the page holds now when its document began with nothing, and what it began with when the page holds nothing now', () => {
    expect(restoreConsumed([], [['made', 'x']])).toEqual([['made', 'x']])
    expect(restoreConsumed([['challenge', 'one']], [])).toEqual([['challenge', 'one']])
  })

  it('never puts a value it began with over one the page holds now', () => {
    expect(restoreConsumed([['count', '1']], [['count', '2']])).toEqual([['count', '2']])
  })

  it('is what the page holds now when both together would pass the limit Chromium keeps', () => {
    const now = [['now', 'v'.repeat(SESSION_STORAGE_LIMIT_CHARS - 10)]] as const
    expect(restoreConsumed([['began', 'v'.repeat(100)]], now)).toEqual(now)
  })
})

describe('StorageHandoff', () => {
  const view = (): object => ({})
  const snapshot = { origin: 'https://a.example', entries: [['challenge', 'one']] as const }

  it('hands what it holds to the same origin', () => {
    const handoff = new StorageHandoff<object>()
    const target = view()
    handoff.hold(target, snapshot)
    expect(handoff.take(target, 'https://a.example')).toEqual([['challenge', 'one']])
  })

  it('hands it once: the next document of the view finds nothing', () => {
    const handoff = new StorageHandoff<object>()
    const target = view()
    handoff.hold(target, snapshot)
    expect(handoff.take(target, 'https://a.example')).toBeDefined()
    expect(handoff.take(target, 'https://a.example')).toBeUndefined()
    expect(handoff.holds(target)).toBe(false)
  })

  it('hands it to no other origin, and an origin that asks first ends the hold, so the page it was read from never gets it late', () => {
    const handoff = new StorageHandoff<object>()
    const target = view()
    handoff.hold(target, snapshot)
    expect(handoff.take(target, 'https://other.example')).toBeUndefined()
    expect(handoff.take(target, 'https://a.example')).toBeUndefined()
  })

  it('hands it to no document with no origin', () => {
    const handoff = new StorageHandoff<object>()
    const target = view()
    handoff.hold(target, snapshot)
    expect(handoff.take(target, null)).toBeUndefined()
    expect(handoff.holds(target)).toBe(false)
  })

  it('keeps each view\'s hold apart, and lets one be dropped', () => {
    const handoff = new StorageHandoff<object>()
    const first = view()
    const second = view()
    handoff.hold(first, snapshot)
    handoff.hold(second, { origin: 'https://a.example', entries: [['other', 'two']] })
    handoff.drop(first)
    expect(handoff.take(first, 'https://a.example')).toBeUndefined()
    expect(handoff.take(second, 'https://a.example')).toEqual([['other', 'two']])
  })

  it('holds nothing for a view it was never given', () => {
    expect(new StorageHandoff<object>().take(view(), 'https://a.example')).toBeUndefined()
  })
})

describe('storageMayCross', () => {
  const NYM = 'persist:profile-nym-1'
  const PROXY = 'persist:profile-socks5-1'
  const APP = 'persist:app-1'
  const TEMPORARY = 'orivon-route-tab-0123456789abcdef01'
  const LOCAL = 'persist:orivon-local-files'

  it('carries when the session does not change: the app flag rebuilds a view in the session it was in', () => {
    expect(storageMayCross({ from: undefined, to: undefined, site: undefined, app: undefined })).toBe(true)
    expect(storageMayCross({ from: NYM, to: NYM, site: NYM, app: undefined })).toBe(true)
    expect(storageMayCross({ from: APP, to: APP, site: undefined, app: APP })).toBe(true)
  })

  it('carries from the website session this origin gets under the tab\'s choice to the app\'s own, and back', () => {
    expect(storageMayCross({ from: undefined, to: APP, site: undefined, app: APP })).toBe(true)
    expect(storageMayCross({ from: NYM, to: APP, site: NYM, app: APP })).toBe(true)
    expect(storageMayCross({ from: APP, to: undefined, site: undefined, app: APP })).toBe(true)
    expect(storageMayCross({ from: APP, to: NYM, site: NYM, app: APP })).toBe(true)
  })

  it('refuses a move that changes the tunnel a website runs in: what one route saw is not shown to another', () => {
    // A tunnel turned on for the site while its page loads: the shared session's page, then the tunnel's profile.
    expect(storageMayCross({ from: undefined, to: NYM, site: NYM, app: undefined })).toBe(false)
    expect(storageMayCross({ from: NYM, to: undefined, site: undefined, app: undefined })).toBe(false)
    expect(storageMayCross({ from: NYM, to: PROXY, site: PROXY, app: undefined })).toBe(false)
    // The same with an app of its own partition: the page was in a session the tab's choice no longer gives the site.
    expect(storageMayCross({ from: undefined, to: APP, site: NYM, app: APP })).toBe(false)
    expect(storageMayCross({ from: APP, to: undefined, site: NYM, app: APP })).toBe(false)
    expect(storageMayCross({ from: NYM, to: APP, site: PROXY, app: APP })).toBe(false)
  })

  it('refuses a temporary routed session and a local file\'s, in either direction', () => {
    for (const other of [TEMPORARY, LOCAL]) {
      expect(storageMayCross({ from: other, to: undefined, site: undefined, app: undefined })).toBe(false)
      expect(storageMayCross({ from: undefined, to: other, site: undefined, app: undefined })).toBe(false)
      expect(storageMayCross({ from: other, to: APP, site: undefined, app: APP })).toBe(false)
      expect(storageMayCross({ from: APP, to: other, site: undefined, app: APP })).toBe(false)
    }
  })

  it('refuses any other pair of sessions, and a pair across the app\'s partition when the origin has none', () => {
    expect(storageMayCross({ from: 'persist:other', to: APP, site: undefined, app: APP })).toBe(false)
    expect(storageMayCross({ from: undefined, to: 'persist:other', site: undefined, app: APP })).toBe(false)
    expect(storageMayCross({ from: undefined, to: APP, site: undefined, app: undefined })).toBe(false)
  })
})
