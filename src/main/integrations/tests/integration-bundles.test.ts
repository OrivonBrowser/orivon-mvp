import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appRootDirectoryName, createLoader } from '../../../loader/index.js'
import type { FirstManifestApp, Loader } from '../../../loader/index.js'
import { nodeLoaderStorage } from '../../../loader/cache/node-storage.js'
import { DDOC_PATH } from '../../../loader/ddoc-declaration.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from '../../../loader/tests/test-helpers.js'
import type { RouteSpec } from '../../../loader/tests/test-helpers.js'
import { createIntegrationBundles } from '../integration-bundles.js'
import type { FetchedBundle } from '../integration-bundles.js'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
const profile = (): string => { const folder = mkdtempSync(join(tmpdir(), 'bundles-')); folders.push(folder); return folder }

const routes = (version = '1.0.0', module = '{"v":1}'): Record<string, RouteSpec> => ({
  [MANIFEST_URL]: { body: utf8(manifestJson({ version, assets: ['std/module.json', 'panel.html'] })) },
  [`${ORIGIN}/index.html`]: { body: utf8('<!doctype html>') },
  [`${ORIGIN}/std/module.json`]: { body: utf8(module) },
  [`${ORIGIN}/panel.html`]: { body: utf8('<p>panel</p>') },
  [`${ORIGIN}${DDOC_PATH}`]: { status: 404, body: utf8('') }
})

async function setup (site = routes(), named: ReadonlySet<string> = new Set()) {
  const userData = profile()
  const fetch = stubFetch(site)
  const bundles = createIntegrationBundles({ userData, fetch, resolve: PUBLIC_RESOLVER, now: () => 5, named: () => named })
  const reader: Loader = createLoader({ fetch, storage: memoryStorage(), now: () => 5, resolve: PUBLIC_RESOLVER })
  const read = await reader.readManifest(ORIGIN)
  if (read.kind !== 'app') throw new Error('expected an app')
  return { userData, bundles, read: read satisfies FirstManifestApp }
}

async function fetched (bundles: ReturnType<typeof createIntegrationBundles>, read: FirstManifestApp): Promise<FetchedBundle> {
  const result = await bundles.stage(read, ORIGIN)
  if (!result.ok) throw new Error(result.reason)
  return result
}

const text = (bytes: Uint8Array | undefined): string | undefined => bytes === undefined ? undefined : new TextDecoder().decode(bytes)

