import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { indexedDbStore } from './store.js'
import type { StoredAccount } from './store.js'

const account = { id: 'a1', label: 'Main', createdAt: 1, backedUp: false, sealed: new Uint8Array([1]) } as unknown as StoredAccount

afterEach(() => { vi.restoreAllMocks() })

describe('the Account\'s storage', () => {
  it('keeps what it put', async () => {
    const store = indexedDbStore(new IDBFactory())
    await store.put(account)
    expect(await store.list()).toEqual([account])
  })

  it('says a put failed when its transaction is aborted after the write was accepted', async () => {
    const real = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: InstanceType<typeof IDBObjectStore>, ...args: Parameters<typeof real>) {
      const request = real.apply(this, args)
      request.addEventListener('success', () => { this.transaction.abort() })
      return request
    })
    const store = indexedDbStore(new IDBFactory())
    await expect(store.put(account)).rejects.toBeDefined()
    expect(await store.list()).toEqual([])
  })

  it('opens again after an open that failed', async () => {
    const factory = new IDBFactory()
    vi.spyOn(factory, 'open').mockImplementationOnce(() => {
      const request = {} as ReturnType<IDBFactory['open']>
      queueMicrotask(() => { request.onerror?.(undefined as never) })
      return request
    })
    const store = indexedDbStore(factory)
    await expect(store.list()).rejects.toBeDefined()
    expect(await store.list()).toEqual([])
  })

  it('opens again after the browser asks for its connection back', async () => {
    const factory = new IDBFactory()
    const open = vi.spyOn(factory, 'open')
    const store = indexedDbStore(factory)
    await store.put(account)
    await new Promise<void>((resolve) => { factory.deleteDatabase('wallet-account').onsuccess = () => { resolve() } })
    expect(await store.list()).toEqual([])
    expect(open).toHaveBeenCalledTimes(2)
  })
})
