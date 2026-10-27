// Copies a site's browser storage out to files and back: cookies through its session, local storage and IndexedDB
// through the hidden document of its origin. See README.md's Design notes and docs/architecture/site-export-format.md.
import type { Cookie, CookiesGetFilter, CookiesSetDetails, ClearDataOptions } from 'electron'
import { createHash } from 'node:crypto'
import { openStorageDocument } from './storage-document.js'
import type { StorageDocument } from './storage-document.js'
import { STORAGE_AGENT_NAME, storageAgentSource } from './storage-agent.js'
import type { DatabaseSchema, Inventory, StorageAgent } from './storage-agent.js'
import { storageSessionFor } from './storage-session.js'
import { structuredCodec } from './structured-codec.js'
import {
  CODEC_FORMAT, COOKIES_PATH, INDEX_PATH, LOCAL_STORAGE_PATH, MAX_COOKIES, MAX_DATABASES, MAX_PAGES_PER_STORE, MAX_PAGE_BYTES,
  MAX_PAGE_FILE_BYTES, MAX_SMALL_FILE_BYTES, MAX_STORAGE_BYTES, MAX_STORES, STORAGE_FORMAT, hasKeyAtPath, isIndexedDbKey, isStorageOrigin, pagePath, parseCookies,
  parseLocalStorage, parsePage, parseStorageIndex, storedCookieFor
} from './site-storage-format.js'
import type { IndexedDatabase, StorageIndex, StorageInventory, StoredCookie } from './site-storage-format.js'

/** Where a copy goes. `path` is always one `isStoragePath` accepts. */
export interface StorageSink {
  write: (path: string, data: string) => Promise<void>
}

/** Where a copy comes from. Resolves undefined when `path` is not there; may refuse a file longer than `maxBytes`. */
export interface StorageSource {
  read: (path: string, maxBytes: number) => Promise<string | undefined>
}

export type StorageFailure = 'not-origin' | 'other-origin' | 'invalid' | 'too-large' | 'busy' | 'blocked' | 'aborted' | 'failed'

export interface StorageFailed {
  readonly ok: false
  readonly reason: StorageFailure
  /** Words for a log, never for the person. */
  readonly detail?: string
  /** An import that failed after the site's old storage was emptied. */
  readonly cleared?: boolean
}

export type ExportResult = { readonly ok: true, readonly inventory: StorageInventory, readonly skippedValues: number } | StorageFailed
export type ImportResult = { readonly ok: true, readonly inventory: StorageInventory, readonly skippedCookies: number } | StorageFailed

export interface StorageCopyOptions {
  /** The most the copy may hold, over all its files. At most MAX_STORAGE_BYTES. */
  readonly maxBytes?: number
  readonly signal?: AbortSignal
}

export interface StorageImportOptions extends StorageCopyOptions {
  /** Asked right before the old storage is emptied: false when a tab of the site has opened since the caller looked. */
  readonly mayWrite?: () => Promise<boolean>
}

export interface CookieJar {
  get: (filter: CookiesGetFilter) => Promise<Cookie[]>
  set: (details: CookiesSetDetails) => Promise<void>
}

/** The part of a session the copy uses. */
export interface CopySession {
  readonly cookies: CookieJar
  clearData: (options: ClearDataOptions) => Promise<void>
}

export interface StorageCopyDeps {
  sessionFor: (origin: string) => Promise<CopySession>
  openDocument: (session: CopySession, origin: string) => Promise<StorageDocument>
}

const realDeps = (): StorageCopyDeps => ({
  sessionFor: async (origin) => await storageSessionFor(origin),
  openDocument: async (session, origin) => await openStorageDocument(session as Parameters<typeof openStorageDocument>[0], origin)
})

/** Ends a copy early; carries what the result says. */
class Stop extends Error {
  constructor (readonly reason: StorageFailure, readonly detail?: string) {
    super(detail ?? reason)
  }
}

const stopWhen = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted === true) throw new Stop('aborted')
}

