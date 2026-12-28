import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { originHash } from '../../../broker/grants/origin-hash.js'
import type { LibraryRef } from '../../../integrations/library-ref.js'
import { nodeLoaderStorageIn } from '../../../loader/cache/node-storage.js'
import type { Fetch } from '../../../loader/fetch/budget.js'
import { createLoader } from '../../../loader/index.js'
import type { FirstManifestApp } from '../../../loader/index.js'
import { createAppRequestHandler } from '../../../loader/serve/serve.js'
import { manifestJson, PUBLIC_RESOLVER, stubFetch, utf8 } from '../../../loader/tests/test-helpers.js'
import type { RouteSpec } from '../../../loader/tests/test-helpers.js'
import { createLibraryStore } from '../library-store.js'
import type { LibraryStore } from '../library-store.js'

const MODULE_PATH = '/lib/add.wasm'
const MODULE = Uint8Array.from([0x00, 0x61, 0x73, 0x6d, ...utf8('a module of some length, as every site that declares it ships it'.padEnd(300, '.'))])
const SHA = createHash('sha256').update(MODULE).digest('hex')
const REF: LibraryRef = { id: 'lib.add', version: '1.0.0', sha256: SHA }
const SITES = { a: 'https://a.example.com', b: 'https://b.example.com', c: 'https://c.example.com', d: 'https://d.example.com' }

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

/** What a site publishes: its manifest declaring the library, an entry page and the module itself. */
function routesOf (origin: string, module: Uint8Array = MODULE): Record<string, RouteSpec> {
  const declared = { assets: [MODULE_PATH.slice(1)], integrations: [{ type: 'library', id: 'add', name: 'Add', library: 'lib.add@1.0.0', module: MODULE_PATH.slice(1), hash: SHA }] }
  return {
    [`${origin}/.well-known/orivon.json`]: { body: utf8(manifestJson(declared)) },
    [`${origin}/.well-known/orivon-ddoc.json`]: { status: 404, body: new Uint8Array(0) },
    [`${origin}/index.html`]: { body: utf8(`<h1>${origin}</h1>`) },
    [`${origin}${MODULE_PATH}`]: { body: module }
  }
}

interface Profile {
  readonly appsDir: string
  readonly libraryRoot: string
  readonly store: LibraryStore
  readonly requested: string[]
  readonly fetchCounted: Fetch
  readonly storage: ReturnType<typeof nodeLoaderStorageIn>
  readonly loader: ReturnType<typeof createLoader>
  readonly pinnedModule: (origin: string) => string
}

/** A profile on disk: the sites' pinned trees, the store beside them, a loader over both and a record of every request made. */
function profile (served: Record<string, RouteSpec>, options: { readonly shared?: boolean } = {}): Profile {
  const home = mkdtempSync(join(tmpdir(), 'orivon-pin-share-'))
  roots.push(home)
  const appsDir = join(home, 'apps')
  const libraryRoot = join(home, 'libraries')
  const store = createLibraryStore({ root: libraryRoot, now: () => 1 })
  const storage = nodeLoaderStorageIn(appsDir)
  const requested: string[] = []
  const inner = stubFetch(served)
  const counting: Fetch = async (url, ...rest) => { requested.push(url); return await inner(url, ...rest) }
  const loader = createLoader({ fetch: counting, storage, now: () => 1, resolve: PUBLIC_RESOLVER, ...(options.shared === false ? {} : { libraries: store }) })
  return { appsDir, libraryRoot, store, requested, fetchCounted: counting, storage, loader, pinnedModule: (origin) => join(appsDir, originHash(origin), 'code', MODULE_PATH.slice(1)) }
}

