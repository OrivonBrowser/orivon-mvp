import 'fake-indexeddb/auto'
import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { storageKeptSource } from '../storage-kept.js'

interface Parts { localStorage?: Pick<Storage, 'length'>, cookie?: string, indexedDB?: Pick<IDBFactory, 'databases'>, caches?: Pick<CacheStorage, 'keys'> }

const nothing: Parts = { localStorage: { length: 0 }, cookie: '', indexedDB: { databases: async () => [] }, caches: { keys: async () => [] } }

/** The function from its source alone, in a context that holds only the web globals it reads. */
async function kept (parts: Parts): Promise<unknown> {
  const merged = { ...nothing, ...parts }
  const context = createContext({ localStorage: merged.localStorage, document: { cookie: merged.cookie }, indexedDB: merged.indexedDB, caches: merged.caches })
  return await (runInContext(storageKeptSource(), context) as Promise<unknown>)
}

describe('whether the origin of a document keeps anything in this browser', () => {
  it('is false for an origin with no cookie, local storage, database or cache', async () => {
    expect(await kept({})).toBe(false)
  })

  it.each([
    ['a local storage key', { localStorage: { length: 1 } }],
    ['a cookie', { cookie: 'session=1' }],
    ['an IndexedDB database', { indexedDB: { databases: async () => [{ name: 'keys', version: 1 }] } }],
    ['a cache', { caches: { keys: async () => ['checked'] } }]
  ] satisfies ReadonlyArray<readonly [string, Parts]>)('is true for %s', async (_what, parts) => {
    expect(await kept(parts)).toBe(true)
  })

  it('is true for an origin whose storage cannot be read, since nothing says it is empty', async () => {
    const unreadable = { get length (): number { throw new DOMException('denied', 'SecurityError') } }
    expect(await kept({ localStorage: unreadable })).toBe(true)
    expect(await kept({ indexedDB: { databases: async () => { throw new Error('closed') } } })).toBe(true)
  })

  it('is false where this document has no caches and no way to list databases, and nothing else is kept', async () => {
    expect(await kept({ caches: undefined as never, indexedDB: {} as never })).toBe(false)
  })
})
