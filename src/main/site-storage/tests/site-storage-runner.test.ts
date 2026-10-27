import 'fake-indexeddb/auto'
import { createContext, runInContext } from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cookie, CookiesSetDetails } from 'electron'
import type { StorageDocument } from '../storage-document.js'

// The runner imports the document and session modules, which import 'electron'; the tests give it fakes of both.
vi.mock('electron', () => ({ app: { getPath: vi.fn(() => '/nowhere') }, session: {}, WebContentsView: class {} }))

const { checkSiteStorage, exportSiteStorage, importSiteStorage } = await import('../site-storage-runner.js')
import type { CopySession, StorageCopyDeps, StorageSink, StorageSource } from '../site-storage-runner.js'
import { COOKIES_PATH, INDEX_PATH, LOCAL_STORAGE_PATH, isStoragePath, pagePath } from '../site-storage-format.js'

const ORIGIN = 'https://abc.ipfs.orivon'
const HOST = 'abc.ipfs.orivon'

const local = new Map<string, string>()
const storage = (): Storage => ({
  get length () { return local.size },
  key: (at: number) => [...local.keys()][at] ?? null,
  getItem: (key: string) => local.get(key) ?? null,
  setItem: (key: string, value: string) => { local.set(key, value) },
  removeItem: (key: string) => { local.delete(key) },
  clear: () => { local.clear() }
} as Storage)

/** What a document is: code run in a context that holds only web globals, over the shared fake IndexedDB. */
function fakeDocument (): StorageDocument & { closed: boolean } {
  const context = createContext({ indexedDB, IDBKeyRange, localStorage: storage(), btoa, atob, Blob, File, setTimeout, clearTimeout })
  const document = { closed: false, run: async (code: string) => await runInContext(code, context), close: () => { document.closed = true } }
  return document as StorageDocument & { closed: boolean }
}

interface Fakes { events: string[], jar: Cookie[], deps: StorageCopyDeps, clearData: ReturnType<typeof vi.fn>, set: ReturnType<typeof vi.fn> }

function fakes (): Fakes {
  const events: string[] = []
  const jar: Cookie[] = []
  const set = vi.fn(async (details: CookiesSetDetails) => {
    if (details.name === 'refused') throw new Error('the session refused it')
    if (details.expirationDate !== undefined && details.expirationDate <= 1) {
      // As the session does: an expired cookie removes the one it equals in name, domain and path, and nothing else.
      events.push('expire')
      const host = new URL(details.url).hostname
      const same = (cookie: Cookie): boolean => cookie.name === details.name && (cookie.path ?? '/') === (details.path ?? '/') &&
        (details.domain === undefined ? cookie.hostOnly === true && cookie.domain === host : cookie.hostOnly !== true && (cookie.domain ?? '').replace(/^\./, '') === details.domain.replace(/^\./, ''))
      for (let at = jar.length - 1; at >= 0; at--) if (same(jar[at] as Cookie)) jar.splice(at, 1)
      return
    }
    events.push('cookie')
    jar.push({ name: details.name ?? '', value: details.value ?? '', domain: details.domain ?? HOST, hostOnly: details.domain === undefined, path: details.path, secure: details.secure, httpOnly: details.httpOnly, sameSite: details.sameSite ?? 'unspecified', expirationDate: details.expirationDate, session: false } as Cookie)
  })
  const clearData = vi.fn(async () => {
    events.push('clearData')
    local.clear()
    for (const known of await indexedDB.databases()) if (known.name !== undefined) indexedDB.deleteDatabase(known.name)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  // The session's filter returns the cookies whose domain is the host or one of its subdomains.
  const get = async (filter: { domain?: string }): Promise<Cookie[]> => jar.filter((cookie) => {
    const domain = (cookie.domain ?? '').replace(/^\./, '')
    return filter.domain === undefined || domain === filter.domain || domain.endsWith(`.${filter.domain}`)
  })
  const session: CopySession = { cookies: { get, set }, clearData }
  return { events, jar, set, clearData, deps: { sessionFor: async () => session, openDocument: async () => { events.push('document'); return fakeDocument() } } }
}

const request = async <T>(r: IDBRequest<T>): Promise<T> => await new Promise((resolve, reject) => { r.onsuccess = () => { resolve(r.result) }; r.onerror = () => { reject(r.error as Error) } })

async function seed (extra = 0): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('app', 2)
    open.onupgradeneeded = () => {
      const items = open.result.createObjectStore('items', { keyPath: 'id' })
      items.createIndex('byTag', 'tag')
      open.result.createObjectStore('blobs')
      open.result.createObjectStore('empty')
    }
    open.onsuccess = () => { resolve(open.result) }
    open.onerror = () => { reject(open.error as Error) }
  })
  const tx = db.transaction(['items', 'blobs'], 'readwrite')
  tx.objectStore('items').put({ id: 1, tag: 'x', when: new Date(1_700_000_000_000), map: new Map([['k', new Set([1])]]) })
  tx.objectStore('items').put({ id: 2, tag: 'y' })
  tx.objectStore('blobs').put(new Blob(['payload'], { type: 'text/plain' }), ['compound', 7])
  for (let at = 0; at < extra; at++) tx.objectStore('blobs').put('x'.repeat(1_000_000) + String(at), at)
  await new Promise<void>((resolve, reject) => { tx.oncomplete = () => { resolve() }; tx.onerror = () => { reject(tx.error as Error) } })
  db.close()
  local.set('k', 'v')
}