/** The site pinned the way an Allow does it: its manifest read, its files downloaded, then installed. `kept` is whether the answer was yes before the download began. */
async function pin (loaded: Profile, origin: string, kept: boolean): Promise<void> {
  const read = await loaded.loader.readManifest(origin)
  if (read.kind !== 'app') throw new Error(`no manifest at ${origin}: ${JSON.stringify(read)}`)
  const bundle = await loaded.loader.fetchForInstall(read as FirstManifestApp, origin, undefined, kept ? AbortSignal.abort() : undefined)
  if (!bundle.ok) throw new Error(bundle.reason)
  const installed = await loaded.loader.installFetched(bundle.canonicalOrigin, bundle.manifest, bundle.tree, bundle.entries, bundle.declaration, bundle.content)
  if (installed.outcome !== 'installed') throw new Error(JSON.stringify(installed))
}

const requestsFor = (loaded: Profile, origin: string): string[] => loaded.requested.filter((url) => url === `${origin}${MODULE_PATH}`)
const inodeOf = (path: string): number => statSync(path).ino
const storeFile = (loaded: Profile): string => join(loaded.libraryRoot, `${SHA}.wasm`)

/** One handler, as the process keeps for a site: its first request makes the store keep the site's own copy, and requests are made until the one answered from the store's copy has linked the pinned file to it. */
async function serveUntilLinked (loaded: Profile, origin: string, expected: Uint8Array = MODULE): Promise<void> {
  const handler = await createAppRequestHandler(loaded.storage, origin, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, loaded.store)
  const serve = async (): Promise<void> => {
    const response = await handler(new Request(`${origin}${MODULE_PATH}`))
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(expected)
  }
  await serve()
  await vi.waitFor(async () => {
    await serve()
    expect(inodeOf(loaded.pinnedModule(origin))).toBe(inodeOf(storeFile(loaded)))
  }, { timeout: 500, interval: 20 }).catch(() => {})
  await serve()
}

const newHandler = async (loaded: Profile, origin: string): Promise<Awaited<ReturnType<typeof createAppRequestHandler>>> =>
  await createAppRequestHandler(loaded.storage, origin, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, loaded.store)

