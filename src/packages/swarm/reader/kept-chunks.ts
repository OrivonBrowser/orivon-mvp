// What the Swarm reader keeps of what it verified, in the reader page's own IndexedDB, one space for each stamp the browser hands a call (`IntegrationCallContext.partition`, or a mount's partition). A chunk is
// written only after the reader checked it against its address, is read back only after the same check is made again (a row that fails it is deleted), and is looked up under the stamp it was kept for, so
// one site's rows answer no other site. The update a feed was last followed to is kept the same way, and handed back unchecked for `followKept` to verify. Everything here is an optimisation: a store that
// cannot be opened or written keeps nothing, and the chunk is fetched again. The browser's retirement of a space (`forget`) deletes its rows, queued ones included, and the store takes nothing more for that space, nor does the memory in front of it: a read or a
// mount still running for a deleted site keeps no chunk, in the store or in memory, and no fetch is started for its space.
import { BlockCache, SharedFetch } from '../../../protocols/gateways/cache.js'
import type { BlockMemory, StartFetch } from '../../../protocols/gateways/cache.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { CHECK_HERE } from '../../../protocols/swarm/chunk-check.js'
import type { CheckedOn, ChunkChecker } from '../../../protocols/swarm/chunk-check.js'
import { MAX_CHUNK_BYTES, MAX_SOC_BYTES } from '../../../protocols/swarm/chunk.js'
import type { FeedId, KeptFeedUpdates, KeptUpdate } from '../../../protocols/swarm/feed.js'

/**
 * The chunks kept at most, the oldest written going first. Each is at most `MAX_CHUNK_BYTES` (4,104), so 65,536 of them are at most 256 MiB, the room the verifier host's chunk file was given: a few hundred
 * sites' worth of pages, and a bound on what a page of the browser can be made to write to its own origin's storage.
 */
export const MAX_KEPT_CHUNKS = 65_536
/** The feed updates kept at most (one for each feed and space), the oldest written going first. */
export const MAX_KEPT_UPDATES = 4096
/**
 * The retired spaces remembered at most, the one retired longest ago going first. The sender keeps up to 4,096 stamps for an integration and a Clear retires them all, so the bound is twice that: a write for a space
 * retired by that Clear is still refused. A stamp is never named again once retired, so a space that falls out of the set is one nothing writes for.
 */
export const MAX_RETIRED_SPACES = 8192
/** Eviction stops at this share of the bound, so the next write does not evict again. */
const KEPT_AFTER_EVICTION = 0.9
/** The spaces a store remembers it was asked about, so a clear can retire them: the oldest is let go of past it. */
const MAX_SEEN = 4096
const FLUSH_ROWS = 64
const FLUSH_MS = 250
const ADDRESS = /^[0-9a-f]{64}$/
const INDEX = /^\d{1,20}$/
const CHUNKS = 'chunks'
const UPDATES = 'updates'

/** One chunk written, or waiting to be. */
interface Row {
  readonly partition: string
  readonly address: string
  readonly bytes: Uint8Array
}

/** What a store of kept chunks does. Every method resolves and none rejects: a store that fails answers as an empty one. `forget` and `forgetAll` resolve whether the rows are gone: true only when the delete committed, false when it failed or the database did not open (an earlier run's rows may be in it). */
export interface KeptStore {
  /** Queues `bytes`, a chunk the reader checked, under `address` for `partition`; written within a moment or once enough are queued. Nothing is queued for a retired `partition`. */
  readonly put: (partition: string, address: string, bytes: Uint8Array) => void
  /** The chunk kept for `address` in `partition`, unchecked; a queued one is answered too. */
  readonly get: (partition: string, address: string) => Promise<Uint8Array | undefined>
  /** Deletes the chunk kept for `address` in `partition`. */
  readonly drop: (partition: string, address: string) => Promise<void>
  /** Keeps `chunk` as the update `feed` was followed to in `partition`, in place of an older one; nothing is kept for a retired `partition`. */
  readonly putUpdate: (partition: string, feed: FeedId, index: bigint, chunk: Uint8Array) => Promise<void>
  readonly getUpdate: (partition: string, feed: FeedId) => Promise<KeptUpdate | undefined>
  /** Deletes what is kept for `feed` in `partition` while it is still update `index`. */
  readonly dropUpdate: (partition: string, feed: FeedId, index: bigint) => Promise<void>
  /** Deletes everything kept for each of `partitions`: chunks, queued ones and feed updates; those partitions are retired, and `put` and `putUpdate` refuse them from then on. */
  readonly forget: (partitions: readonly string[]) => Promise<boolean>
  /** Deletes everything kept for every space, queued rows included, and retires every space this store was asked about before: the browser cleared what every stamp is made with. Resolves false when the delete did not commit. */
  readonly forgetAll: () => Promise<boolean>
  /** Whether `partition` was retired by `forget` or `forgetAll` and is still remembered as retired (see `MAX_RETIRED_SPACES`). Whatever sits in front of the store takes nothing for it either. */
  readonly retired: (partition: string) => boolean
  /** Writes what is queued; resolves once every operation made so far has finished. */
  readonly settled: () => Promise<void>
}