function memory (): { files: Map<string, string>, sink: StorageSink, source: StorageSource } {
  const files = new Map<string, string>()
  return {
    files,
    sink: { write: async (path, data) => { expect(isStoragePath(path), path).toBe(true); files.set(path, data) } },
    source: { read: async (path) => files.get(path) }
  }
}

const liveCookie = (extra: Partial<Cookie> = {}): Cookie => ({ name: 'sc', value: '1', domain: HOST, hostOnly: true, path: '/', secure: true, httpOnly: true, sameSite: 'lax', session: false, expirationDate: 4_000_000_000, ...extra })

async function snapshot (): Promise<unknown> {
  const out: Record<string, unknown> = {}
  for (const known of await indexedDB.databases()) {
    const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open(known.name as string); r.onsuccess = () => { resolve(r.result) } })
    const stores: Record<string, unknown> = {}
    for (const name of Array.from(db.objectStoreNames)) {
      const store = db.transaction(name).objectStore(name)
      const keys = await request(store.getAllKeys())
      const values = await request(store.getAll())
      const resolved = await Promise.all(values.map(async (value: unknown) => value instanceof Blob ? `blob:${await value.text()}:${value.type}` : value))
      stores[name] = { keys, values: resolved, indexes: Array.from(store.indexNames), keyPath: store.keyPath, version: db.version }
    }
    out[known.name as string] = stores
    db.close()
  }
  return { out, local: Object.fromEntries(local) }
}

beforeEach(async () => {
  local.clear()
  for (const known of await indexedDB.databases()) if (known.name !== undefined) indexedDB.deleteDatabase(known.name)
  await new Promise((resolve) => setTimeout(resolve, 0))
})