function failed (error: unknown, cleared: boolean): StorageFailed {
  if (error instanceof Stop) return { ok: false, reason: error.reason, ...(error.detail === undefined ? {} : { detail: error.detail }), ...(cleared ? { cleared } : {}) }
  return { ok: false, reason: 'failed', detail: error instanceof Error ? error.message : String(error), ...(cleared ? { cleared } : {}) }
}

/** Counts the bytes of a copy against its limit. */
function budgetOf (options: StorageCopyOptions): { spend: (text: string) => void, spent: () => number } {
  const limit = Math.min(options.maxBytes ?? MAX_STORAGE_BYTES, MAX_STORAGE_BYTES)
  let spent = 0
  return {
    spend: (text) => {
      spent += Buffer.byteLength(text)
      if (spent > limit) throw new Stop('too-large', `more than ${String(limit)} bytes`)
    },
    spent: () => spent
  }
}

/** Calls a method of the agent in the document and returns its answer, carried as a JSON string. */
async function callAgent<T> (document: StorageDocument, method: keyof StorageAgent, ...args: unknown[]): Promise<T> {
  const argsLiteral = JSON.stringify(JSON.stringify(args))
  const agent = `globalThis[Symbol.for(${JSON.stringify(STORAGE_AGENT_NAME)})]`
  const answer = await document.run(`(async () => JSON.stringify((await ${agent}[${JSON.stringify(method)}](...JSON.parse(${argsLiteral}))) ?? null))()`)
  return JSON.parse(answer as string) as T
}

async function withDocument<T> (deps: StorageCopyDeps, session: CopySession, origin: string, use: (document: StorageDocument) => Promise<T>): Promise<T> {
  const document = await deps.openDocument(session, origin)
  try {
    await document.run(storageAgentSource())
    return await use(document)
  } finally {
    document.close()
  }
}

const hostOf = (origin: string): string => new URL(origin).hostname

function checkOrigin (origin: string): void {
  if (!isStorageOrigin(origin)) throw new Stop('not-origin', origin)
}

/**
 * Writes a copy of `origin`'s cookies, local storage and IndexedDB to `sink`: the files of `site-storage-format.ts`,
 * `index.json` last. It reads only, and changes nothing of the site. The caller has proved no tab of the site is open.
 * Session cookies are left out; a value structured clone cannot carry is counted in `skippedValues`.
 */
