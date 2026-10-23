// Test builds only: reads and writes the browser storage of a site's origin through the hidden storage document, so
// an end-to-end run can prove that document reaches what the site's own tab wrote. Gated on the compiled-in flag of
// the developer grant, so an ordinary build carries none of it: scripts/check-dev-grant-absent.mjs looks for the
// global below in the output.
import { openStorageDocument } from './storage-document.js'
import { storageSessionFor } from './storage-session.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** One IndexedDB record to read back. */
export interface RecordProbe {
  readonly db: string
  readonly store: string
  readonly key: string
}

export interface StoragePeek {
  readonly selfOrigin: string
  readonly localStorage: Record<string, string>
  readonly databases: ReadonlyArray<{ readonly name: string, readonly version: number }>
  /** The probed record as JSON (a Date is written as `{"$date": "<ISO time>"}`), or null. */
  readonly record: string | null
  readonly cookieNames: readonly string[]
}

export interface StoragePoke {
  readonly key: string
  readonly value: string
  /** Also puts a record into this store: under `key`, as `{ value }`. */
  readonly record?: { readonly db: string, readonly store: string }
}

export interface SiteStorageSeam {
  peek: (origin: string, probe?: RecordProbe) => Promise<StoragePeek>
  poke: (origin: string, write: StoragePoke) => Promise<void>
}

declare global {
  // `var`: TypeScript requires it for a `declare global` augmentation.
  var __orivonDevSiteStorage: SiteStorageSeam | undefined
}

const PEEK = (probe: RecordProbe | undefined): string => `(async () => {
  const probe = ${JSON.stringify(probe ?? null)}
  const open = (name) => new Promise((resolve, reject) => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
  const databases = (await indexedDB.databases()).map((d) => ({ name: d.name, version: d.version }))
  let record = null
  // Opening a database that is not there would create it, so a probe of an absent one reads null and writes nothing.
  if (probe !== null && databases.some((d) => d.name === probe.db)) {
    const db = await open(probe.db)
    try {
      const found = await new Promise((resolve, reject) => { const r = db.transaction(probe.store, 'readonly').objectStore(probe.store).get(probe.key); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
      record = found === undefined ? null : JSON.stringify(found, function (k, v) { return this[k] instanceof Date ? { $date: this[k].toISOString() } : v })
    } finally { db.close() }
  }
  return {
    selfOrigin: self.origin,
    localStorage: Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])),
    databases,
    record,
    cookieNames: document.cookie === '' ? [] : document.cookie.split('; ').map((c) => c.split('=')[0])
  }
})()`

const POKE = (write: StoragePoke): string => `(async () => {
  const write = ${JSON.stringify(write)}
  localStorage.setItem(write.key, write.value)
  if (write.record === undefined) return
  // Opening a database that is not there would create an empty one the site never upgrades.
  if (!(await indexedDB.databases()).some((d) => d.name === write.record.db)) throw new Error('no such database: ' + write.record.db)
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open(write.record.db); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
  try {
    const store = db.transaction(write.record.store, 'readwrite')
    const target = store.objectStore(write.record.store)
    const value = target.keyPath === null ? { value: write.value } : { [target.keyPath]: write.key, value: write.value }
    if (target.keyPath === null) target.put(value, write.key); else target.put(value)
    await new Promise((resolve, reject) => { store.oncomplete = resolve; store.onerror = () => reject(store.error) })
  } finally { db.close() }
})()`

async function inDocument<T> (origin: string, code: string): Promise<T> {
  const document = await openStorageDocument(await storageSessionFor(origin), origin)
  try {
    return await document.run(code) as T
  } finally {
    document.close()
  }
}

/** Installs the seam when this is a test build. */
export function installSiteStorageSeamGlobal (): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevSiteStorage = {
    peek: async (origin, probe) => await inDocument<StoragePeek>(origin, PEEK(probe)),
    poke: async (origin, write) => { await inDocument<void>(origin, POKE(write)) }
  }
}