const feedKey = (feed: FeedId): string => `${feed.owner}/${feed.topic}`
export const request = <T>(made: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  made.onsuccess = () => { resolve(made.result) }
  made.onerror = () => { reject(made.error ?? new Error('the kept chunks could not be read')) }
})
export const finished = (transaction: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  transaction.oncomplete = () => { resolve() }
  transaction.onerror = () => { reject(transaction.error ?? new Error('the kept chunks could not be written')) }
  transaction.onabort = () => { reject(transaction.error ?? new Error('the kept chunks could not be written')) }
})
/** All the keys of one space: addresses and feed names are lowercase hex and `/`, below the last character of the range. */
const spaceRange = (partition: string): IDBKeyRange => IDBKeyRange.bound([partition, ''], [partition, '\uffff'])

/** A kept row's bytes, when the value is what this store writes. */
function bytesOf (value: unknown, limit: number): Uint8Array | undefined {
  const held = typeof value === 'object' && value !== null ? (value as { bytes?: unknown }).bytes : undefined
  return held instanceof Uint8Array && held.length <= limit ? new Uint8Array(held) : undefined
}

/** The store over `factory`'s database `name`, opened at the first use. */
export function createKeptStore (name: string, factory: IDBFactory = indexedDB, bounds: { readonly chunks?: number, readonly updates?: number, readonly retired?: number } = {}): KeptStore {
  const maxChunks = bounds.chunks ?? MAX_KEPT_CHUNKS
  const maxUpdates = bounds.updates ?? MAX_KEPT_UPDATES
  const maxRetired = bounds.retired ?? MAX_RETIRED_SPACES
  const queued = new Map<string, Row>()
  const seen = new Set<string>()
  const retired = new Set<string>()
  let clock = 0
  let opened: Promise<IDBDatabase | undefined> | undefined
  /** Every operation runs after the one before it, so a forget never overtakes a write it was made after. */
  let chain: Promise<unknown> = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined

  /** The database, made as this store shapes it: one that exists without its object stores (made by anything else) is deleted and made again. */
  const connect = (remake: boolean): Promise<IDBDatabase | undefined> => new Promise<IDBDatabase | undefined>((resolve) => {
    try {
      const opening = factory.open(name, 1)
      opening.onupgradeneeded = () => {
        opening.result.createObjectStore(CHUNKS).createIndex('at', 'at')
        opening.result.createObjectStore(UPDATES).createIndex('at', 'at')
      }
      opening.onsuccess = () => {
        const database = opening.result
        if (database.objectStoreNames.contains(CHUNKS) && database.objectStoreNames.contains(UPDATES)) { resolve(database); return }
        database.close()
        if (!remake) { resolve(undefined); return }
        const deleting = factory.deleteDatabase(name)
        deleting.onsuccess = () => { void connect(false).then(resolve) }
        deleting.onerror = () => { resolve(undefined) }
        deleting.onblocked = () => { resolve(undefined) }
      }
      opening.onerror = () => { resolve(undefined) }
      opening.onblocked = () => { resolve(undefined) }
    } catch {
      resolve(undefined)
    }
  })

  const open = (): Promise<IDBDatabase | undefined> => {
    opened ??= connect(true).then(async (database) => {
      if (database === undefined) return undefined
      // The logical clock continues from the newest row, so what is written is always newer than what is kept.
      for (const store of [CHUNKS, UPDATES]) {
        const newest = await request(database.transaction(store, 'readonly').objectStore(store).index('at').openCursor(null, 'prev')).catch(() => null)
        const at = newest === null ? 0 : (newest.value as { at?: unknown }).at
        if (typeof at === 'number' && at > clock) clock = at
      }
      return database
    })
    return opened
  }

  /** Runs `step` after every earlier operation; a failure of it is no failure of the caller's. */
  const run = <T>(fallback: T, step: (database: IDBDatabase) => Promise<T>): Promise<T> => {
    const next = chain.then(async () => {
      const database = await open()
      if (database === undefined) return fallback
      try {
        return await step(database)
      } catch {
        return fallback
      }
    })
    chain = next
    return next
  }

  /** Deletes the oldest rows of `store` past `max`, down to `KEPT_AFTER_EVICTION` of it. */
  const evict = async (transaction: IDBTransaction, store: string, max: number): Promise<void> => {
    const objects = transaction.objectStore(store)
    const count = await request(objects.count())
    if (count <= max) return
    let surplus = count - Math.floor(max * KEPT_AFTER_EVICTION)
    await new Promise<void>((resolve, reject) => {
      const cursor = objects.index('at').openCursor()
      cursor.onerror = () => { reject(cursor.error ?? new Error('the kept chunks could not be trimmed')) }
      cursor.onsuccess = () => {
        const at = cursor.result
        if (at === null || surplus <= 0) { resolve(); return }
        at.delete()
        surplus--
        at.continue()
      }
    })
  }

  const flush = (): Promise<void> => {
    if (timer !== undefined) { clearTimeout(timer); timer = undefined }
    const rows = [...queued.values()]
    if (rows.length === 0) return chain.then(() => undefined)
    for (const row of rows) if (queued.get(`${row.partition}\n${row.address}`) === row) queued.delete(`${row.partition}\n${row.address}`)
    return run<void>(undefined, async (database) => {
      const transaction = database.transaction(CHUNKS, 'readwrite')
      const done = finished(transaction)
      const objects = transaction.objectStore(CHUNKS)
      for (const row of rows) objects.put({ bytes: row.bytes, at: ++clock }, [row.partition, row.address])
      await evict(transaction, CHUNKS, maxChunks)
      await done
    })
  }

  const touch = (partition: string): void => {
    seen.delete(partition)
    seen.add(partition)
    while (seen.size > MAX_SEEN) seen.delete(seen.values().next().value as string)
  }
  const retire = (partitions: Iterable<string>): void => {
    for (const partition of partitions) {
      seen.delete(partition)
      retired.delete(partition)
      retired.add(partition)
    }
    while (retired.size > maxRetired) retired.delete(retired.values().next().value as string)
  }

  const later = (): void => {
    if (queued.size >= FLUSH_ROWS) { void flush(); return }
    timer ??= setTimeout(() => { timer = undefined; void flush() }, FLUSH_MS)
  }

  return {
    put (partition, address, bytes) {
      if (!ADDRESS.test(address) || partition === '' || retired.has(partition) || bytes.length > MAX_CHUNK_BYTES) return
      touch(partition)
      queued.set(`${partition}\n${address}`, { partition, address, bytes: new Uint8Array(bytes) })
      later()
    },
    async get (partition, address) {
      if (!ADDRESS.test(address)) return undefined
      touch(partition)
      const waiting = queued.get(`${partition}\n${address}`)
      if (waiting !== undefined) return new Uint8Array(waiting.bytes)
      return await run<Uint8Array | undefined>(undefined, async (database) => {
        const found: unknown = await request(database.transaction(CHUNKS, 'readonly').objectStore(CHUNKS).get([partition, address]))
        return found === undefined ? undefined : bytesOf(found, MAX_CHUNK_BYTES)
      })
    },
    async drop (partition, address) {
      queued.delete(`${partition}\n${address}`)
      await run<void>(undefined, async (database) => {
        const transaction = database.transaction(CHUNKS, 'readwrite')
        const done = finished(transaction)
        transaction.objectStore(CHUNKS).delete([partition, address])
        await done
      })
    },
    async putUpdate (partition, feed, index, chunk) {
      if (partition === '' || retired.has(partition) || chunk.length > MAX_SOC_BYTES) return
      touch(partition)
      await run<void>(undefined, async (database) => {
        const transaction = database.transaction(UPDATES, 'readwrite')
        const done = finished(transaction)
        const objects = transaction.objectStore(UPDATES)
        const key = [partition, feedKey(feed)]
        const held: unknown = await request(objects.get(key))
        const heldIndex = typeof held === 'object' && held !== null ? (held as { index?: unknown }).index : undefined
        // The update kept is never replaced by an older one.
        if (typeof heldIndex === 'string' && INDEX.test(heldIndex) && BigInt(heldIndex) > index) { await done; return }
        objects.put({ index: index.toString(), bytes: new Uint8Array(chunk), at: ++clock }, key)
        await evict(transaction, UPDATES, maxUpdates)
        await done
      })
    },
    async getUpdate (partition, feed) {
      return await run<KeptUpdate | undefined>(undefined, async (database) => {
        const held: unknown = await request(database.transaction(UPDATES, 'readonly').objectStore(UPDATES).get([partition, feedKey(feed)]))
        const index = typeof held === 'object' && held !== null ? (held as { index?: unknown }).index : undefined
        const chunk = bytesOf(held, MAX_SOC_BYTES)
        return typeof index === 'string' && INDEX.test(index) && chunk !== undefined ? { index: BigInt(index), chunk } : undefined
      })
    },
    async dropUpdate (partition, feed, index) {
      await run<void>(undefined, async (database) => {
        const transaction = database.transaction(UPDATES, 'readwrite')
        const done = finished(transaction)
        const objects = transaction.objectStore(UPDATES)
        const key = [partition, feedKey(feed)]
        const held: unknown = await request(objects.get(key))
        if ((typeof held === 'object' && held !== null ? (held as { index?: unknown }).index : undefined) === index.toString()) objects.delete(key)
        await done
      })
    },
    async forget (partitions) {
      const gone = new Set(partitions.filter((partition) => partition !== ''))
      retire(gone)
      for (const [id, row] of queued) if (gone.has(row.partition)) queued.delete(id)
      // A database that did not open, or a delete that did not commit, is not a delete: it answers false and the browser keeps owing the stamps over rows an earlier run left.
      return await run<boolean>(false, async (database) => {
        const transaction = database.transaction([CHUNKS, UPDATES], 'readwrite')
        const done = finished(transaction)
        for (const partition of gone) {
          transaction.objectStore(CHUNKS).delete(spaceRange(partition))
          transaction.objectStore(UPDATES).delete(spaceRange(partition))
        }
        await done
        return true
      })
    },
    async forgetAll () {
      retire([...seen])
      queued.clear()
      if (timer !== undefined) { clearTimeout(timer); timer = undefined }
      return await run<boolean>(false, async (database) => {
        const transaction = database.transaction([CHUNKS, UPDATES], 'readwrite')
        const done = finished(transaction)
        transaction.objectStore(CHUNKS).clear()
        transaction.objectStore(UPDATES).clear()
        await done
        return true
      })
    },
    retired: (partition) => retired.has(partition),
    async settled () {
      await flush()
      await chain
    }
  }
}