describe('the integration bundle of an offering site', () => {
  it('is fetched and read before anything is pinned', async () => {
    const { userData, bundles, read } = await setup()
    const bundle = await fetched(bundles, read)
    expect(text(await bundles.readFetched(bundle, 'std/module.json', 1024))).toBe('{"v":1}')
    expect(await bundles.readFetched(bundle, 'missing.json', 1024)).toBeUndefined()
    expect(await bundles.readFetched(bundle, 'std/module.json', 3)).toBeUndefined()
    expect(await bundles.readFetched(bundle, '../escape.json', 1024)).toBeUndefined()
    expect([bundles.hasFetched(bundle, 'std/module.json'), bundles.hasFetched(bundle, 'missing.json'), bundles.hasFetched(bundle, '../escape.json')]).toEqual([true, false, false])
    expect(await bundles.pinnedHash(ORIGIN)).toBeUndefined()
    expect(existsSync(join(userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN), 'pin.json'))).toBe(false)
    await bundle.discard()
  })

  it('is pinned in the integrations\' store, never in the site\'s own apps folder', async () => {
    const { userData, bundles, read } = await setup()
    const bundle = await fetched(bundles, read)
    const pinned = await bundles.pin(bundle)
    expect(pinned).toEqual({ ok: true, bundleHash: bundle.tree.root })
    expect(await bundles.pinnedHash(ORIGIN)).toBe(bundle.tree.root)
    expect(existsSync(join(userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN), 'pin.json'))).toBe(true)
    expect(existsSync(join(userData, 'apps'))).toBe(false)
    expect(text(await bundles.readFile(ORIGIN, 'std/module.json'))).toBe('{"v":1}')
    expect(text(await bundles.readFile(ORIGIN, 'panel.html'))).toBe('<p>panel</p>')
    expect(await bundles.readFile(ORIGIN, 'nothing.html')).toBeUndefined()
  })

  it('reads a file under a cap without reading one over it, and says nothing of one that is not there', async () => {
    const { bundles, read } = await setup()
    await bundles.pin(await fetched(bundles, read))
    expect(text(await bundles.readFile(ORIGIN, 'panel.html', 12))).toBe('<p>panel</p>')
    expect(await bundles.readFile(ORIGIN, 'panel.html', 11)).toBeUndefined()
    expect(await bundles.readFile(ORIGIN, 'nothing.html', 100)).toBeUndefined()
  })

  it('serves its files from a storage of its own, which the site\'s apps never list', async () => {
    const { userData, bundles, read } = await setup()
    await bundles.pin(await fetched(bundles, read))
    expect(await bundles.bundleStorageFor(ORIGIN).listPinnedOrigins()).toEqual([ORIGIN])
    expect(await nodeLoaderStorage(userData).listPinnedOrigins()).toEqual([])
  })

  it('is untouched by the site\'s own pin: an update or a Delete of apps/<hash> neither moves nor breaks it', async () => {
    const { userData, bundles, read } = await setup()
    const bundle = await fetched(bundles, read)
    await bundles.pin(bundle)
    const apps = nodeLoaderStorage(userData)
    const own = createLoader({ fetch: stubFetch(routes('2.0.0', '{"v":2}')), storage: apps, now: () => 9, resolve: PUBLIC_RESOLVER })
    const ownRead = await own.readManifest(ORIGIN)
    if (ownRead.kind !== 'app') throw new Error('expected an app')
    const ownBundle = await own.fetchForInstall(ownRead, ORIGIN)
    if (!ownBundle.ok) throw new Error(ownBundle.reason)
    await own.installFetched(ownBundle.canonicalOrigin, ownBundle.manifest, ownBundle.tree, ownBundle.entries, ownBundle.declaration, ownBundle.content)
    expect(await apps.listPinnedOrigins()).toEqual([ORIGIN])
    expect(await bundles.pinnedHash(ORIGIN)).toBe(bundle.tree.root)
    expect(text(await bundles.readFile(ORIGIN, 'std/module.json'))).toBe('{"v":1}')
    rmSync(join(userData, 'apps', appRootDirectoryName(ORIGIN)), { recursive: true, force: true })
    expect(await bundles.pinnedHash(ORIGIN)).toBe(bundle.tree.root)
    expect(text(await bundles.readFile(ORIGIN, 'std/module.json'))).toBe('{"v":1}')
  })

  it('is released on its own: nothing is left of it, and a second release is not an error', async () => {
    const { userData, bundles, read } = await setup()
    await bundles.pin(await fetched(bundles, read))
    await bundles.release(ORIGIN)
    expect(existsSync(join(userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN)))).toBe(false)
    expect(await bundles.pinnedHash(ORIGIN)).toBeUndefined()
    expect(await bundles.readFile(ORIGIN, 'std/module.json')).toBeUndefined()
    await expect(bundles.release(ORIGIN)).resolves.toBeUndefined()
  })

  it('holds files from the pin until the release, and still does when the pin cannot be read', async () => {
    const { userData, bundles, read } = await setup()
    expect(await bundles.holdsFiles(ORIGIN)).toBe(false)
    await bundles.pin(await fetched(bundles, read))
    expect(await bundles.holdsFiles(ORIGIN)).toBe(true)
    writeFileSync(join(userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN), 'pin.json'), '{ not json')
    expect(await bundles.pinnedHash(ORIGIN)).toBeUndefined()
    expect(await bundles.holdsFiles(ORIGIN)).toBe(true)
    await bundles.release(ORIGIN)
    expect(await bundles.holdsFiles(ORIGIN)).toBe(false)
  })

  it('keeps its bundles in a root of its own, apart from the installed ones: pinning and releasing in one never touch the other', async () => {
    const { userData, bundles, read } = await setup()
    await bundles.pin(await fetched(bundles, read))
    const root = join(userData, 'integrations', 'on-the-fly-bundles')
    const apart = createIntegrationBundles({ userData, root, fetch: stubFetch(routes()), resolve: PUBLIC_RESOLVER, now: () => 6, named: () => new Set() })
    expect(await apart.pinnedHash(ORIGIN)).toBeUndefined()
    await apart.pin(await fetched(apart, read))
    expect(existsSync(join(root, appRootDirectoryName(ORIGIN)))).toBe(true)
    await apart.release(ORIGIN)
    expect(existsSync(join(root, appRootDirectoryName(ORIGIN)))).toBe(false)
    expect(await bundles.pinnedHash(ORIGIN)).toBeDefined()
    expect(existsSync(join(userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN)))).toBe(true)
  })

  it('holds one bundle for an origin: pinning a newer one replaces it', async () => {
    const { userData, bundles, read } = await setup()
    const first = await fetched(bundles, read)
    await bundles.pin(first)
    const fetch = stubFetch(routes('2.0.0', '{"v":2}'))
    const next = createIntegrationBundles({ userData, fetch, resolve: PUBLIC_RESOLVER, now: () => 6, named: () => new Set() })
    const reader = createLoader({ fetch, storage: memoryStorage(), now: () => 6, resolve: PUBLIC_RESOLVER })
    const nextRead = await reader.readManifest(ORIGIN)
    if (nextRead.kind !== 'app') throw new Error('expected an app')
    const second = await fetched(next, nextRead)
    expect(second.tree.root).not.toBe(first.tree.root)
    await next.pin(second)
    expect(await next.pinnedHash(ORIGIN)).toBe(second.tree.root)
    expect(text(await next.readFile(ORIGIN, 'std/module.json'))).toBe('{"v":2}')
  })

  it('refuses a download that fails, and says why', async () => {
    const { bundles, read } = await setup({ ...routes(), [`${ORIGIN}/panel.html`]: { status: 500, body: utf8('') } })
    const result = await bundles.stage(read, ORIGIN)
    expect(result.ok).toBe(false)
  })
})

