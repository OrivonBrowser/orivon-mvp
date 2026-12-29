// What runs in the two hidden pages of the move of the agent's kept data (`carry.ts`): one at the old address reads every database of its
// origin, one at the new address writes them. Each function is sent to a page as its own source text, so it uses nothing outside its body.
// A failure is answered as a word, never as the engine's message, which may hold what was stored. Plain browser code.

/** One object store as it is read and written: its records in key order, each with its key. */
export interface StoreDump {
  readonly name: string
  readonly keyPath: string | string[] | null
  readonly autoIncrement: boolean
  readonly records: ReadonlyArray<{ readonly key: unknown, readonly value: unknown }>
}

export interface DatabaseDump {
  readonly name: string
  readonly version: number
  readonly stores: readonly StoreDump[]
}

/** The answer of a read: the databases as JSON, or nothing when something there cannot be read or carried as JSON. */
export type ReadAnswer = { readonly ok: true, readonly text: string } | { readonly ok: false }

/** How a write ended: `conflict` when the new storage already holds something else, and nothing was written over it. */
export type WriteAnswer = 'written' | 'conflict' | 'failed'

export async function readDatabases (factory?: IDBFactory): Promise<ReadAnswer> {
  const idb = factory ?? indexedDB
  const settled = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(request.error) }
  })
  // What JSON gives back unchanged: a date, a blob or bytes would come back as something else.
  const plain = (value: unknown): boolean => {
    if (value === null || value === undefined || typeof value === 'string' || typeof value === 'boolean') return true
    if (typeof value === 'number') return Number.isFinite(value)
    if (Array.isArray(value)) return value.every(plain)
    return typeof value === 'object' && Object.prototype.toString.call(value) === '[object Object]' && Object.values(value as object).every(plain)
  }
  try {
    const dumps: DatabaseDump[] = []
    for (const { name, version } of await idb.databases()) {
      if (name === undefined || version === undefined) return { ok: false }
      const database = await settled(idb.open(name))
      try {
        const stores: StoreDump[] = []
        for (const storeName of Array.from(database.objectStoreNames)) {
          const store = database.transaction(storeName).objectStore(storeName)
          const keys = settled(store.getAllKeys())
          const values = settled(store.getAll())
          const [heldKeys, heldValues] = await Promise.all([keys, values])
          if (store.indexNames.length > 0 || !heldValues.every(plain) || !heldKeys.every(plain)) return { ok: false }
          stores.push({ name: storeName, keyPath: store.keyPath, autoIncrement: store.autoIncrement, records: heldKeys.map((key, at) => ({ key, value: heldValues[at] })) })
        }
        dumps.push({ name, version, stores })
      } finally {
        database.close()
      }
    }
    return { ok: true, text: JSON.stringify(dumps) }
  } catch {
    return { ok: false }
  }
}

/**
 * Writes the databases of `text`. A store named in `merged` (as `database/store`) may already hold other records, and keeps them; any other
 * must be empty or hold exactly these. Nothing is written over a record that differs, and nothing at all when one store refuses.
 */
export async function writeDatabases (text: string, merged: readonly string[], factory?: IDBFactory): Promise<WriteAnswer> {
  const idb = factory ?? indexedDB
  const settled = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(request.error) }
  })
  const finished = (transaction: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
    transaction.oncomplete = () => { resolve() }
    transaction.onerror = () => { reject(transaction.error) }
    transaction.onabort = () => { reject(transaction.error) }
  })
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
  const opened: Array<{ readonly database: IDBDatabase, readonly dump: DatabaseDump }> = []
  try {
    const held = await idb.databases()
    for (const dump of JSON.parse(text) as DatabaseDump[]) {
      const existing = held.find((each) => each.name === dump.name)
      if (existing !== undefined && existing.version !== dump.version) return 'conflict'
      const request = idb.open(dump.name, dump.version)
      request.onupgradeneeded = () => {
        for (const store of dump.stores) request.result.createObjectStore(store.name, { keyPath: store.keyPath, autoIncrement: store.autoIncrement })
      }
      opened.push({ database: await settled(request), dump })
    }
    for (const { database, dump } of opened) {
      for (const store of dump.stores) {
        if (!database.objectStoreNames.contains(store.name)) return 'conflict'
        const target = database.transaction(store.name).objectStore(store.name)
        if (!same(target.keyPath, store.keyPath)) return 'conflict'
        const keys = settled(target.getAllKeys())
        const values = settled(target.getAll())
        const [heldKeys, heldValues] = await Promise.all([keys, values])
        const source = new Map(store.records.map((record) => [JSON.stringify(record.key), record.value]))
        const keeps = merged.includes(`${dump.name}/${store.name}`)
        const differs = heldKeys.some((key, at) => {
          const id = JSON.stringify(key)
          return source.has(id) ? !same(source.get(id), heldValues[at]) : !keeps && store.records.length > 0
        })
        if (differs) return 'conflict'
      }
    }
    for (const { database, dump } of opened) {
      const names = dump.stores.filter((store) => store.records.length > 0).map((store) => store.name)
      if (names.length === 0) continue
      const transaction = database.transaction(names, 'readwrite')
      for (const store of dump.stores) {
        for (const { key, value } of store.records) {
          if (store.keyPath === null) transaction.objectStore(store.name).put(value, key as IDBValidKey)
          else transaction.objectStore(store.name).put(value)
        }
      }
      await finished(transaction)
    }
    return 'written'
  } catch {
    return 'failed'
  } finally {
    for (const { database } of opened) database.close()
  }
}