describe('a library module several sites declare is held once', () => {
  it('links the second site to the store without asking that site for the module, so both pins and the store hold one inode', async () => {
    const loaded = profile({ ...routesOf(SITES.a), ...routesOf(SITES.b) })
    await pin(loaded, SITES.a, true)
    expect(requestsFor(loaded, SITES.a)).toHaveLength(1)
    await serveUntilLinked(loaded, SITES.a)
    await vi.waitFor(() => { expect(inodeOf(loaded.pinnedModule(SITES.a))).toBe(inodeOf(storeFile(loaded))) })

    await pin(loaded, SITES.b, true)
    expect(requestsFor(loaded, SITES.b)).toHaveLength(0)
    expect(loaded.requested.filter((url) => url.endsWith(MODULE_PATH))).toHaveLength(1)
    expect(inodeOf(loaded.pinnedModule(SITES.b))).toBe(inodeOf(storeFile(loaded)))
    expect(inodeOf(loaded.pinnedModule(SITES.a))).toBe(inodeOf(loaded.pinnedModule(SITES.b)))
    expect(statSync(storeFile(loaded)).nlink).toBe(3)
    expect(readFileSync(loaded.pinnedModule(SITES.b))).toEqual(Buffer.from(MODULE))
  })

  it('still downloads the module for a site not yet answered, and links its pinned file to the store when it is pinned', async () => {
    const loaded = profile({ ...routesOf(SITES.a), ...routesOf(SITES.c) })
    expect(await loaded.store.keep(REF, SITES.a, { byteLength: MODULE.byteLength, chunks: (async function * () { yield MODULE })() })).toEqual({ ok: true, stored: true })

    await pin(loaded, SITES.c, false)
    expect(requestsFor(loaded, SITES.c)).toHaveLength(1)
    expect(inodeOf(loaded.pinnedModule(SITES.c))).toBe(inodeOf(storeFile(loaded)))
    expect(statSync(storeFile(loaded)).nlink).toBe(2)
  })

  it('links a site pinned before the store held the module when it is served, and leaves a site whose file is not the declared module alone', async () => {
    const other = Uint8Array.from([...MODULE.slice(0, 100), ...utf8('a different ending')])
    const loaded = profile({ ...routesOf(SITES.a), ...routesOf(SITES.b), ...routesOf(SITES.d, other) })
    await pin(loaded, SITES.a, false)
    await pin(loaded, SITES.b, false)
    await pin(loaded, SITES.d, false)
    expect(inodeOf(loaded.pinnedModule(SITES.a))).not.toBe(inodeOf(loaded.pinnedModule(SITES.b)))

    await serveUntilLinked(loaded, SITES.a)
    await vi.waitFor(() => { expect(inodeOf(loaded.pinnedModule(SITES.a))).toBe(inodeOf(storeFile(loaded))) })
    expect(inodeOf(loaded.pinnedModule(SITES.b))).not.toBe(inodeOf(storeFile(loaded)))

    await serveUntilLinked(loaded, SITES.b)
    await vi.waitFor(() => { expect(inodeOf(loaded.pinnedModule(SITES.b))).toBe(inodeOf(storeFile(loaded))) })

    await serveUntilLinked(loaded, SITES.d, other)
    expect(inodeOf(loaded.pinnedModule(SITES.d))).not.toBe(inodeOf(storeFile(loaded)))
    expect(readFileSync(loaded.pinnedModule(SITES.d))).toEqual(Buffer.from(other))
    expect(statSync(storeFile(loaded)).nlink).toBe(3)
  })

  it('links a site pinned before the copy was held when its handler is built, with no request made', async () => {
    const loaded = profile({ ...routesOf(SITES.a) })
    await pin(loaded, SITES.a, false)
    expect(await loaded.store.keep(REF, SITES.b, { byteLength: MODULE.byteLength, chunks: (async function * () { yield MODULE })() })).toEqual({ ok: true, stored: true })
    expect(inodeOf(loaded.pinnedModule(SITES.a))).not.toBe(inodeOf(storeFile(loaded)))

    await newHandler(loaded, SITES.a)
    expect(inodeOf(loaded.pinnedModule(SITES.a))).toBe(inodeOf(storeFile(loaded)))
  })

  it('reads a response built from the site\'s own file after the link has landed', async () => {
    const loaded = profile({ ...routesOf(SITES.a) })
    await pin(loaded, SITES.a, false)
    const handler = await newHandler(loaded, SITES.a)
    const url = `${SITES.a}${MODULE_PATH}`
    const early = await handler(new Request(url))
    await vi.waitFor(async () => {
      await handler(new Request(url))
      expect(inodeOf(loaded.pinnedModule(SITES.a))).toBe(inodeOf(storeFile(loaded)))
    }, { timeout: 2000, interval: 20 })
    expect(new Uint8Array(await early.arrayBuffer())).toEqual(MODULE)
  })

  it('asks the site for the module when the held file is not the bytes the manifest declares, and pins the site\'s own', async () => {
    const loaded = profile({ ...routesOf(SITES.b) })
    expect(await loaded.store.keep(REF, SITES.a, { byteLength: MODULE.byteLength, chunks: (async function * () { yield MODULE })() })).toEqual({ ok: true, stored: true })
    writeFileSync(storeFile(loaded), Buffer.alloc(MODULE.byteLength, 7))

    await pin(loaded, SITES.b, true)
    expect(requestsFor(loaded, SITES.b)).toHaveLength(1)
    expect(readFileSync(loaded.pinnedModule(SITES.b))).toEqual(Buffer.from(MODULE))
    expect(inodeOf(loaded.pinnedModule(SITES.b))).not.toBe(inodeOf(storeFile(loaded)))
  })

  it('asks for the module and links nothing when no store is offered, as in a private window', async () => {
    const loaded = profile({ ...routesOf(SITES.b) }, { shared: false })
    await pin(loaded, SITES.b, true)
    expect(requestsFor(loaded, SITES.b)).toHaveLength(1)
    expect(statSync(loaded.pinnedModule(SITES.b)).nlink).toBe(1)
  })

  it('does not ask a site already kept for a module the store holds when it is checked for an update, and asks one never kept', async () => {
    const loaded = profile({ ...routesOf(SITES.a), ...routesOf(SITES.b) })
    const context = { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined }
    expect(await loaded.store.keep(REF, SITES.a, { byteLength: MODULE.byteLength, chunks: (async function * () { yield MODULE })() })).toEqual({ ok: true, stored: true })

    expect((await loaded.loader.load(SITES.b, context)).outcome).toBe('installed')
    expect(requestsFor(loaded, SITES.b)).toHaveLength(1)

    expect((await loaded.loader.load(SITES.b, context)).outcome).toBe('installed')
    expect(requestsFor(loaded, SITES.b)).toHaveLength(1)
    expect(readFileSync(loaded.pinnedModule(SITES.b))).toEqual(Buffer.from(MODULE))
    expect(inodeOf(loaded.pinnedModule(SITES.b))).toBe(inodeOf(storeFile(loaded)))
  })

  it('does not ask a kept site for a module the store holds when its name moves to the same files, nor when the move is applied', async () => {
    const loaded = profile({ ...routesOf(SITES.a), ...routesOf(SITES.b) })
    const context = { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined }
    const cids = ['bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi', 'bafybeifnx3u22ngv4ygpnj32qkwzrpgizw4i7e3swp4v6am5piiih3ude4']
    let current = cids[0]!
    const named = createLoader({ fetch: loaded.fetchCounted, storage: loaded.storage, now: () => 1, resolve: PUBLIC_RESOLVER, libraries: loaded.store, updateCheckIntervalMs: 0, contentAddress: async () => ({ identity: `cid:${current}`, type: 'ipfs', via: 'content', block: 1, pointersVerified: true }) })
    expect((await named.load(SITES.b, context)).outcome).toBe('installed')
    expect(requestsFor(loaded, SITES.b)).toHaveLength(1)
    expect(await loaded.store.keep(REF, SITES.a, { byteLength: MODULE.byteLength, chunks: (async function * () { yield MODULE })() })).toEqual({ ok: true, stored: true })

    current = cids[1]!
    await named.load(SITES.b, context)
    expect(requestsFor(loaded, SITES.b)).toHaveLength(1)
    await named.applyUpdate(SITES.b, cids[1]!, context)
    expect(requestsFor(loaded, SITES.b)).toHaveLength(1)
    expect(inodeOf(loaded.pinnedModule(SITES.b))).toBe(inodeOf(storeFile(loaded)))
  })

  it('leaves the store and the other sites in place when one site is taken away, and the sites in place when the store copy is removed', async () => {
    const loaded = profile({ ...routesOf(SITES.a), ...routesOf(SITES.b) })
    await pin(loaded, SITES.a, true)
    await serveUntilLinked(loaded, SITES.a)
    await vi.waitFor(() => { expect(statSync(storeFile(loaded)).nlink).toBe(2) })
    await pin(loaded, SITES.b, true)
    expect(statSync(storeFile(loaded)).nlink).toBe(3)

    rmSync(join(loaded.appsDir, originHash(SITES.a)), { recursive: true, force: true })
    expect(statSync(storeFile(loaded)).nlink).toBe(2)
    expect(readFileSync(storeFile(loaded))).toEqual(Buffer.from(MODULE))

    expect(await loaded.store.remove(SHA)).toBe(true)
    expect(readFileSync(loaded.pinnedModule(SITES.b))).toEqual(Buffer.from(MODULE))
    expect(statSync(loaded.pinnedModule(SITES.b)).nlink).toBe(1)
  })
})