/**
 * The memory a Swarm gatherer keeps chunks in when the reader page also keeps them: the usual cache in front, `store` behind it. What is shared between callers in flight stays in memory alone.
 * `remember` is told only chunks the gatherer checked against their address; `recallKept` checks what it reads from the store again with `checker` and deletes a row that fails.
 * A space the store has retired takes nothing here: `remember` and `recallKept` leave the memory as it is, and `share` starts no fetch, so work still running for a deleted site keeps nothing in memory
 * after the Delete either.
 */
export class KeptChunkMemory implements BlockMemory, KeptFeedUpdates {
  private readonly memory = new BlockCache()

  constructor (private readonly store: KeptStore, private readonly checker: ChunkChecker = CHECK_HERE) {}

  remember (partition: string, key: string, block: Uint8Array): void {
    if (this.store.retired(partition)) return
    this.memory.remember(partition, key, block)
    this.store.put(partition, key, block)
  }

  recall (partition: string, key: string): Uint8Array | undefined {
    return this.memory.recall(partition, key)
  }

  async recallKept (partition: string, key: string, ran?: (on: CheckedOn) => void): Promise<Uint8Array | undefined> {
    if (this.store.retired(partition)) return undefined
    const kept = await this.store.get(partition, key)
    if (kept === undefined) return undefined
    if (!(await this.checker.verify(key, kept, ran))) {
      await this.store.drop(partition, key)
      return undefined
    }
    // The space may have been retired while the row was read and checked: the row is gone, and what was read is not put back in memory.
    if (this.store.retired(partition)) return undefined
    this.memory.remember(partition, key, kept)
    return kept
  }

