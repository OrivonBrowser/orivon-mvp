// Where the node page keeps the files its node asks to keep: bytes by path, in the page's own storage. The page's files are small (the node runs with no chunk database), so
// a store is only asked for whole files; a test hands the page an in-memory one.

export interface PageStore {
  /** Every path held. */
  keys: () => Promise<readonly string[]>
  get: (path: string) => Promise<Uint8Array | undefined>
  put: (path: string, bytes: Uint8Array) => Promise<void>
  delete: (path: string) => Promise<void>
}

export function createMemoryStore (): PageStore {
  const held = new Map<string, Uint8Array>()
  return {
    keys: async () => [...held.keys()],
    get: async (path) => held.get(path)?.slice(),
    put: async (path, bytes) => { held.set(path, bytes.slice()) },
    delete: async (path) => { held.delete(path) }
  }
}

const STORE = 'files'

function request<T> (made: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    made.onsuccess = () => { resolve(made.result) }
    made.onerror = () => { reject(made.error ?? new Error('the page storage failed')) }
  })
}

/** The page's IndexedDB, as one object store of files by path. */
export function createIdbStore (name: string, factory: IDBFactory = indexedDB): PageStore {
  const opened = new Promise<IDBDatabase>((resolve, reject) => {
    const opening = factory.open(name, 1)
    opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE) }
    opening.onsuccess = () => { resolve(opening.result) }
    opening.onerror = () => { reject(opening.error ?? new Error('the page storage could not be opened')) }
  })
  const objects = async (mode: IDBTransactionMode): Promise<IDBObjectStore> => (await opened).transaction(STORE, mode).objectStore(STORE)
  return {
    keys: async () => (await request((await objects('readonly')).getAllKeys())).map(String),
    get: async (path) => {
      const found = await request((await objects('readonly')).get(path)) as Uint8Array | undefined
      return found === undefined ? undefined : new Uint8Array(found)
    },
    put: async (path, bytes) => { await request((await objects('readwrite')).put(bytes, path)) },
    delete: async (path) => { await request((await objects('readwrite')).delete(path)) }
  }
}
