// The files a site's browser storage is written as, and the checks that decide whether files read back are the
// ones a copy made. Pure: no Electron, no filesystem. See docs/architecture/site-export-format.md.

export const STORAGE_FORMAT = 'orivon-storage/1'
export const CODEC_FORMAT = 'orivon-structured/1'

/** Databases in one copy. */
export const MAX_DATABASES = 64
/** Object stores in one copy, over all its databases. */
export const MAX_STORES = 256
/** A page of a store ends once its records reach this many characters of JSON. */
export const MAX_PAGE_BYTES = 4 * 1024 * 1024
/** One page file: a page ends after the record that reaches the limit, so a very large record can overshoot it. */
export const MAX_PAGE_FILE_BYTES = 32 * 1024 * 1024
/** All the files of one copy. */
export const MAX_STORAGE_BYTES = 256 * 1024 * 1024
export const MAX_PAGES_PER_STORE = 128
export const MAX_COOKIES = 1024
/** The index, the cookies and the local storage files. */
export const MAX_SMALL_FILE_BYTES = 16 * 1024 * 1024

const MAX_NAME_LENGTH = 4096
const MAX_INDEXES_PER_STORE = 256

export const INDEX_PATH = 'storage/indexeddb/index.json'
export const COOKIES_PATH = 'storage/cookies.json'
export const LOCAL_STORAGE_PATH = 'storage/local-storage.json'
export const pagePath = (database: number, store: number, page: number): string => `storage/indexeddb/${String(database)}/${String(store)}/${String(page)}.json`

const NUMBER = '(0|[1-9][0-9]{0,5})'
const PAGE_PATH = new RegExp(`^storage/indexeddb/${NUMBER}/${NUMBER}/${NUMBER}\\.json$`)

/** Whether `path` is one of the shapes a copy holds. Nothing else is ever read or written under `storage/`. */
export function isStoragePath (path: string): boolean {
  return path === INDEX_PATH || path === COOKIES_PATH || path === LOCAL_STORAGE_PATH || PAGE_PATH.test(path)
}

export type Parsed<T> = { readonly ok: true, readonly value: T } | { readonly ok: false, readonly error: string }

const good = <T>(value: T): Parsed<T> => ({ ok: true, value })
const bad = (error: string): Parsed<never> => ({ ok: false, error })

export interface IndexedIndex {
  readonly name: string
  readonly keyPath: string | readonly string[]
  readonly unique: boolean
  readonly multiEntry: boolean
}

export interface IndexedStore {
  readonly name: string
  readonly keyPath: string | readonly string[] | null
  readonly autoIncrement: boolean
  readonly indexes: readonly IndexedIndex[]
  /** The records written over all the pages. */
  readonly records: number
  /** The page files: `pagePath(database, store, 0)` up to `pages - 1`. */
  readonly pages: number
}

export interface IndexedDatabase {
  readonly name: string
  readonly version: number
  readonly stores: readonly IndexedStore[]
}

export interface StorageIndex {
  readonly format: typeof STORAGE_FORMAT
  readonly codec: typeof CODEC_FORMAT
  readonly origin: string
  readonly cookies: number
  readonly localStorageItems: number
  readonly databases: readonly IndexedDatabase[]
}

/** A cookie as a copy keeps it. A host-only cookie has no `domain`. */
export interface StoredCookie {
  readonly name: string
  readonly value: string
  readonly domain?: string
  readonly path: string
  readonly secure: boolean
  readonly httpOnly: boolean
  readonly sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  /** Seconds since the epoch. A copy holds no session cookie. */
  readonly expirationDate: number
}

/** What a copy holds, counted. */
export interface StorageInventory {
  readonly cookies: number
  readonly localStorageItems: number
  readonly databases: number
  readonly records: number
  readonly bytes: number
}

type Page = ReadonlyArray<readonly [unknown, unknown]>

const SAME_SITE = ['unspecified', 'no_restriction', 'lax', 'strict'] as const

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown, most: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= most

function parseJson (text: string, limit: number, what: string): Parsed<unknown> {
  if (text.length > limit) return bad(`${what} is larger than ${String(limit)} characters`)
  try {
    return good(JSON.parse(text) as unknown)
  } catch {
    return bad(`${what} is not JSON`)
  }
}