describe('exportSiteStorage', () => {
  it('writes the files of a copy, the index last, and counts what it holds', async () => {
    await seed()
    const world = fakes()
    world.jar.push(liveCookie(), liveCookie({ name: 'session-only', session: true, expirationDate: undefined } as unknown as Partial<Cookie>), liveCookie({ name: 'wide', domain: '.ipfs.orivon', hostOnly: false }), liveCookie({ name: 'sub', domain: `sub.${HOST}` }), liveCookie({ name: 'domain', domain: `.${HOST}`, hostOnly: false }))
    const { files, sink } = memory()
    const order: string[] = []
    const result = await exportSiteStorage(ORIGIN, { write: async (path, data) => { order.push(path); await sink.write(path, data) } }, {}, world.deps)
    expect(result).toMatchObject({ ok: true, skippedValues: 0, inventory: { cookies: 2, localStorageItems: 1, databases: 1, records: 3 } })
    expect(order.at(-1)).toBe(INDEX_PATH)
    expect([...files.keys()].sort()).toEqual([COOKIES_PATH, INDEX_PATH, LOCAL_STORAGE_PATH, pagePath(0, 0, 0), pagePath(0, 2, 0)].sort())
    expect((JSON.parse(files.get(COOKIES_PATH) as string) as Array<{ name: string }>).map((c) => c.name)).toEqual(['sc', 'domain'])
    expect(JSON.parse(files.get(LOCAL_STORAGE_PATH) as string)).toEqual([['k', 'v']])
    expect(JSON.parse(files.get(INDEX_PATH) as string)).toMatchObject({ format: 'orivon-storage/1', codec: 'orivon-structured/1', origin: ORIGIN, databases: [{ name: 'app', version: 2, stores: [{ name: 'blobs', records: 1, pages: 1 }, { name: 'empty', records: 0, pages: 0 }, { name: 'items', records: 2, pages: 1, indexes: [{ name: 'byTag' }] }] }] })
  })

  it('refuses an origin that is not one, and a copy larger than the limit', async () => {
    await seed()
    expect(await exportSiteStorage('not an origin', memory().sink, {}, fakes().deps)).toMatchObject({ ok: false, reason: 'not-origin' })
    expect(await exportSiteStorage(ORIGIN, memory().sink, { maxBytes: 300 }, fakes().deps)).toMatchObject({ ok: false, reason: 'too-large' })
  })

  it('stops when its signal aborts, and closes the document', async () => {
    await seed()
    const controller = new AbortController()
    const world = fakes()
    const documents: Array<{ closed: boolean }> = []
    const deps: StorageCopyDeps = { ...world.deps, openDocument: async (...args) => { const document = await world.deps.openDocument(...args); documents.push(document as unknown as { closed: boolean }); return document } }
    const sink = memory().sink
    const result = await exportSiteStorage(ORIGIN, { write: async (path, data) => { await sink.write(path, data); controller.abort() } }, { signal: controller.signal }, deps)
    expect(result).toMatchObject({ ok: false, reason: 'aborted' })
    expect(documents.every((document) => document.closed)).toBe(true)
  })

  it('pages a large store and a copy of it writes back equal', async () => {
    await seed(10)
    const copy = memory()
    expect(await exportSiteStorage(ORIGIN, copy.sink, {}, fakes().deps)).toMatchObject({ ok: true })
    const index = JSON.parse(copy.files.get(INDEX_PATH) as string) as { databases: Array<{ stores: Array<{ name: string, pages: number }> }> }
    expect(index.databases[0]?.stores.find((s) => s.name === 'blobs')?.pages).toBeGreaterThanOrEqual(3)
    for (const [path, data] of copy.files) if (path.includes('indexeddb/0/0/')) expect(data.length).toBeLessThan(4 * 1024 * 1024 + 1_100_000)
    const before = await snapshot()
    const world = fakes()
    expect(await importSiteStorage(ORIGIN, copy.source, {}, world.deps)).toMatchObject({ ok: true, inventory: { records: 13 } })
    expect(await snapshot()).toEqual(before)
  })
})

describe('exportSiteStorage and the reader', () => {
  it('stops with too-large rather than answer ok with an index its own import refuses', async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('app', 1)
      open.onupgradeneeded = () => { open.result.createObjectStore('s'.repeat(4097)) }
      open.onsuccess = () => { resolve(open.result) }
      open.onerror = () => { reject(open.error as Error) }
    })
    database.close()
    const copy = memory()
    expect(await exportSiteStorage(ORIGIN, copy.sink, {}, fakes().deps)).toMatchObject({ ok: false, reason: 'too-large' })
    expect(copy.files.has(INDEX_PATH)).toBe(false)
  })
})