  /** The fetch in flight for `key`, or a new one; for a retired space, one that fails unavailable without asking anyone. */
  share (partition: string, key: string, start: StartFetch): SharedFetch {
    if (this.store.retired(partition)) return new SharedFetch(async () => { throw new ResolutionError('unavailable', 'the data of this site was deleted') }, () => {})
    return this.memory.share(partition, key, start)
  }

  async recallUpdate (partition: string, feed: FeedId): Promise<KeptUpdate | undefined> {
    return await this.store.getUpdate(partition, feed)
  }

  rememberUpdate (partition: string, feed: FeedId, index: bigint, chunk: Uint8Array): void {
    void this.store.putUpdate(partition, feed, index, chunk)
  }

  forgetUpdate (partition: string, feed: FeedId, index: bigint): void {
    void this.store.dropUpdate(partition, feed, index)
  }

  /** Drops everything kept for each of `partitions`, in memory and in the store; resolves whether the store's rows are gone. Never rejects. */
  forget (partitions: readonly string[]): Promise<boolean> {
    for (const partition of partitions) this.memory.forget(partition)
    return this.store.forget(partitions)
  }

  /** Drops everything kept for every space, in memory and in the store; resolves whether the store's rows are gone. Never rejects. */
  forgetAll (): Promise<boolean> {
    this.memory.forgetAll()
    return this.store.forgetAll()
  }
}
