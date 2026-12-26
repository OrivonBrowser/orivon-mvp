import { beforeEach, describe, expect, it, vi } from 'vitest'
import { inject, reset } from './harness.js'

vi.mock('electron', async () => (await import('./electron-mock.js')).electronMock)

/** A local area holding `items`, as Electron's native one does. */
function fakeLocal (items: Record<string, unknown>): any {
  return {
    get: vi.fn(async () => ({ ...items })),
    set: vi.fn(async (values: Record<string, unknown>) => { Object.assign(items, values) })
  }
}
const storageOf = (local: unknown): any => inject({
  manifest: { manifest_version: 2, permissions: ['storage'] }, chrome: { storage: { local } }
}).chrome

beforeEach(reset)

describe('chrome.storage.managed', () => {
  it('stays the same size when an extension caches managed storage into local on every start', async () => {
    const items: Record<string, unknown> = { selectedFilterLists: ['easylist'], version: '1.0' }
    const local = fakeLocal(items)
    const chrome = storageOf(local)
    // What uBlock Origin's vAPI.adminStorage does each time it is read.
    for (let start = 0; start < 5; start++) {
      const store = await chrome.storage.managed.get()
      await chrome.storage.local.set({ cachedManagedStorage: store ?? {} })
    }
    expect(items['cachedManagedStorage']).toEqual({})
    expect(JSON.stringify(items).length).toBeLessThan(100)
    expect(local.get).not.toHaveBeenCalled()
  })

  it('answers a callback at once and returns nothing, as Chrome does', () => {
    const { storage } = storageOf(fakeLocal({ a: 1 }))
    const seen: unknown[] = []
    expect(storage.managed.get(null, (value: unknown) => { seen.push(value) })).toBeUndefined()
    storage.managed.getKeys((value: unknown) => { seen.push(value) })
    storage.managed.getBytesInUse(null, (value: unknown) => { seen.push(value) })
    expect(seen).toEqual([{}, [], 0])
  })

  it('refuses every write, through the promise or the callback', async () => {
    const local = fakeLocal({})
    const chrome = storageOf(local)
    for (const name of ['set', 'remove', 'clear', 'setAccessLevel']) {
      await expect(chrome.storage.managed[name]({})).rejects.toThrow('This is a read-only store.')
    }
    const seen: unknown[] = []
    expect(chrome.storage.managed.remove('a', (...args: unknown[]) => { seen.push(chrome.runtime.lastError?.message, args.length) })).toBeUndefined()
    expect(seen).toEqual(['This is a read-only store.', 0])
    expect(chrome.runtime.lastError).toBeUndefined()
    expect(local.set).not.toHaveBeenCalled()
  })

  it('puts lastError back even when the callback throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const chrome = storageOf(fakeLocal({}))
    expect(() => chrome.storage.managed.clear(() => { throw new Error('boom') })).not.toThrow()
    expect(chrome.runtime.lastError).toBeUndefined()
    error.mockRestore()
  })

  it('has a change event that never fires', () => {
    const { onChanged } = storageOf(fakeLocal({})).storage.managed
    onChanged.addListener(() => {})
    expect(onChanged.hasListener(() => {})).toBe(false)
    expect(onChanged.hasListeners()).toBe(false)
  })

  it('keeps sync on the local store, and offers none without one', () => {
    const local = fakeLocal({})
    const { storage } = storageOf(local)
    expect(storage.sync).toBe(storage.local)
    expect(storage.local).toBe(local)
    expect('sync' in inject({ chrome: { storage: { sync: {} } } }).chrome.storage).toBe(false)
  })
})