/** Whether `origin` is the canonical form of a web origin: what a site's storage is kept under. */
export function isStorageOrigin (origin: string): boolean {
  try {
    const parsed = new URL(origin)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin === origin
  } catch {
    return false
  }
}

const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u

/** A key path IndexedDB accepts: empty, or identifiers joined by dots. Found out here, because the database refuses a bad one only after the old storage is gone. */
const isKeyPath = (path: string): boolean => path.length <= MAX_NAME_LENGTH && (path === '' || path.split('.').every((part) => IDENTIFIER.test(part)))

function parseKeyPath (value: unknown, allowNull: boolean): string | readonly string[] | null | undefined {
  if (value === null) return allowNull ? null : undefined
  if (typeof value === 'string') return isKeyPath(value) ? value : undefined
  if (Array.isArray(value) && value.length > 0 && value.length <= MAX_INDEXES_PER_STORE && value.every((item) => typeof item === 'string' && item !== '' && isKeyPath(item))) return value as string[]
  return undefined
}

function parseIndexes (value: unknown): Parsed<readonly IndexedIndex[]> {
  if (!Array.isArray(value) || value.length > MAX_INDEXES_PER_STORE) return bad('a store\'s indexes are not a short list')
  const names = new Set<string>()
  const out: IndexedIndex[] = []
  for (const entry of value as unknown[]) {
    if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name.length > MAX_NAME_LENGTH || names.has(entry.name)) return bad('an index has no usable name')
    const keyPath = parseKeyPath(entry.keyPath, false)
    if (keyPath === undefined || keyPath === null || typeof entry.unique !== 'boolean' || typeof entry.multiEntry !== 'boolean') return bad(`the index ${entry.name} is not described`)
    if (entry.multiEntry && typeof keyPath !== 'string') return bad(`the index ${entry.name} is multi-entry over several key paths`)
    names.add(entry.name)
    out.push({ name: entry.name, keyPath, unique: entry.unique, multiEntry: entry.multiEntry })
  }
  return good(out)
}

function parseStore (entry: unknown, names: Set<string>): Parsed<IndexedStore> {
  if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name.length > MAX_NAME_LENGTH || names.has(entry.name)) return bad('a store has no usable name')
  const keyPath = parseKeyPath(entry.keyPath, true)
  if (keyPath === undefined || typeof entry.autoIncrement !== 'boolean') return bad(`the store ${entry.name} is not described`)
  if (entry.autoIncrement && (keyPath === '' || typeof keyPath === 'object' && keyPath !== null)) return bad(`the store ${entry.name} counts its keys over a key path that cannot hold one`)
  if (!isCount(entry.records, Number.MAX_SAFE_INTEGER) || !isCount(entry.pages, MAX_PAGES_PER_STORE)) return bad(`the store ${entry.name} has no usable size`)
  const indexes = parseIndexes(entry.indexes)
  if (!indexes.ok) return indexes
  names.add(entry.name)
  return good({ name: entry.name, keyPath, autoIncrement: entry.autoIncrement, indexes: indexes.value, records: entry.records, pages: entry.pages })
}

function parseDatabases (value: unknown): Parsed<readonly IndexedDatabase[]> {
  if (!Array.isArray(value) || value.length > MAX_DATABASES) return bad(`the copy holds more than ${String(MAX_DATABASES)} databases`)
  const names = new Set<string>()
  const databases: IndexedDatabase[] = []
  let stores = 0
  for (const entry of value as unknown[]) {
    if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name.length > MAX_NAME_LENGTH || names.has(entry.name)) return bad('a database has no usable name')
    if (typeof entry.version !== 'number' || !Number.isInteger(entry.version) || entry.version < 1 || entry.version > Number.MAX_SAFE_INTEGER) return bad(`the database ${entry.name} has no usable version`)
    if (!Array.isArray(entry.stores)) return bad(`the database ${entry.name} has no stores list`)
    stores += entry.stores.length
    if (stores > MAX_STORES) return bad(`the copy holds more than ${String(MAX_STORES)} stores`)
    const storeNames = new Set<string>()
    const parsed: IndexedStore[] = []
    for (const store of entry.stores as unknown[]) {
      const made = parseStore(store, storeNames)
      if (!made.ok) return made
      parsed.push(made.value)
    }
    names.add(entry.name)
    databases.push({ name: entry.name, version: entry.version, stores: parsed })
  }
  return good(databases)
}

