import 'fake-indexeddb/auto'
import { createContext, runInContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installStorageAgent, STORAGE_AGENT_NAME, storageAgentSource } from '../storage-agent.js'
import type { DatabaseSchema, StorageAgent, StorePage } from '../storage-agent.js'
import { structuredCodec } from '../structured-codec.js'
import type { Encoded } from '../structured-codec.js'

/** A Map-backed `localStorage`. */
function memoryStorage (): Storage {
  const items = new Map<string, string>()
  return {
    get length () { return items.size },
    key: (at: number) => [...items.keys()][at] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value) },
    removeItem: (key: string) => { items.delete(key) },
    clear: () => { items.clear() }
  } as Storage
}

function directAgent (): StorageAgent {
  const target = {} as Record<symbol, StorageAgent>
  installStorageAgent(structuredCodec, target)
  return target[Symbol.for(STORAGE_AGENT_NAME)] as StorageAgent
}

/** The agent from its source alone, in a context that holds only what a document holds. */
function agentInFreshContext (): StorageAgent {
  const context = createContext({ indexedDB, IDBKeyRange, localStorage, btoa, atob, Blob, File, setTimeout, clearTimeout })
  runInContext(storageAgentSource(), context)
  return runInContext(`globalThis[Symbol.for(${JSON.stringify(STORAGE_AGENT_NAME)})]`, context) as StorageAgent
}

const IMPLEMENTATIONS: ReadonlyArray<readonly [string, () => StorageAgent]> = [
  ['called directly', directAgent],
  ['from its serialised source in a fresh context', agentInFreshContext]
]

const requestResult = async <T>(request: IDBRequest<T>): Promise<T> => await new Promise((resolve, reject) => {
  request.onsuccess = () => { resolve(request.result) }
  request.onerror = () => { reject(request.error as Error) }
})

/** Opens, and lets `build` create the stores in the upgrade. */
async function seedDatabase (name: string, version: number, build: (db: IDBDatabase) => void, fill: (db: IDBDatabase) => Promise<void>): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, version)
    request.onupgradeneeded = () => { build(request.result) }
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(request.error as Error) }
  })
  await fill(db)
  db.close()
}

async function put (db: IDBDatabase, store: string, ...records: Array<[unknown, IDBValidKey?]>): Promise<void> {
  const transaction = db.transaction(store, 'readwrite')
  const objectStore = transaction.objectStore(store)
  for (const [value, key] of records) objectStore.put(value, key)
  await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => { resolve() }; transaction.onerror = () => { reject(transaction.error as Error) } })
}

async function seedSite (): Promise<void> {
  await seedDatabase('app', 3, (db) => {
    const items = db.createObjectStore('items', { keyPath: 'id' })
    items.createIndex('byTag', 'tags', { multiEntry: true })
    items.createIndex('byEmail', 'email', { unique: true })
    db.createObjectStore('log', { autoIncrement: true })
    const pairs = db.createObjectStore('pairs', { keyPath: ['a', 'b'] })
    pairs.createIndex('byBoth', ['b', 'a'])
    db.createObjectStore('rich')
    db.createObjectStore('dated')
    db.createObjectStore('counter', { keyPath: 'n', autoIncrement: true })
  }, async (db) => {
    await put(db, 'items', [{ id: 1, tags: ['x', 'y'], email: 'a@x.example' }], [{ id: 2, tags: [], email: 'b@x.example', when: new Date(1_700_000_000_000) }])
    await put(db, 'log', ['first'], [{ second: true }], [new Uint8Array([1, 2, 3])])
    await put(db, 'pairs', [{ a: 1, b: 'p', note: 'n1' }], [{ a: 1, b: 'q' }], [{ a: 0, b: 'z' }])
    await put(db, 'rich', [{ blob: new Blob(['payload'], { type: 'text/plain' }), map: new Map([['k', new Set([1])]]), floats: new Float64Array([1.5, -0, NaN]), nested: [undefined, 1n] }, 'k1'], ['plain', 'k2'], [null, ['compound', 7]], [12.5, 1])
    await put(db, 'dated', ...[3, 1, 2].map((day): [unknown, IDBValidKey] => [`day ${String(day)}`, new Date(Date.UTC(2024, 0, day))]))
    await put(db, 'counter', [{ label: 'a' }], [{ label: 'b' }])
  })
  await seedDatabase('second', 1, (db) => { db.createObjectStore('only') }, async (db) => { await put(db, 'only', ['one', 'k']) })
}