export async function exportSiteStorage (origin: string, sink: StorageSink, options: StorageCopyOptions = {}, deps: StorageCopyDeps = realDeps()): Promise<ExportResult> {
  const budget = budgetOf(options)
  const put = async (path: string, text: string): Promise<void> => {
    stopWhen(options.signal)
    budget.spend(text)
    await sink.write(path, text)
  }
  try {
    checkOrigin(origin)
    const host = hostOf(origin)
    const session = await deps.sessionFor(origin)
    const cookies = (await session.cookies.get({ domain: host })).flatMap((cookie) => storedCookieFor(cookie, host) ?? [])
    if (cookies.length > MAX_COOKIES) throw new Stop('too-large', 'too many cookies')
    stopWhen(options.signal)
    return await withDocument(deps, session, origin, async (document) => {
      const inventory = await callAgent<Inventory>(document, 'inventory')
      if (inventory.databases.length > MAX_DATABASES) throw new Stop('too-large', 'too many databases')
      if (inventory.databases.reduce((sum, database) => sum + database.stores.length, 0) > MAX_STORES) throw new Stop('too-large', 'too many stores')
      let records = 0
      let skippedValues = 0
      const databases: IndexedDatabase[] = []
      for (const [d, database] of inventory.databases.entries()) {
        const stores = []
        for (const [s, store] of database.stores.entries()) {
          let pages = 0
          let storeRecords = 0
          let after: unknown = null
          do {
            stopWhen(options.signal)
            const page = await callAgent<{ pairs: unknown[], next: unknown, skipped: number }>(document, 'readStore', database.name, store.name, after, MAX_PAGE_BYTES)
            skippedValues += page.skipped
            if (page.pairs.length === 0) {
              if (page.next !== null) throw new Stop('failed', `a page of ${store.name} held nothing and did not end`)
              break
            }
            const text = JSON.stringify({ pairs: page.pairs })
            if (text.length > MAX_PAGE_FILE_BYTES || pages >= MAX_PAGES_PER_STORE) throw new Stop('too-large', `${store.name} holds a record or a run of pages too large to copy`)
            await put(pagePath(d, s, pages++), text)
            storeRecords += page.pairs.length
            after = page.next
          } while (after !== null)
          records += storeRecords
          stores.push({ name: store.name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes: store.indexes, records: storeRecords, pages })
        }
        databases.push({ name: database.name, version: database.version, stores })
      }
      const local = (await callAgent<{ entries: unknown[] }>(document, 'readLocalStorage')).entries
      await put(LOCAL_STORAGE_PATH, JSON.stringify(local))
      await put(COOKIES_PATH, JSON.stringify(cookies))
      const index: StorageIndex = { format: STORAGE_FORMAT, codec: CODEC_FORMAT, origin, cookies: cookies.length, localStorageItems: local.length, databases }
      // The copy is answered ok only if its own reader would accept it, so a name or a list the reader caps stops it here.
      const indexText = JSON.stringify(index)
      const checked = parseStorageIndex(indexText)
      if (!checked.ok) throw new Stop('too-large', checked.error)
      await put(INDEX_PATH, indexText)
      return { ok: true as const, skippedValues, inventory: { cookies: cookies.length, localStorageItems: local.length, databases: databases.length, records, bytes: budget.spent() } }
    })
  } catch (error) {
    return failed(error, false)
  }
}

/** Splits a page's pairs into batches of about `limit` characters, so no single call into the document grows without bound. */
function * batchesOf (pairs: ReadonlyArray<readonly [unknown, unknown]>, limit: number): Generator<ReadonlyArray<readonly [unknown, unknown]>> {
  let batch: Array<readonly [unknown, unknown]> = []
  let size = 0
  for (const pair of pairs) {
    const length = JSON.stringify(pair).length
    if (batch.length > 0 && size + length > limit) {
      yield batch
      batch = []
      size = 0
    }
    batch.push(pair)
    size += length
  }
  if (batch.length > 0) yield batch
}

const schemaOf = (databases: readonly IndexedDatabase[]): DatabaseSchema[] =>
  databases.map((database) => ({
    name: database.name,
    version: database.version,
    stores: database.stores.map((store) => ({ name: store.name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes: store.indexes }))
  }))

/** Cookie details for the session: a host-only cookie carries no domain. */
const cookieDetails = (origin: string, cookie: StoredCookie): CookiesSetDetails => ({
  url: origin,
  name: cookie.name,
  value: cookie.value,
  ...(cookie.domain === undefined ? {} : { domain: cookie.domain }),
  path: cookie.path,
  secure: cookie.secure,
  httpOnly: cookie.httpOnly,
  sameSite: cookie.sameSite,
  expirationDate: cookie.expirationDate
})

const hostOfCookie = (cookie: Cookie): string => (cookie.domain ?? '').replace(/^\./, '').toLowerCase()

/** The cookie as an expired one of the same name, domain and path: the session takes that for the removal of exactly that cookie. */
const expiredCookie = (cookie: Cookie, protocol: string, host: string): CookiesSetDetails => ({
  url: `${cookie.secure === true ? 'https:' : protocol}//${host}${cookie.path ?? '/'}`,
  name: cookie.name,
  value: '',
  ...(cookie.hostOnly === true || cookie.domain === undefined ? {} : { domain: cookie.domain }),
  path: cookie.path ?? '/',
  secure: cookie.secure === true,
  httpOnly: cookie.httpOnly === true,
  sameSite: cookie.sameSite,
  expirationDate: 1
})