/** Reads `storage/indexeddb/index.json`. A member this version does not know is ignored. */
export function parseStorageIndex (text: string): Parsed<StorageIndex> {
  const json = parseJson(text, MAX_SMALL_FILE_BYTES, 'the storage index')
  if (!json.ok) return json
  const index = json.value
  if (!isRecord(index)) return bad('the storage index is not an object')
  if (index.format !== STORAGE_FORMAT) return bad(`the storage format ${typeof index.format === 'string' ? index.format : '(none)'} is not ${STORAGE_FORMAT}`)
  if (index.codec !== CODEC_FORMAT) return bad(`the value encoding ${typeof index.codec === 'string' ? index.codec : '(none)'} is not ${CODEC_FORMAT}`)
  if (typeof index.origin !== 'string' || !isStorageOrigin(index.origin)) return bad('the storage index names no origin')
  if (!isCount(index.cookies, MAX_COOKIES) || !isCount(index.localStorageItems, Number.MAX_SAFE_INTEGER)) return bad('the storage index has no usable counts')
  const databases = parseDatabases(index.databases)
  if (!databases.ok) return databases
  return good({ format: STORAGE_FORMAT, codec: CODEC_FORMAT, origin: index.origin, cookies: index.cookies, localStorageItems: index.localStorageItems, databases: databases.value })
}

/** The cookie as a copy keeps it, or undefined when it does not belong to a copy of `host`'s storage: of another host or wider than it, a session cookie, or without a rooted path. */
export function storedCookieFor (cookie: { name: string, value: string, domain?: string, path?: string, secure?: boolean, httpOnly?: boolean, sameSite?: string, hostOnly?: boolean, expirationDate?: number | undefined, session?: boolean }, host: string): StoredCookie | undefined {
  if (cookie.session === true || typeof cookie.expirationDate !== 'number') return undefined
  const hostOnly = cookie.hostOnly === true
  const domain = (cookie.domain ?? '').replace(/^\./, '').toLowerCase()
  // The session reports a host-only cookie's domain as its bare host, so a cookie of a subdomain is left out either way.
  if (domain !== host) return undefined
  if (typeof cookie.path !== 'string' || !cookie.path.startsWith('/')) return undefined
  const sameSite = SAME_SITE.find((known) => known === cookie.sameSite) ?? 'unspecified'
  return {
    name: cookie.name,
    value: cookie.value,
    ...(hostOnly ? {} : { domain }),
    path: cookie.path,
    secure: cookie.secure === true,
    httpOnly: cookie.httpOnly === true,
    sameSite,
    expirationDate: cookie.expirationDate
  }
}

function parseCookie (entry: unknown, host: string): StoredCookie | undefined {
  if (!isRecord(entry)) return undefined
  if (typeof entry.name !== 'string' || typeof entry.value !== 'string' || typeof entry.secure !== 'boolean' || typeof entry.httpOnly !== 'boolean') return undefined
  if (typeof entry.path !== 'string' || typeof entry.expirationDate !== 'number' || !Number.isFinite(entry.expirationDate)) return undefined
  if (entry.domain !== undefined && (typeof entry.domain !== 'string' || entry.domain.replace(/^\./, '').toLowerCase() !== host)) return undefined
  if (!SAME_SITE.includes(entry.sameSite as StoredCookie['sameSite'])) return undefined
  return storedCookieFor({ ...entry, domain: entry.domain ?? host, hostOnly: entry.domain === undefined, session: false } as Parameters<typeof storedCookieFor>[0], host)
}

/** Reads `storage/cookies.json` for the origin whose host is `host`. A cookie that is not host-only and whose domain is not `host`, or whose path does not start with `/`, refuses the whole file. */
export function parseCookies (text: string, host: string): Parsed<readonly StoredCookie[]> {
  const json = parseJson(text, MAX_SMALL_FILE_BYTES, 'the cookies file')
  if (!json.ok) return json
  if (!Array.isArray(json.value) || json.value.length > MAX_COOKIES) return bad(`the cookies file is not a list of at most ${String(MAX_COOKIES)} cookies`)
  const cookies: StoredCookie[] = []
  for (const entry of json.value as unknown[]) {
    const cookie = parseCookie(entry, host)
    if (cookie === undefined) return bad('a cookie is not one this site could have set')
    cookies.push(cookie)
  }
  return good(cookies)
}

