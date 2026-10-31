// The code that runs inside the hidden storage document: it reads and writes the origin's IndexedDB and local storage.
// SERIALISED (Function.prototype.toString) like the codec it is given, so `installStorageAgent` declares everything it
// needs inside its own body. See README.md's Design notes.
import { structuredCodec } from './structured-codec.js'
import type { Encoded, StructuredCodec } from './structured-codec.js'

export interface IndexSchema {
  readonly name: string
  readonly keyPath: string | readonly string[]
  readonly unique: boolean
  readonly multiEntry: boolean
}

export interface StoreSchema {
  readonly name: string
  readonly keyPath: string | readonly string[] | null
  readonly autoIncrement: boolean
  readonly indexes: readonly IndexSchema[]
}

export interface DatabaseSchema {
  readonly name: string
  readonly version: number
  readonly stores: readonly StoreSchema[]
}

export interface Inventory {
  readonly databases: ReadonlyArray<Omit<DatabaseSchema, 'stores'> & { readonly stores: ReadonlyArray<StoreSchema & { readonly count: number }> }>
  readonly localStorageCount: number
}

/** One page of a store: pairs of an encoded key and an encoded value. */
export interface StorePage {
  readonly pairs: ReadonlyArray<readonly [Encoded, Encoded]>
  /** The key to pass as `afterKey` for the next page, or null when this page reached the end. */
  readonly next: Encoded | null
  /** How many records in this page held something that cannot be carried (`skippedPaths` names the places). */
  readonly skipped: number
  /** Where, for the first few of them. */
  readonly skippedPaths: readonly string[]
}

export interface StorageAgent {
  inventory: () => Promise<Inventory>
  readLocalStorage: () => Promise<{ readonly entries: ReadonlyArray<readonly [string, string]> }>
  /** A page ends once its encoded records reach `maxBytes`, counted as the length of their JSON in characters. */
  readStore: (db: string, store: string, afterKey: Encoded | null, maxBytes: number) => Promise<StorePage>
  /** Deletes every database and every local storage item of the origin. A database another tab keeps open is reported in `blocked`. */
  clear: () => Promise<{ readonly deleted: number, readonly blocked: readonly string[] }>
  /** Creates the databases, with their stores and indexes, at their versions. The origin is expected to hold none of them. */
  createDatabases: (schema: readonly DatabaseSchema[]) => Promise<void>
  writeStore: (db: string, store: string, pairs: ReadonlyArray<readonly [Encoded, Encoded]>) => Promise<number>
  writeLocalStorage: (entries: ReadonlyArray<readonly [string, string]>) => Promise<number>
}

/** The name the agent is defined under in the document: `globalThis[Symbol.for(STORAGE_AGENT_NAME)]`. */
export const STORAGE_AGENT_NAME = 'orivon.storage-agent'

/** A script that defines the agent in a document: the installer called with the codec, both as their own source. */
export function storageAgentSource (): string {
  return `(${installStorageAgent.toString()})(${structuredCodec.toString()})`
}