async function wipe (): Promise<void> {
  for (const known of await indexedDB.databases()) if (known.name !== undefined) indexedDB.deleteDatabase(known.name)
  await new Promise((resolve) => setTimeout(resolve, 0))
}

interface Dump {
  readonly inventory: unknown
  readonly stores: Record<string, ReadonlyArray<readonly [Encoded, Encoded]>>
  readonly local: ReadonlyArray<readonly [string, string]>
}

async function readAll (agent: StorageAgent, maxBytes = 1_000_000): Promise<Dump> {
  const inventory = await agent.inventory()
  const stores: Record<string, Array<readonly [Encoded, Encoded]>> = {}
  for (const database of inventory.databases) {
    for (const store of database.stores) {
      const all: Array<readonly [Encoded, Encoded]> = []
      let after: Encoded | null = null
      do {
        const page: StorePage = await agent.readStore(database.name, store.name, after, maxBytes)
        all.push(...page.pairs)
        after = page.next
      } while (after !== null)
      stores[`${database.name}/${store.name}`] = all
    }
  }
  return JSON.parse(JSON.stringify({ inventory, stores, local: (await agent.readLocalStorage()).entries })) as Dump
}

beforeEach(async () => {
  await wipe()
  ;(globalThis as { localStorage?: Storage }).localStorage = memoryStorage()
})
afterEach(async () => { await wipe() })