describe('importSiteStorage', () => {
  async function makeCopy (): Promise<ReturnType<typeof memory>> {
    await seed()
    const world = fakes()
    world.jar.push(liveCookie(), liveCookie({ name: 'domain', domain: `.${HOST}`, hostOnly: false }))
    const copy = memory()
    expect(await exportSiteStorage(ORIGIN, copy.sink, {}, world.deps)).toMatchObject({ ok: true })
    return copy
  }

  it('clears the origin first, then writes, and the site reads what was exported', async () => {
    const copy = await makeCopy()
    const before = await snapshot()
    const world = fakes()
    world.jar.push(liveCookie({ name: 'stale' }))
    local.set('stale', 'x')
    const result = await importSiteStorage(ORIGIN, copy.source, {}, world.deps)
    expect(result).toMatchObject({ ok: true, skippedCookies: 0, inventory: { cookies: 2, localStorageItems: 1, databases: 1, records: 3 } })
    expect(world.events.slice(0, 3)).toEqual(['clearData', 'expire', 'document'])
    expect(world.events.slice(3)).toEqual(['cookie', 'cookie'])
    expect(world.clearData).toHaveBeenCalledExactlyOnceWith({ origins: [ORIGIN], dataTypes: ['localStorage', 'indexedDB'] })
    expect(world.jar.map((c) => [c.name, c.hostOnly])).toEqual([['sc', true], ['domain', false]])
    const written = world.set.mock.calls.map((call) => call[0] as CookiesSetDetails).filter((details) => details.expirationDate !== 1)
    expect(written[0]).toMatchObject({ url: ORIGIN, name: 'sc', value: '1', path: '/', secure: true, httpOnly: true, expirationDate: 4_000_000_000 })
    expect(written[0]).not.toHaveProperty('domain')
    expect(written[1]).toMatchObject({ domain: HOST })
    expect(await snapshot()).toEqual(before)
  })

  it('removes the cookies of exactly the origin\'s host, and leaves its parent domain and its other hosts alone', async () => {
    const copy = await makeCopy()
    const world = fakes()
    world.jar.push(
      liveCookie({ name: 'stale' }),
      liveCookie({ name: 'session-only', session: true, expirationDate: undefined } as unknown as Partial<Cookie>),
      liveCookie({ name: 'stale-domain', domain: `.${HOST}`, hostOnly: false }),
      liveCookie({ name: 'other', domain: 'other.ipfs.orivon' }),
      liveCookie({ name: 'parent', domain: '.ipfs.orivon', hostOnly: false }),
      liveCookie({ name: 'child', domain: `child.${HOST}` })
    )
    expect(await importSiteStorage(ORIGIN, copy.source, {}, world.deps)).toMatchObject({ ok: true })
    expect(world.clearData.mock.calls[0]?.[0].dataTypes).not.toContain('cookies')
    const expired = world.set.mock.calls.map((call) => call[0] as CookiesSetDetails).filter((details) => details.expirationDate === 1)
    expect(expired.map((details) => details.name).sort()).toEqual(['session-only', 'stale', 'stale-domain'])
    expect(expired.every((details) => (details.url).startsWith(`https://${HOST}/`))).toBe(true)
    expect(world.jar.map((c) => c.name).sort()).toEqual(['child', 'domain', 'other', 'parent', 'sc'])
  })

  it('leaves a cookie of a parent domain and a sibling host that share a name with one it removes', async () => {
    const copy = await makeCopy()
    const world = fakes()
    world.jar.push(
      liveCookie({ name: 'dup', value: 'host' }),
      liveCookie({ name: 'dup', value: 'parent', domain: '.ipfs.orivon', hostOnly: false }),
      liveCookie({ name: 'dup', value: 'sibling', domain: 'other.ipfs.orivon' })
    )
    expect(await importSiteStorage(ORIGIN, copy.source, {}, world.deps)).toMatchObject({ ok: true })
    expect(world.jar.filter((c) => c.name === 'dup').map((c) => `${c.domain ?? ''}=${c.value}`).sort()).toEqual(['.ipfs.orivon=parent', 'other.ipfs.orivon=sibling'])
    const removed = world.set.mock.calls.map((call) => call[0] as CookiesSetDetails).filter((details) => details.expirationDate === 1)
    expect(removed).toHaveLength(1)
    expect(removed[0]).toMatchObject({ name: 'dup', path: '/' })
    expect(removed[0]).not.toHaveProperty('domain')
  })

  it('leaves the site alone when a tab opened since the caller looked', async () => {
    const copy = await makeCopy()
    const world = fakes()
    expect(await importSiteStorage(ORIGIN, copy.source, { mayWrite: async () => false }, world.deps)).toEqual({ ok: false, reason: 'busy' })
    expect(world.events).toEqual([])
    expect(local.get('k')).toBe('v')
  })

  it('reads and checks the whole copy before it clears anything', async () => {
    const refusals: Array<[string, (files: Map<string, string>) => void, string]> = [
      ['a page that is not JSON', (files) => { files.set(pagePath(0, 2, 0), '{') }, 'invalid'],
      ['a value the codec does not know', (files) => { files.set(pagePath(0, 2, 0), JSON.stringify({ pairs: [[1, { $t: 'nope' }], [2, null]] })) }, 'invalid'],
      ['a page with a record missing', (files) => { files.set(pagePath(0, 2, 0), JSON.stringify({ pairs: [[1, null]] })) }, 'invalid'],
      ['a missing page', (files) => { files.delete(pagePath(0, 0, 0)) }, 'invalid'],
      ['a missing index', (files) => { files.delete(INDEX_PATH) }, 'invalid'],
      ['an unknown codec', (files) => { files.set(INDEX_PATH, (files.get(INDEX_PATH) as string).replace('orivon-structured/1', 'orivon-structured/9')) }, 'invalid'],
      ['an index of another origin', (files) => { files.set(INDEX_PATH, (files.get(INDEX_PATH) as string).replace(ORIGIN, 'https://other.ipfs.orivon')) }, 'other-origin'],
      ['a cookie of another domain', (files) => { files.set(COOKIES_PATH, JSON.stringify([{ name: 'a', value: 'b', domain: '.example.com', path: '/', secure: true, httpOnly: false, sameSite: 'lax', expirationDate: 4_000_000_000 }, {}])) }, 'invalid'],
      ['a key IndexedDB would refuse', (files) => { files.set(pagePath(0, 0, 0), JSON.stringify({ pairs: [[true, null]] })) }, 'invalid'],
      ['a value without the key of its key path', (files) => { files.set(pagePath(0, 2, 0), JSON.stringify({ pairs: [[1, { name: 'x' }], [2, { id: 2 }]] })) }, 'invalid'],
      ['counts that are not the files\'', (files) => { files.set(LOCAL_STORAGE_PATH, '[]') }, 'invalid']
    ]
    for (const [label, tamper, reason] of refusals) {
      const copy = await makeCopy()
      tamper(copy.files)
      const world = fakes()
      expect(await importSiteStorage(ORIGIN, copy.source, {}, world.deps), label).toMatchObject({ ok: false, reason })
      expect(world.events, label).toEqual([])
    }
  })

  it('stops when a page is not the file it checked', async () => {
    const copy = await makeCopy()
    const reads = new Map<string, number>()
    const source: StorageSource = {
      read: async (path, limit) => {
        const count = (reads.get(path) ?? 0) + 1
        reads.set(path, count)
        const text = await copy.source.read(path, limit)
        return count > 1 && path === pagePath(0, 2, 0) ? JSON.stringify({ pairs: [[1, { id: 1 }], [2, { id: 2 }]] }) : text
      }
    }
    const world = fakes()
    expect(await importSiteStorage(ORIGIN, source, {}, world.deps)).toMatchObject({ ok: false, reason: 'invalid', cleared: true })
  })

  it('refuses a copy larger than the limit, and an origin that is not one', async () => {
    const copy = await makeCopy()
    const world = fakes()
    expect(await importSiteStorage(ORIGIN, copy.source, { maxBytes: 100 }, world.deps)).toMatchObject({ ok: false, reason: 'too-large' })
    expect(await importSiteStorage('nonsense', copy.source, {}, world.deps)).toMatchObject({ ok: false, reason: 'not-origin' })
    expect(world.events).toEqual([])
  })

  it('stops when its signal is already aborted', async () => {
    const copy = await makeCopy()
    const world = fakes()
    expect(await importSiteStorage(ORIGIN, copy.source, { signal: AbortSignal.abort() }, world.deps)).toMatchObject({ ok: false, reason: 'aborted' })
    expect(world.events).toEqual([])
  })

  it('counts a cookie the session refuses and one that has expired, and says when it failed after clearing', async () => {
    const copy = await makeCopy()
    copy.files.set(COOKIES_PATH, JSON.stringify([
      { name: 'refused', value: '1', path: '/', secure: false, httpOnly: false, sameSite: 'lax', expirationDate: 4_000_000_000 },
      { name: 'old', value: '1', path: '/', secure: false, httpOnly: false, sameSite: 'lax', expirationDate: 1 },
      { name: 'fine', value: '1', path: '/', secure: false, httpOnly: false, sameSite: 'lax', expirationDate: 4_000_000_000 }
    ]))
    copy.files.set(INDEX_PATH, (copy.files.get(INDEX_PATH) as string).replace('"cookies":2', '"cookies":3'))
    const world = fakes()
    expect(await importSiteStorage(ORIGIN, copy.source, {}, world.deps)).toMatchObject({ ok: true, skippedCookies: 2, inventory: { cookies: 1 } })
    const failing = fakes()
    failing.deps.openDocument = async () => { throw new Error('no document') }
    expect(await importSiteStorage(ORIGIN, copy.source, {}, failing.deps)).toEqual({ ok: false, reason: 'failed', detail: 'no document', cleared: true })
  })
})

