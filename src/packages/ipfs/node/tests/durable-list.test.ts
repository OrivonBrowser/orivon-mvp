// The lists the node page answers for are committed to the disk before it answers: what a write resolved for is what a connection made afterwards (a page that restarted) reads, and the transaction asks for a
// strict commit. A page's `localStorage` commits later than its `setItem` returns, so it could not give this.
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { durableLists } from '../durable-list.js'
import { createForget } from '../forget.js'
import { createKeptSpaces } from '../kept-spaces.js'

const SPACE = 'a'.repeat(43)
const OTHER = 'b'.repeat(43)

afterEach(() => { vi.restoreAllMocks() })

describe('a list in the page\'s durable storage', () => {
  it('reads as empty before anything is written, and what a write resolved for is read by a page that starts afterwards', async () => {
    const factory = new IDBFactory()
    expect(await durableLists(factory)('kept').read()).toEqual([])
    await durableLists(factory)('kept').write([SPACE, OTHER])
    expect(await durableLists(new IDBFactory())('kept').read()).toEqual([])
    expect(await durableLists(factory)('kept').read()).toEqual([SPACE, OTHER])
  })

  it('keeps each name apart, and replaces the whole list at a write', async () => {
    const factory = new IDBFactory()
    const lists = durableLists(factory)
    await lists('kept').write([SPACE, OTHER])
    await lists('pending').write([OTHER])
    await lists('kept').write([SPACE])
    expect(await lists('kept').read()).toEqual([SPACE])
    expect(await lists('pending').read()).toEqual([OTHER])
  })

  it('asks for a strict commit at every write', async () => {
    const asked: Array<[unknown, unknown]> = []
    const real = IDBDatabase.prototype.transaction
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
      asked.push([args[1], args[2]])
      return real.apply(this, args)
    })
    const lists = durableLists(new IDBFactory())
    await lists('kept').write([SPACE])
    await lists('kept').read()
    expect(asked.filter(([mode]) => mode === 'readwrite')).toEqual([['readwrite', { durability: 'strict' }]])
  })

  it('reads what is not a list of spaces as empty, and drops what is not a space from a list', async () => {
    const factory = new IDBFactory()
    const opening = factory.open('orivon-ipfs-node-lists', 1)
    opening.onupgradeneeded = () => { opening.result.createObjectStore('lists') }
    const database = await new Promise<IDBDatabase>((resolve) => { opening.onsuccess = () => { resolve(opening.result) } })
    const put = (key: string, value: unknown): Promise<void> => new Promise((resolve) => {
      const transaction = database.transaction('lists', 'readwrite')
      transaction.objectStore('lists').put(value, key)
      transaction.oncomplete = () => { resolve() }
    })
    await put('kept', 'not a list')
    await put('pending', [SPACE, 7, '', null, OTHER])
    database.close()
    const lists = durableLists(factory)
    expect(await lists('kept').read()).toEqual([])
    expect(await lists('pending').read()).toEqual([SPACE, OTHER])
  })

  it('rejects at a storage that cannot be opened, and opens again at the next call', async () => {
    const real = new IDBFactory()
    let failing = true
    const factory = { open: (name: string, version?: number): IDBOpenDBRequest => {
      if (!failing) return real.open(name, version)
      const request = {} as IDBOpenDBRequest
      queueMicrotask(() => { request.onerror?.(new Event('error')) })
      return request
    } } as unknown as IDBFactory
    const lists = durableLists(factory)
    await expect(lists('kept').write([SPACE])).rejects.toThrow()
    await expect(lists('kept').read()).rejects.toThrow()
    failing = false
    await lists('kept').write([SPACE])
    expect(await lists('kept').read()).toEqual([SPACE])
  })
})

describe('the node page over its durable lists', () => {
  it('lists a space before the node is asked, and a page that starts after a quit still lists it', async () => {
    const factory = new IDBFactory()
    expect(await createKeptSpaces(durableLists(factory)('kept-spaces')).note(SPACE)).toBe(true)
    expect(await createKeptSpaces(durableLists(factory)('kept-spaces')).all()).toEqual([SPACE])
  })

  it('answers the browser for a retirement only once it is committed, and a page that starts after a quit finds it pending', async () => {
    const factory = new IDBFactory()
    const lists = durableLists(factory)
    const kept = createKeptSpaces(lists('kept-spaces'))
    await kept.note(SPACE)
    const down = { ok: false as const, failure: 'unavailable' as const, reason: 'the node is down' }
    const keeps = { pins: async () => down, pin: async () => down } as unknown as Parameters<typeof createForget>[0]['keeps']
    const forget = createForget({ keeps, reader: { forget: () => {}, forgetAll: () => {} }, kept, pending: lists('pending-forgets'), emptyStore: async () => {} })
    expect(await forget.record([SPACE])).toBe(true)
    // The page is gone before it let go of anything: what it was told is read from the disk at the next start.
    expect(await durableLists(factory)('pending-forgets').read()).toEqual([SPACE])
    expect(await createKeptSpaces(durableLists(factory)('kept-spaces')).all()).toEqual([])
  })
})
