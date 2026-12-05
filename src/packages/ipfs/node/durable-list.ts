// A list of strings the page keeps in its own IndexedDB, written with `durability: 'strict'`: a write resolves only once its transaction has committed to the disk. The page's `localStorage` commits
// some time after `setItem` returns, so a page that answered the browser or the node after it could lose what it had answered for in a crash; here what is answered for is what a restart finds.
// Used for the list of spaces the page keeps in (`kept-spaces.ts`) and the list of retired spaces still to be let go of (`forget.ts`).

const DATABASE = 'orivon-ipfs-node-lists'
const STORE = 'lists'

/** One named list: read when the page starts and written whole. */
export interface DurableList {
  /** The list as last committed: none when nothing was written. Rejects when the storage cannot be read, which is not the same as an empty list. */
  readonly read: () => Promise<readonly string[]>
  /** Replaces the list; resolves once it is committed, and rejects when the storage is full, gone or refused the write. */
  readonly write: (spaces: readonly string[]) => Promise<void>
}

const settled = (transaction: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  transaction.oncomplete = () => { resolve() }
  transaction.onerror = () => { reject(transaction.error ?? new Error('the list could not be written')) }
  transaction.onabort = () => { reject(transaction.error ?? new Error('the list could not be written')) }
})

const answered = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => { resolve(request.result) }
  request.onerror = () => { reject(request.error ?? new Error('the list could not be read')) }
})

/** The lists of one database of `factory`, opened at the first use and again after a failure to open it. */
export function durableLists (factory: IDBFactory = indexedDB): (name: string) => DurableList {
  let opened: Promise<IDBDatabase> | undefined
  const open = (): Promise<IDBDatabase> => {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const opening = factory.open(DATABASE, 1)
      opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE) }
      opening.onsuccess = () => { resolve(opening.result) }
      opening.onerror = () => { reject(opening.error ?? new Error('the lists could not be opened')) }
      opening.onblocked = () => { reject(new Error('the lists could not be opened')) }
    }).catch((error: unknown) => { opened = undefined; throw error })
    return opened
  }
  return (name) => ({
    read: async () => {
      const database = await open()
      const value = await answered(database.transaction(STORE, 'readonly').objectStore(STORE).get(name))
      return Array.isArray(value) ? (value as unknown[]).filter((space): space is string => typeof space === 'string' && space !== '') : []
    },
    write: async (spaces) => {
      const database = await open()
      const transaction = database.transaction(STORE, 'readwrite', { durability: 'strict' })
      const done = settled(transaction)
      transaction.objectStore(STORE).put([...spaces], name)
      await done
    }
  })
}
