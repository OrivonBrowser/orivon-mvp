// The Account's accounts, as its own storage keeps them: one record for each, holding the sealed phrase and what the person reads about it, in the IndexedDB of the host's session. The host
// and the panel share that session, so each reads what the other wrote. A record holds no phrase and no key in the clear (`envelope.ts`).
import type { SealedPhrase } from './envelope.js'

export interface StoredAccount extends SealedPhrase {
  /** Unique within the Account; at most 64 characters. */
  readonly id: string
  readonly label: string
  /** Milliseconds since the epoch. */
  readonly createdAt: number
  /** Whether the person said they wrote the phrase down. */
  readonly backedUp: boolean
}

export interface AccountStore {
  list: () => Promise<readonly StoredAccount[]>
  get: (id: string) => Promise<StoredAccount | undefined>
  put: (account: StoredAccount) => Promise<void>
}

const DATABASE = 'wallet-account'
const STORE = 'accounts'

const settled = async <T>(request: IDBRequest<T>): Promise<T> => await new Promise((resolve, reject) => {
  request.onsuccess = () => { resolve(request.result) }
  request.onerror = () => { reject(request.error ?? new Error('storage failed')) }
})

/** The store in `factory`'s database `wallet-account`, made on first use. */
export function indexedDbStore (factory: IDBFactory = globalThis.indexedDB): AccountStore {
  let opened: Promise<IDBDatabase> | undefined
  const database = async (): Promise<IDBDatabase> => {
    opened ??= new Promise((resolve, reject) => {
      const request = factory.open(DATABASE, 1)
      request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'id' }) }
      request.onsuccess = () => { resolve(request.result) }
      request.onerror = () => { reject(request.error ?? new Error('storage failed')) }
    })
    return await opened
  }
  const objects = async (mode: IDBTransactionMode): Promise<IDBObjectStore> => (await database()).transaction(STORE, mode).objectStore(STORE)
  return {
    list: async () => ((await settled((await objects('readonly')).getAll())) as StoredAccount[]).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
    get: async (id) => (await settled((await objects('readonly')).get(id))) as StoredAccount | undefined,
    // A write is kept only once its transaction completes: a full disk aborts it after the request has succeeded. These records hold the only copy of a phrase, so the commit is durable.
    put: async (account) => {
      const transaction = (await database()).transaction(STORE, 'readwrite', { durability: 'strict' })
      const committed = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => { resolve() }
        transaction.onabort = () => { reject(transaction.error ?? new Error('storage failed')) }
      })
      transaction.objectStore(STORE).put(account)
      await committed
    }
  }
}

/** A store that keeps its records in memory, for a run with no storage worth trusting and for tests. */
export function memoryStore (): AccountStore {
  const kept = new Map<string, StoredAccount>()
  return {
    list: async () => await Promise.resolve([...kept.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))),
    get: async (id) => await Promise.resolve(kept.get(id)),
    put: async (account) => { kept.set(account.id, account); await Promise.resolve() }
  }
}