export function installStorageAgent (makeCodec: () => StructuredCodec, target: object = globalThis): void {
  const codec = makeCodec()
  const PAGE_BATCH = 32
  const SKIPPED_PATHS_KEPT = 20
  /** How long a deletion that another tab holds up is waited for before it is reported as blocked. */
  const BLOCKED_GRACE_MS = 2000

  function answer<T> (request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => { resolve(request.result) }
      request.onerror = () => { reject(request.error ?? new Error('an IndexedDB request failed')) }
    })
  }
  function finished (transaction: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => { resolve() }
      transaction.onerror = () => { reject(transaction.error ?? new Error('an IndexedDB transaction failed')) }
      transaction.onabort = () => { reject(transaction.error ?? new Error('an IndexedDB transaction was aborted')) }
    })
  }
  /** Opens a database that exists: opening an absent one would create it. A connection closes when another tab asks to change the database. */
  async function openExisting (name: string): Promise<IDBDatabase> {
    if (!(await indexedDB.databases()).some((known) => known.name === name)) throw new Error(`the origin has no database named ${name}`)
    return await new Promise((resolve, reject) => {
      const request = indexedDB.open(name)
      request.onsuccess = () => {
        request.result.onversionchange = () => { request.result.close() }
        resolve(request.result)
      }
      request.onerror = () => { reject(request.error ?? new Error('a database did not open')) }
    })
  }
  async function withDatabase<T> (name: string, use: (db: IDBDatabase) => Promise<T>): Promise<T> {
    const db = await openExisting(name)
    try {
      return await use(db)
    } finally {
      db.close()
    }
  }
  function keyPathOf (store: IDBObjectStore | IDBIndex): string | string[] | null {
    return typeof store.keyPath === 'string' || store.keyPath === null ? store.keyPath : Array.from(store.keyPath)
  }
  function rangeAfter (key: unknown): IDBKeyRange | undefined {
    return key === null ? undefined : IDBKeyRange.lowerBound(key, true)
  }
  /** Up to PAGE_BATCH records after `key`, read in one transaction that no other work is awaited inside. */
  async function recordsAfter (db: IDBDatabase, name: string, key: unknown): Promise<Array<{ key: IDBValidKey, value: unknown }>> {
    const transaction = db.transaction(name, 'readonly')
    return await new Promise((resolve, reject) => {
      const found: Array<{ key: IDBValidKey, value: unknown }> = []
      const request = transaction.objectStore(name).openCursor(rangeAfter(key))
      request.onsuccess = () => {
        const cursor = request.result
        if (cursor === null || found.length >= PAGE_BATCH) { resolve(found); return }
        found.push({ key: cursor.primaryKey, value: cursor.value })
        cursor.continue()
      }
      request.onerror = () => { reject(request.error ?? new Error('a cursor failed')) }
    })
  }
  async function anyAfter (db: IDBDatabase, name: string, key: unknown): Promise<boolean> {
    const request = db.transaction(name, 'readonly').objectStore(name).openKeyCursor(rangeAfter(key))
    return (await answer(request)) !== null
  }
  function deleteDatabase (name: string): Promise<'deleted' | 'blocked'> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name)
      request.onsuccess = () => { resolve('deleted') }
      request.onerror = () => { reject(request.error ?? new Error('a database was not deleted')) }
      request.onblocked = () => { setTimeout(() => { resolve('blocked') }, BLOCKED_GRACE_MS) }
    })
  }

  const agent: StorageAgent = {
    async inventory () {
      const databases: Array<Inventory['databases'][number]> = []
      for (const known of await indexedDB.databases()) {
        if (known.name === undefined) continue
        databases.push(await withDatabase(known.name, async (db) => {
          const names = Array.from(db.objectStoreNames)
          const transaction = names.length === 0 ? undefined : db.transaction(names, 'readonly')
          const stores = []
          for (const name of names) {
            const store = (transaction as IDBTransaction).objectStore(name)
            const indexes = Array.from(store.indexNames, (indexName) => {
              const index = store.index(indexName)
              return { name: indexName, keyPath: keyPathOf(index) as string | string[], unique: index.unique, multiEntry: index.multiEntry }
            })
            stores.push({ name, keyPath: keyPathOf(store), autoIncrement: store.autoIncrement, indexes, count: await answer(store.count()) })
          }
          return { name: known.name as string, version: db.version, stores }
        }))
      }
      return { databases, localStorageCount: localStorage.length }
    },

    async readLocalStorage () {
      const entries: Array<readonly [string, string]> = []
      for (let at = 0; at < localStorage.length; at++) {
        const key = localStorage.key(at)
        if (key !== null) entries.push([key, localStorage.getItem(key) ?? ''])
      }
      return { entries }
    },

    async readStore (dbName, storeName, afterKey, maxBytes) {
      if (!(maxBytes > 0)) throw new Error('a page needs a size limit above zero')
      return await withDatabase(dbName, async (db) => {
        const pairs: Array<readonly [Encoded, Encoded]> = []
        const skippedPaths: string[] = []
        let skipped = 0
        let bytes = 0
        let after: unknown = afterKey === null ? null : codec.decode(afterKey)
        let last: Encoded | null = null
        let full = false
        let exhausted = false
        while (!full && !exhausted) {
          const batch = await recordsAfter(db, storeName, after)
          for (const record of batch) {
            const key = await codec.encode(record.key)
            const value = await codec.encode(record.value)
            const lost = [...key.skipped, ...value.skipped]
            if (lost.length > 0) skipped++
            for (const where of lost) if (skippedPaths.length < SKIPPED_PATHS_KEPT) skippedPaths.push(where)
            pairs.push([key.root, value.root])
            bytes += JSON.stringify([key.root, value.root]).length
            after = record.key
            last = key.root
            // At least one record goes in, so a record larger than the limit still moves the page on.
            if (bytes >= maxBytes) { full = true; break }
          }
          if (batch.length < PAGE_BATCH) exhausted = true
        }
        const more = full && await anyAfter(db, storeName, after)
        return { pairs, next: more ? last : null, skipped, skippedPaths }
      })
    },

    async clear () {
      const blocked: string[] = []
      let deleted = 0
      for (const known of await indexedDB.databases()) {
        if (known.name === undefined) continue
        if (await deleteDatabase(known.name) === 'blocked') blocked.push(known.name)
        else deleted++
      }
      localStorage.clear()
      return { deleted, blocked }
    },

    async createDatabases (schema) {
      for (const database of schema) {
        await new Promise<void>((resolve, reject) => {
          const request = indexedDB.open(database.name, database.version)
          request.onupgradeneeded = () => {
            for (const store of database.stores) {
              const options: IDBObjectStoreParameters = store.keyPath === null ? { autoIncrement: store.autoIncrement } : { keyPath: store.keyPath as string | string[], autoIncrement: store.autoIncrement }
              const made = request.result.createObjectStore(store.name, options)
              for (const index of store.indexes) made.createIndex(index.name, index.keyPath as string | string[], { unique: index.unique, multiEntry: index.multiEntry })
            }
          }
          request.onsuccess = () => { request.result.close(); resolve() }
          request.onerror = () => { reject(request.error ?? new Error('a database was not created')) }
        })
      }
    },

    async writeStore (dbName, storeName, pairs) {
      const decoded = pairs.map(([key, value]) => [codec.decode(key), codec.decode(value)] as const)
      return await withDatabase(dbName, async (db) => {
        const transaction = db.transaction(storeName, 'readwrite')
        const store = transaction.objectStore(storeName)
        const done = finished(transaction)
        // A store with a key path holds its key inside the value; the key of the pair is only there for the others.
        for (const [key, value] of decoded) {
          if (store.keyPath === null) store.put(value, key as IDBValidKey)
          else store.put(value)
        }
        await done
        return decoded.length
      })
    },

    async writeLocalStorage (entries) {
      for (const [key, value] of entries) localStorage.setItem(key, value)
      return entries.length
    }
  }
  Object.defineProperty(target, Symbol.for('orivon.storage-agent'), { value: agent, configurable: true, enumerable: false, writable: false })
}