describe.each(IMPLEMENTATIONS)('the storage agent, %s', (_name, make) => {
  it('lists the databases with their stores, key paths, indexes and counts, and the local storage count', async () => {
    await seedSite()
    localStorage.setItem('a', '1')
    localStorage.setItem('b', '2')
    const inventory = JSON.parse(JSON.stringify(await make().inventory())) as { databases: Array<{ name: string, version: number, stores: Array<Record<string, unknown>> }>, localStorageCount: number }
    expect(inventory.localStorageCount).toBe(2)
    expect(inventory.databases.map((db) => [db.name, db.version]).sort()).toEqual([['app', 3], ['second', 1]])
    const app = inventory.databases.find((db) => db.name === 'app')
    const store = (name: string): Record<string, unknown> | undefined => app?.stores.find((candidate) => candidate.name === name)
    expect(store('items')).toEqual({ name: 'items', keyPath: 'id', autoIncrement: false, count: 2, indexes: [{ name: 'byEmail', keyPath: 'email', unique: true, multiEntry: false }, { name: 'byTag', keyPath: 'tags', unique: false, multiEntry: true }] })
    expect(store('log')).toMatchObject({ keyPath: null, autoIncrement: true, count: 3, indexes: [] })
    expect(store('pairs')).toMatchObject({ keyPath: ['a', 'b'], count: 3, indexes: [{ name: 'byBoth', keyPath: ['b', 'a'], unique: false, multiEntry: false }] })
    expect(store('counter')).toMatchObject({ keyPath: 'n', autoIncrement: true, count: 2 })
  })

  it('restores exactly what it dumped after everything was cleared', async () => {
    await seedSite()
    localStorage.setItem('theme', 'dark')
    localStorage.setItem('empty', '')
    const agent = make()
    const before = await readAll(agent)
    expect(before.stores['app/rich']).toHaveLength(4)

    expect(await agent.clear()).toEqual({ deleted: 2, blocked: [] })
    expect((await agent.inventory())).toEqual({ databases: [], localStorageCount: 0 })

    const inventory = before.inventory as { databases: Array<DatabaseSchema & { stores: Array<{ count?: number }> }> }
    await agent.createDatabases(inventory.databases)
    for (const [where, pairs] of Object.entries(before.stores)) {
      const [db, store] = where.split('/') as [string, string]
      expect(await agent.writeStore(db, store, pairs)).toBe(pairs.length)
    }
    await agent.writeLocalStorage(before.local)

    expect(await readAll(agent)).toEqual(before)
  })

  it('restores the values themselves, not only their encoding', async () => {
    await seedSite()
    const agent = make()
    const before = await readAll(agent)
    await agent.clear()
    await agent.createDatabases((before.inventory as { databases: DatabaseSchema[] }).databases)
    await agent.writeStore('app', 'rich', before.stores['app/rich'] as never)
    const db = await new Promise<IDBDatabase>((resolve) => { const request = indexedDB.open('app'); request.onsuccess = () => { resolve(request.result) } })
    try {
      const rich = await requestResult(db.transaction('rich').objectStore('rich').get('k1')) as { blob: Blob, map: Map<string, Set<number>>, floats: Float64Array, nested: unknown[] }
      expect(await rich.blob.text()).toBe('payload')
      expect([...(rich.map.get('k') as Set<number>)]).toEqual([1])
      expect(Object.is(rich.floats[1], -0) && Number.isNaN(rich.floats[2])).toBe(true)
      expect(rich.nested).toEqual([undefined, 1n])
      expect(await requestResult(db.transaction('rich').objectStore('rich').get(['compound', 7]))).toBeNull()
      expect(await requestResult(db.transaction('rich').objectStore('rich').get(1))).toBe(12.5)
    } finally {
      db.close()
    }
  })

  it('keeps the indexes working after a restore: a unique index still refuses a duplicate', async () => {
    await seedSite()
    const agent = make()
    const before = await readAll(agent)
    await agent.clear()
    await agent.createDatabases((before.inventory as { databases: DatabaseSchema[] }).databases)
    await agent.writeStore('app', 'items', before.stores['app/items'] as never)
    const duplicate = [[2 as Encoded, { id: 3, tags: [], email: 'a@x.example' } as Encoded]] as const
    await expect(agent.writeStore('app', 'items', duplicate as never)).rejects.toBeTruthy()
  })

  it('pages a store by the last key under a size limit, in order, with no overlap and no empty last page', async () => {
    await seedDatabase('big', 1, (db) => { db.createObjectStore('rows') }, async (db) => {
      for (let at = 0; at < 100; at += 10) await put(db, 'rows', ...Array.from({ length: 10 }, (_unused, n): [unknown, IDBValidKey] => [`row ${String(at + n)} ${'x'.repeat(80)}`, at + n]))
    })
    const agent = make()
    const pages: StorePage[] = []
    let after: Encoded | null = null
    do {
      const page: StorePage = await agent.readStore('big', 'rows', after, 1000)
      pages.push(page)
      after = page.next
    } while (after !== null)
    const keys = pages.flatMap((page) => page.pairs.map(([key]) => key))
    expect(keys).toEqual(Array.from({ length: 100 }, (_unused, at) => at))
    expect(pages.length).toBeGreaterThanOrEqual(8)
    expect(pages.every((page) => page.pairs.length > 0)).toBe(true)
    for (const page of pages.slice(0, -1)) expect(page.next).toEqual(page.pairs[page.pairs.length - 1]?.[0])
    expect(pages[pages.length - 1]?.next).toBeNull()
    for (const page of pages.slice(0, -1)) expect(JSON.stringify(page.pairs).length).toBeLessThan(1000 + 200)
  })

  it('puts one record in a page even when it is larger than the limit, so paging always moves on', async () => {
    await seedDatabase('huge', 1, (db) => { db.createObjectStore('rows') }, async (db) => { await put(db, 'rows', ['y'.repeat(5000), 1], ['z', 2]) })
    const first = await make().readStore('huge', 'rows', null, 10)
    expect(first.pairs).toHaveLength(1)
    expect(first.next).toBe(1)
    const second = await make().readStore('huge', 'rows', first.next, 10)
    expect(second.pairs.map(([key]) => key)).toEqual([2])
    expect(second.next).toBeNull()
  })

  it('pages by a Date key and by a compound key', async () => {
    await seedSite()
    const agent = make()
    const dated = await agent.readStore('app', 'dated', null, 1)
    const keys: Encoded[] = [...dated.pairs.map(([key]) => key)]
    let after = dated.next
    while (after !== null) {
      const page = await agent.readStore('app', 'dated', after, 1)
      keys.push(...page.pairs.map(([key]) => key))
      after = page.next
    }
    expect(keys).toHaveLength(3)
    const days = keys.map((key) => (structuredCodec().decode(key) as Date).getUTCDate())
    expect(days).toEqual([1, 2, 3])
    const pairsPage = await agent.readStore('app', 'pairs', null, 1_000_000)
    expect(pairsPage.pairs.map(([key]) => structuredCodec().decode(key))).toEqual([[0, 'z'], [1, 'p'], [1, 'q']])
  })

  it('counts a value holding something it cannot carry, names where, and still returns the rest', async () => {
    await seedDatabase('odd', 1, (db) => { db.createObjectStore('rows') }, async (db) => { await put(db, 'rows', [{ keep: 1, lost: new Error('x'), alsoLost: new Error('y') }, 'a'], [{ keep: 2 }, 'b']) })
    const page = await make().readStore('odd', 'rows', null, 1_000_000)
    expect(page.pairs).toHaveLength(2)
    expect(page.skipped).toBe(1)
    expect(page.skippedPaths).toEqual(['$.lost: Error', '$.alsoLost: Error'])
  })

  it('refuses an absent database, and creates nothing by asking for it', async () => {
    const agent = make()
    await expect(agent.readStore('nothing', 'rows', null, 100)).rejects.toThrow(/no database named nothing/)
    await expect(agent.writeStore('nothing', 'rows', [])).rejects.toThrow(/no database named nothing/)
    expect(await indexedDB.databases()).toEqual([])
    await expect(agent.readStore('x', 'rows', null, 0)).rejects.toThrow(/size limit/)
  })

  it('refuses a store that is not there', async () => {
    await seedSite()
    await expect(make().readStore('app', 'missing', null, 100)).rejects.toBeTruthy()
    await expect(make().writeStore('app', 'missing', [])).rejects.toBeTruthy()
  })

  it('round-trips local storage, including an empty value and keys in order', async () => {
    const agent = make()
    expect(await agent.writeLocalStorage([['one', '1'], ['two', ''], ['three', 'x'.repeat(1000)]])).toBe(3)
    expect((await agent.readLocalStorage()).entries).toEqual([['one', '1'], ['two', ''], ['three', 'x'.repeat(1000)]])
    await agent.clear()
    expect((await agent.readLocalStorage()).entries).toEqual([])
  })

  it('reports a database that another connection keeps open instead of waiting for it', async () => {
    await seedSite()
    const holder = await new Promise<IDBDatabase>((resolve) => { const request = indexedDB.open('second'); request.onsuccess = () => { resolve(request.result) } })
    const cleared = await make().clear()
    expect(cleared.blocked).toEqual(['second'])
    expect(cleared.deleted).toBe(1)
    holder.close()
  }, 15_000)
})

describe('installing the agent', () => {
  it('defines it under the shared symbol, out of enumeration, and replaceable by a later install', () => {
    const target = {}
    installStorageAgent(structuredCodec, target)
    expect(Object.keys(target)).toEqual([])
    const first = (target as Record<symbol, unknown>)[Symbol.for(STORAGE_AGENT_NAME)]
    expect(typeof (first as StorageAgent).readStore).toBe('function')
    installStorageAgent(structuredCodec, target)
    expect((target as Record<symbol, unknown>)[Symbol.for(STORAGE_AGENT_NAME)]).not.toBe(first)
  })

  it('uses the name its source uses', () => {
    expect(storageAgentSource()).toMatch(new RegExp(`['"]${STORAGE_AGENT_NAME.replace('.', '\\.')}['"]`))
  })
})
