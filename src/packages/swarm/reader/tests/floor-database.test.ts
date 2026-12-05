// The floors database is made again, with its floors lost, only when what is found is a database of another shape: an error of the browser while it is looked at (a full quota, a connection that is closing), or an
// open that fails or is blocked, says nothing of the shape, so the database is left as it is and the feed read ends as unavailable.
import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { partitionedFeedIndexes } from '../feed-indexes.js'
import { connect } from '../floor-database.js'
import { pageStorage } from './page-storage.test-helpers.js'

const OWNER = 'a'.repeat(40)
const TOPIC = 'b'.repeat(64)

let made = 0
const freshName = (): string => `swarm-floor-shape-test-${String(++made)}`

/** A database `name` made by something else: the stores `stores` (each with the indexes `indexes` lists), and one row in the first of them. */
async function foreign (name: string, stores: readonly string[], indexes: readonly string[]): Promise<void> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(name, 1)
    opening.onupgradeneeded = () => {
      for (const store of stores) {
        const created = opening.result.createObjectStore(store)
        for (const index of indexes) created.createIndex(index, index)
      }
    }
    opening.onsuccess = () => { resolve(opening.result) }
    opening.onerror = () => { reject(opening.error ?? new Error('no database')) }
  })
  const first = stores[0]
  if (first !== undefined) {
    const writing = database.transaction(first, 'readwrite')
    writing.objectStore(first).put({ feeds: { [`${OWNER}/${TOPIC}`]: '9' }, at: 1 }, 'space-1')
    await new Promise<void>((resolve, reject) => {
      writing.oncomplete = () => { resolve() }
      writing.onerror = () => { reject(writing.error ?? new Error('not written')) }
    })
  }
  database.close()
}

const namesOf = async (name: string): Promise<{ readonly stores: string[], readonly indexes: string[] }> => {
  const database = await connect(indexedDB, name)
  if (database === undefined) throw new Error('the database did not open')
  const indexes = [...database.transaction('spaces', 'readonly').objectStore('spaces').indexNames]
  const stores = [...database.objectStoreNames]
  database.close()
  return { stores, indexes }
}

describe('the floors database a page opens', () => {
  it('is deleted and made again, with its floors, when it has no store of the shape this store reads by, or no index', async () => {
    for (const [stores, indexes] of [[['spaces'], ['at', 'room']], [['spaces', 'meta'], ['at']], [['spaces', 'meta'], []]] as const) {
      const name = freshName()
      await foreign(name, stores, indexes)
      const lines: string[] = []
      const indexesOf = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
      expect(await indexesOf.of('space-1').highest(OWNER, TOPIC), stores.join()).toBeUndefined()
      await indexesOf.settled()
      expect(await namesOf(name)).toEqual({ stores: ['meta', 'spaces'], indexes: ['at', 'room'] })
      expect(lines).toEqual([])
    }
  })

  it('is kept, with its floors, when the browser fails while the shape is looked at, and the feed read ends as unavailable until it can be looked at', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    first.of('space-1').record(OWNER, TOPIC, 7n)
    await first.settled()
    const lines: string[] = []
    const second = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    const looking = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(() => { throw new DOMException('the quota is full', 'QuotaExceededError') })
    try {
      await expect(second.of('space-1').highest(OWNER, TOPIC)).rejects.toMatchObject({ name: 'ResolutionError', failure: 'unavailable' })
    } finally {
      looking.mockRestore()
    }
    expect(lines.filter((line) => line.includes('could not be opened'))).toHaveLength(1)
    expect(await second.of('space-1').highest(OWNER, TOPIC)).toBe(7n)
  })

  it('is not opened, and not deleted, when the open fails or is blocked', async () => {
    for (const event of ['onerror', 'onblocked'] as const) {
      const deleting = vi.fn()
      const factory = {
        open: () => {
          const request = {} as unknown as IDBOpenDBRequest
          queueMicrotask(() => { request[event]?.call(request, new Event(event.slice(2)) as never) })
          return request
        },
        deleteDatabase: deleting
      } as unknown as IDBFactory
      expect(await connect(factory, freshName()), event).toBeUndefined()
      expect(deleting, event).not.toHaveBeenCalled()
    }
  })
})