/**
 * Removes the cookies of exactly the origin's host, session cookies included, and none of its parent domains or subdomains. Sites on other ports of the host share them.
 * Used wherever a site's cookies go (an import, a Delete), because clearing them by origin removes those of the whole registrable domain.
 * `cookies.remove` is not used: it removes by the address a cookie would be sent to, so it also takes a cookie of the same name that a parent domain set for that address.
 */
export async function removeHostCookies (session: CopySession, origin: string): Promise<void> {
  const { hostname: host, protocol } = new URL(origin)
  for (const cookie of await session.cookies.get({ domain: host })) {
    if (hostOfCookie(cookie) !== host) continue
    await session.cookies.set(expiredCookie(cookie, protocol, host))
  }
}

/** Reads every file of a copy and checks it, so a copy that cannot be read whole is found before anything of the site is emptied. */
async function readWhole (origin: string, source: StorageSource, budget: ReturnType<typeof budgetOf>, signal: AbortSignal | undefined): Promise<{
  index: StorageIndex
  cookies: readonly StoredCookie[]
  localStorage: ReadonlyArray<readonly [string, string]>
  readPages: (visit: (pairs: ReadonlyArray<readonly [unknown, unknown]>, store: IndexedDatabase['stores'][number]) => Promise<void>) => Promise<void>
}> {
  const read = async (path: string, limit: number, counted: boolean): Promise<string> => {
    stopWhen(signal)
    const text = await source.read(path, limit)
    if (text === undefined) throw new Stop('invalid', `${path} is missing`)
    if (counted) budget.spend(text)
    return text
  }
  const must = <T>(parsed: { ok: true, value: T } | { ok: false, error: string }): T => {
    if (!parsed.ok) throw new Stop('invalid', parsed.error)
    return parsed.value
  }
  const index = must(parseStorageIndex(await read(INDEX_PATH, MAX_SMALL_FILE_BYTES, true)))
  if (index.origin !== origin) throw new Stop('other-origin', index.origin)
  const cookies = must(parseCookies(await read(COOKIES_PATH, MAX_SMALL_FILE_BYTES, true), hostOf(origin)))
  const localStorage = must(parseLocalStorage(await read(LOCAL_STORAGE_PATH, MAX_SMALL_FILE_BYTES, true)))
  if (cookies.length !== index.cookies || localStorage.length !== index.localStorageItems) throw new Stop('invalid', 'the counts of the index are not those of the files')
  const hashes = new Map<string, string>()
  const readPages = async (visit: (pairs: ReadonlyArray<readonly [unknown, unknown]>, store: IndexedDatabase['stores'][number]) => Promise<void>, counted = false): Promise<void> => {
    for (const [d, database] of index.databases.entries()) {
      for (const [s, store] of database.stores.entries()) {
        for (let page = 0; page < store.pages; page++) {
          const path = pagePath(d, s, page)
          const text = await read(path, MAX_PAGE_FILE_BYTES, counted)
          const hash = createHash('sha256').update(text).digest('hex')
          if (counted) hashes.set(path, hash)
          else if (hashes.get(path) !== hash) throw new Stop('invalid', `${path} is not the file that was checked`)
          await visit(must(parsePage(text)), store)
        }
      }
    }
  }
  // The first pass counts the bytes, decodes every value and checks what IndexedDB will want of them; the caller's passes
  // after it read the same files again, and a file that is no longer the one checked stops them.
  const codec = structuredCodec()
  const records = new Map<IndexedDatabase['stores'][number], number>()
  await readPages(async (pairs, store) => {
    try {
      for (const [key, value] of pairs) {
        const decodedKey = codec.decode(key as never)
        const decodedValue = codec.decode(value as never)
        if (store.keyPath === null && !isIndexedDbKey(decodedKey)) throw new Error(`a key of ${store.name} is not one IndexedDB accepts`)
        if (store.keyPath !== null && !store.autoIncrement && !hasKeyAtPath(decodedValue, store.keyPath)) throw new Error(`a value of ${store.name} holds no key at its key path`)
      }
    } catch (error) {
      throw new Stop('invalid', error instanceof Error ? error.message : String(error))
    }
    records.set(store, (records.get(store) ?? 0) + pairs.length)
  }, true)
  for (const database of index.databases) for (const store of database.stores) if ((records.get(store) ?? 0) !== store.records) throw new Stop('invalid', `${store.name} holds another number of records than the index says`)
  return { index, cookies, localStorage, readPages: async (visit) => { await readPages(visit) } }
}