describe('the earlier files of an origin\'s bundle', () => {
  const second = routes('2.0.0', '{"v":2}')
  const third = routes('3.0.0', '{"v":3}')

  /** The store, as another version of the site is pinned over it: the same profile, another network. */
  function storeOf (userData: string, site: Record<string, RouteSpec>, named: ReadonlySet<string>) {
    const fetch = stubFetch(site)
    return createIntegrationBundles({ userData, fetch, resolve: PUBLIC_RESOLVER, now: () => 6, named: () => named })
  }

  async function pinned (userData: string, site: Record<string, RouteSpec>, named: ReadonlySet<string>): Promise<{ store: ReturnType<typeof storeOf>, hash: string }> {
    const store = storeOf(userData, site, named)
    const reader = createLoader({ fetch: stubFetch(site), storage: memoryStorage(), now: () => 6, resolve: PUBLIC_RESOLVER })
    const read = await reader.readManifest(ORIGIN)
    if (read.kind !== 'app') throw new Error('expected an app')
    const bundle = await fetched(store, read)
    const result = await store.pin(bundle)
    if (!result.ok) throw new Error(result.reason)
    return { store, hash: result.bundleHash }
  }

  const keptFolder = (userData: string): string => join(userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN), 'kept')

  it('stay on disk when a newer bundle is pinned while a record names them, and can be pinned again', async () => {
    const named = new Set<string>()
    const { userData, bundles, read } = await setup(routes(), named)
    const first = await fetched(bundles, read)
    await bundles.pin(first)
    named.add(first.tree.root)
    const { store, hash } = await pinned(userData, second, named)
    expect(hash).not.toBe(first.tree.root)
    expect(text(await store.readFile(ORIGIN, 'std/module.json'))).toBe('{"v":2}')
    expect(await store.restore(ORIGIN, first.tree.root)).toBe(true)
    expect(await store.pinnedHash(ORIGIN)).toBe(first.tree.root)
    expect(text(await store.readFile(ORIGIN, 'std/module.json'))).toBe('{"v":1}')
    expect(existsSync(keptFolder(userData))).toBe(false)
  })

  it('are not kept when no record names them', async () => {
    const { userData, bundles, read } = await setup()
    const first = await fetched(bundles, read)
    await bundles.pin(first)
    const { store } = await pinned(userData, second, new Set())
    expect(existsSync(keptFolder(userData))).toBe(false)
    expect(await store.restore(ORIGIN, first.tree.root)).toBe(false)
    expect(text(await store.readFile(ORIGIN, 'std/module.json'))).toBe('{"v":2}')
  })

  it('go once no record names them', async () => {
    const named = new Set<string>()
    const { userData, bundles, read } = await setup(routes(), named)
    const first = await fetched(bundles, read)
    await bundles.pin(first)
    named.add(first.tree.root)
    const { store, hash } = await pinned(userData, second, named)
    expect(existsSync(keptFolder(userData))).toBe(true)
    named.clear()
    named.add(hash)
    await store.prune(ORIGIN)
    expect(existsSync(keptFolder(userData))).toBe(false)
    expect(await store.restore(ORIGIN, first.tree.root)).toBe(false)
  })

  it('are cleared by the next pin when the records have moved on', async () => {
    const named = new Set<string>()
    const { userData, bundles, read } = await setup(routes(), named)
    const first = await fetched(bundles, read)
    await bundles.pin(first)
    named.add(first.tree.root)
    const { hash: middle } = await pinned(userData, second, named)
    named.clear()
    named.add(middle)
    const { store, hash } = await pinned(userData, third, named)
    expect(hash).not.toBe(middle)
    expect(await store.restore(ORIGIN, first.tree.root)).toBe(false)
    expect(await store.restore(ORIGIN, middle)).toBe(true)
  })

  it('are put back at the start when the records name them and another bundle is pinned', async () => {
    const named = new Set<string>()
    const { userData, bundles, read } = await setup(routes(), named)
    const first = await fetched(bundles, read)
    await bundles.pin(first)
    named.add(first.tree.root)
    const { store } = await pinned(userData, second, named)
    await store.settle(ORIGIN)
    expect(await store.pinnedHash(ORIGIN)).toBe(first.tree.root)
    expect(text(await store.readFile(ORIGIN, 'std/module.json'))).toBe('{"v":1}')
  })

  it('are dropped at the start when the records name the pinned bundle', async () => {
    const named = new Set<string>()
    const { userData, bundles, read } = await setup(routes(), named)
    const first = await fetched(bundles, read)
    await bundles.pin(first)
    named.add(first.tree.root)
    const { store, hash } = await pinned(userData, second, named)
    named.clear()
    named.add(hash)
    await store.settle(ORIGIN)
    expect(await store.pinnedHash(ORIGIN)).toBe(hash)
    expect(existsSync(keptFolder(userData))).toBe(false)
  })

  it('go with the bundle when it is released', async () => {
    const named = new Set<string>()
    const { userData, bundles, read } = await setup(routes(), named)
    const first = await fetched(bundles, read)
    await bundles.pin(first)
    named.add(first.tree.root)
    const { store } = await pinned(userData, second, named)
    await store.release(ORIGIN)
    expect(existsSync(join(userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN)))).toBe(false)
  })

  it('of the installed store are not cleared, kept or put back by a store with a root of its own', async () => {
    const named = new Set<string>()
    const { userData, bundles, read } = await setup(routes(), named)
    const first = await fetched(bundles, read)
    await bundles.pin(first)
    named.add(first.tree.root)
    const { store, hash } = await pinned(userData, second, named)
    expect(existsSync(keptFolder(userData))).toBe(true)

    const root = join(userData, 'integrations', 'on-the-fly-bundles')
    const apart = createIntegrationBundles({ userData, root, fetch: stubFetch(third), resolve: PUBLIC_RESOLVER, now: () => 7, named: () => new Set() })
    const reader = createLoader({ fetch: stubFetch(third), storage: memoryStorage(), now: () => 7, resolve: PUBLIC_RESOLVER })
    const thirdRead = await reader.readManifest(ORIGIN)
    if (thirdRead.kind !== 'app') throw new Error('expected an app')
    await apart.pin(await fetched(apart, thirdRead))
    await apart.settle(ORIGIN)
    await apart.prune(ORIGIN)

    expect(existsSync(join(root, appRootDirectoryName(ORIGIN), 'kept'))).toBe(false)
    expect(existsSync(keptFolder(userData))).toBe(true)
    expect(await store.pinnedHash(ORIGIN)).toBe(hash)
    expect(await store.restore(ORIGIN, first.tree.root)).toBe(true)
  })
})
