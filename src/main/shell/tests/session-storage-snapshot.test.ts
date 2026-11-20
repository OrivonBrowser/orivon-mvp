import { describe, expect, it } from 'vitest'
import { parseStorageEntries, restoreConsumed, SESSION_STORAGE_LIMIT_CHARS, StorageHandoff } from '../session-storage-snapshot.js'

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