describe('checkSiteStorage', () => {
  async function makeCopy (): Promise<ReturnType<typeof memory>> {
    await seed()
    const world = fakes()
    world.jar.push(liveCookie(), liveCookie({ name: 'domain', domain: `.${HOST}`, hostOnly: false }))
    const copy = memory()
    expect(await exportSiteStorage(ORIGIN, copy.sink, {}, world.deps)).toMatchObject({ ok: true })
    return copy
  }

  it('reads a copy whole and says what its files hold, touching nothing of the site', async () => {
    const copy = await makeCopy()
    const before = await snapshot()
    expect(await checkSiteStorage(ORIGIN, copy.source)).toEqual({ ok: true, inventory: { cookies: 2, localStorageItems: 1, databases: 1 } })
    expect(await snapshot()).toEqual(before)
  })

  it.each([
    ['a page that is not JSON', (files: Map<string, string>) => { files.set(pagePath(0, 2, 0), '{') }, 'invalid'],
    ['a missing page', (files: Map<string, string>) => { files.delete(pagePath(0, 0, 0)) }, 'invalid'],
    ['counts that are not the files\'', (files: Map<string, string>) => { files.set(LOCAL_STORAGE_PATH, '[]') }, 'invalid'],
    ['an index of another origin', (files: Map<string, string>) => { files.set(INDEX_PATH, (files.get(INDEX_PATH) as string).replace(ORIGIN, 'https://other.ipfs.orivon')) }, 'other-origin']
  ] as const)('refuses a copy with %s', async (_name, damage, reason) => {
    const copy = await makeCopy()
    damage(copy.files)
    expect(await checkSiteStorage(ORIGIN, copy.source)).toMatchObject({ ok: false, reason })
  })

  it('refuses an origin that is not one, and a copy larger than the limit', async () => {
    const copy = await makeCopy()
    expect(await checkSiteStorage('not an origin', copy.source)).toMatchObject({ ok: false, reason: 'not-origin' })
    expect(await checkSiteStorage(ORIGIN, copy.source, { maxBytes: 300 })).toMatchObject({ ok: false, reason: 'too-large' })
  })
})