/** Reads `storage/local-storage.json`: a list of `[key, value]` strings. */
export function parseLocalStorage (text: string): Parsed<ReadonlyArray<readonly [string, string]>> {
  const json = parseJson(text, MAX_SMALL_FILE_BYTES, 'the local storage file')
  if (!json.ok) return json
  const entries = json.value
  if (!Array.isArray(entries)) return bad('the local storage file is not a list')
  const out: Array<readonly [string, string]> = []
  for (const entry of entries as unknown[]) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || typeof entry[1] !== 'string') return bad('a local storage item is not a pair of strings')
    out.push([entry[0], entry[1]])
  }
  return good(out)
}

const MAX_KEY_DEPTH = 500
/** The places a key may come to, a shared array counted each time it appears: what IndexedDB would walk to store it. */
const MAX_KEY_PARTS = 1_000_000

/** How many places a key array comes to, and how deep it goes. */
interface KeyShape { readonly parts: number, readonly height: number }
const LEAF: KeyShape = { parts: 1, height: 0 }

/** The shape of `value` as a key, or undefined when it is not one. Each array is walked once (`seen`): a decoded key may share arrays, and a walk of each appearance doubles at every level. */
function keyShape (value: unknown, ancestors: readonly object[], seen: Map<object, KeyShape>): KeyShape | undefined {
  if (typeof value === 'number') return Number.isNaN(value) ? undefined : LEAF
  if (typeof value === 'string') return LEAF
  if (typeof value !== 'object' || value === null) return undefined
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? LEAF : undefined
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return LEAF
  if (!Array.isArray(value) || ancestors.includes(value)) return undefined
  const known = seen.get(value)
  if (known !== undefined) return ancestors.length + known.height <= MAX_KEY_DEPTH ? known : undefined
  if (ancestors.length >= MAX_KEY_DEPTH) return undefined
  const inside = [...ancestors, value]
  let parts = 1
  let height = 1
  for (let at = 0; at < value.length; at++) {
    const item = at in value ? keyShape((value as unknown[])[at], inside, seen) : undefined
    if (item === undefined) return undefined
    parts += item.parts
    height = Math.max(height, item.height + 1)
    if (parts > MAX_KEY_PARTS) return undefined
  }
  const shape = { parts, height }
  seen.set(value, shape)
  return shape
}

/** Whether `value` is a key IndexedDB accepts: a number that is not NaN, a string, a valid Date, binary data, or an array of such keys. */
export function isIndexedDbKey (value: unknown): boolean {
  return keyShape(value, [], new Map()) !== undefined
}

/** Whether `value` holds a valid key at `keyPath`: what a store with a key path and no key counter needs of every value. */
export function hasKeyAtPath (value: unknown, keyPath: string | readonly string[]): boolean {
  const one = (path: string): boolean => {
    let current: unknown = value
    if (path !== '') {
      for (const part of path.split('.')) {
        if (current === null || current === undefined) return false
        const boxed = Object(current) as Record<string, unknown>
        if (!(part in boxed)) return false
        current = boxed[part]
      }
    }
    return isIndexedDbKey(current)
  }
  return typeof keyPath === 'string' ? one(keyPath) : keyPath.every(one)
}

/** Reads one page file: `{ "pairs": [[<encoded key>, <encoded value>], ...] }`. The pairs are checked by the codec, not here. */
export function parsePage (text: string): Parsed<Page> {
  const json = parseJson(text, MAX_PAGE_FILE_BYTES, 'a page')
  if (!json.ok) return json
  const page = json.value
  if (!isRecord(page) || !Array.isArray(page.pairs)) return bad('a page holds no pairs')
  for (const pair of page.pairs as unknown[]) if (!Array.isArray(pair) || pair.length !== 2) return bad('a page holds something that is not a key and a value')
  return good(page.pairs as Page)
}