export type CheckResult = { readonly ok: true, readonly inventory: Pick<StorageInventory, 'cookies' | 'localStorageItems' | 'databases'> } | StorageFailed

/**
 * Reads every file of a copy and checks it as an import would, changing nothing of the site and opening no session. What it
 * returns is the counts of the index it read, which the files were just proved to match.
 */
export async function checkSiteStorage (origin: string, source: StorageSource, options: StorageCopyOptions = {}): Promise<CheckResult> {
  try {
    checkOrigin(origin)
    const { index } = await readWhole(origin, source, budgetOf(options), options.signal)
    return { ok: true, inventory: { cookies: index.cookies, localStorageItems: index.localStorageItems, databases: index.databases.length } }
  } catch (error) {
    return failed(error, false)
  }
}

/**
 * Replaces `origin`'s cookies, local storage and IndexedDB with a copy read from `source`. The whole copy is read and
 * checked first; then, if `options.mayWrite` still says so, the origin's cookies, local storage and databases are
 * cleared and the copy is written. A failure after the clearing leaves what was written so far, and says `cleared`.
 */
export async function importSiteStorage (origin: string, source: StorageSource, options: StorageImportOptions = {}, deps: StorageCopyDeps = realDeps()): Promise<ImportResult> {
  let cleared = false
  try {
    checkOrigin(origin)
    const budget = budgetOf(options)
    const whole = await readWhole(origin, source, budget, options.signal)
    const { index } = whole
    const session = await deps.sessionFor(origin)
    stopWhen(options.signal)
    if (options.mayWrite !== undefined && !(await options.mayWrite())) throw new Stop('busy')
    cleared = true
    // Cookies are not part of this call: Electron removes them for a whole registrable domain, which would sign the person out of sibling sites.
    await session.clearData({ origins: [origin], dataTypes: ['localStorage', 'indexedDB'] })
    await removeHostCookies(session, origin)
    let records = 0
    await withDocument(deps, session, origin, async (document) => {
      const left = await callAgent<{ blocked: string[] }>(document, 'clear')
      if (left.blocked.length > 0) throw new Stop('blocked', left.blocked.join(', '))
      if (index.databases.length > 0) await callAgent(document, 'createDatabases', schemaOf(index.databases))
      const names = new Map<IndexedDatabase['stores'][number], string>()
      for (const database of index.databases) for (const store of database.stores) names.set(store, database.name)
      await whole.readPages(async (pairs, store) => {
        for (const batch of batchesOf(pairs, MAX_PAGE_BYTES)) {
          stopWhen(options.signal)
          records += await callAgent<number>(document, 'writeStore', names.get(store), store.name, batch)
        }
      })
      if (whole.localStorage.length > 0) await callAgent(document, 'writeLocalStorage', whole.localStorage)
    })
    let written = 0
    for (const cookie of whole.cookies) {
      stopWhen(options.signal)
      if (cookie.expirationDate * 1000 <= Date.now()) continue
      try {
        await session.cookies.set(cookieDetails(origin, cookie))
        written++
      } catch { /* the session refused this cookie: it is counted as skipped */ }
    }
    return {
      ok: true,
      skippedCookies: whole.cookies.length - written,
      inventory: { cookies: written, localStorageItems: whole.localStorage.length, databases: index.databases.length, records, bytes: budget.spent() }
    }
  } catch (error) {
    return failed(error, cleared)
  }
}
