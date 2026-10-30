import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import type { LibraryRef } from '../../../libraries/library-ref.js'
import { manifestJson, memoryStorage, ORIGIN, utf8 } from '../../tests/test-helpers.js'
import type { MemoryStorage } from '../../tests/test-helpers.js'
import { createAppRequestHandler } from '../serve.js'
import type { LibrarySource } from '../library-route.js'

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const MAGIC = '\0asm'
const MODULE = utf8(MAGIC + '(a module of some length, as the site ships it)'.padEnd(200, '.'))
const OTHER = utf8(MAGIC + '(a different module, which another site shipped)'.padEnd(200, '.'))
const STORE = 'https://store.invalid'

const declaring = (hash: string, module = 'lib/add.wasm'): Record<string, unknown> => ({
  assets: [module],
  integrations: [{ type: 'library', id: 'add', name: 'Add', library: 'lib.add@1.0.0', module, hash }]
})

async function siteWith (files: Record<string, Uint8Array>, overrides: Record<string, unknown>): Promise<MemoryStorage> {
  const entries = [
    { path: '/.well-known/orivon.json', content: utf8(manifestJson(overrides)) },
    { path: '/index.html', content: utf8('<h1>site</h1>') },
    ...Object.entries(files).map(([path, content]) => ({ path, content }))
  ]
  const tree = await bundleTree(entries)
  const storage = memoryStorage()
  for (const entry of entries) await storage.writeAsset(ORIGIN, entry.path, entry.content)
  await storage.writePin(ORIGIN, fromBundleTree(ORIGIN, tree.root, tree.assets, '1.0.0', 0))
  return storage
}

/** The shared copies, held in a storage of their own; `keeps` waits for a copy being stored. */
function sharedCopies (held: Record<string, Uint8Array> = {}): { source: LibrarySource, storage: MemoryStorage, kept: Array<{ ref: LibraryRef, origin: string }>, settled: () => Promise<void> } {
  const storage = memoryStorage()
  for (const [hash, bytes] of Object.entries(held)) void storage.writeAsset(STORE, `/${hash}`, bytes)
  const kept: Array<{ ref: LibraryRef, origin: string }> = []
  const hashes = new Set(Object.keys(held))
  const pending: Array<Promise<unknown>> = []
  const source: LibrarySource = {
    open: vi.fn(async (hash: string) => {
      const opened = await storage.openAsset(STORE, `/${hash}`)
      return opened === undefined ? undefined : { ...opened, identity: `store:${opened.identity}` }
    }),
    keep: vi.fn(async (ref: LibraryRef, origin: string, from: { byteLength: number, chunks: AsyncIterable<Uint8Array> }) => {
      const work = (async () => {
        const parts: Uint8Array[] = []
        for await (const part of from.chunks) parts.push(part)
        const bytes = Buffer.concat(parts)
        if (sha(bytes) !== ref.sha256) return { ok: false, reason: 'hash-mismatch' }
        await storage.writeAsset(STORE, `/${ref.sha256}`, bytes)
        hashes.add(ref.sha256)
        kept.push({ ref, origin })
        return { ok: true, stored: true }
      })()
      pending.push(work)
      return await work
    }),
    pathOf: (hash: string) => hashes.has(hash) ? `/store/${hash}` : undefined,
    noteUse: vi.fn(async () => {}),
    remove: vi.fn(async () => true)
  }
  return { source, storage, kept, settled: async () => { await Promise.all(pending) } }
}

const get = async (handler: Awaited<ReturnType<typeof createAppRequestHandler>>, path = '/lib/add.wasm'): Promise<Response> => await handler(new Request(`${ORIGIN}${path}`))
const handlerFor = async (storage: MemoryStorage, libraries?: LibrarySource): Promise<Awaited<ReturnType<typeof createAppRequestHandler>>> =>
  await createAppRequestHandler(storage, ORIGIN, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, libraries)

describe('a pinned site that declares a library', () => {
  it('serves its own file when no copy is held, keeps it, and serves the shared copy from the next request on, with the same bytes and headers', async () => {
    const shared = sharedCopies()
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)

    const absent = await get(handler)
    expect(absent.status).toBe(200)
    expect(new Uint8Array(await absent.arrayBuffer())).toEqual(MODULE)
    await shared.settled()
    expect(shared.kept).toEqual([{ ref: { id: 'lib.add', version: '1.0.0', sha256: sha(MODULE) }, origin: ORIGIN }])

    const present = await get(handler)
    expect(present.status).toBe(200)
    expect(new Uint8Array(await present.arrayBuffer())).toEqual(MODULE)
    expect(present.headers.get('content-type')).toBe(absent.headers.get('content-type'))
    expect(present.headers.get('content-length')).toBe(absent.headers.get('content-length'))
    expect(present.headers.get('content-security-policy')).toBe(absent.headers.get('content-security-policy'))
    expect(shared.source.noteUse).toHaveBeenCalledWith(sha(MODULE), ORIGIN)
  })

  it('is served the copy a first site kept, and answers a Range request from it', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: MODULE })
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
    const response = await handler(new Request(`${ORIGIN}/lib/add.wasm`, { headers: { range: 'bytes=4-9' } }))
    expect(response.status).toBe(206)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(MODULE.subarray(4, 10))
    expect(shared.source.keep).not.toHaveBeenCalled()
  })

  it('checks its own file against the declared hash first, in the same way whether the copy is held or not', async () => {
    const absent = sharedCopies()
    const held = sharedCopies({ [sha(MODULE)]: MODULE })
    for (const shared of [absent, held]) {
      const storage = await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE)))
      const opened = vi.spyOn(storage, 'openAsset')
      await get(await handlerFor(storage, shared.source))
      expect(opened.mock.calls.map(([, path]) => path)).toContain('/lib/add.wasm')
    }
  })

  it('never serves a copy for a hash its own file does not have: a site cannot learn which libraries are held by declaring one it does not ship', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: MODULE })
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': OTHER }, declaring(sha(MODULE))), shared.source)
    const response = await get(handler)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(OTHER)
    expect(shared.source.open).not.toHaveBeenCalled()
    expect(shared.source.keep).not.toHaveBeenCalled()
    expect(shared.source.noteUse).not.toHaveBeenCalled()
  })

  it('serves its own file and keeps nothing without a store, as a private session does', async () => {
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))))
    const response = await get(handler)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(MODULE)
  })

  it('leaves every other file alone, without asking the store', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: MODULE })
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE, '/other.wasm': OTHER }, declaring(sha(MODULE))), shared.source)
    const response = await get(handler, '/other.wasm')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(OTHER)
    const page = await get(handler, '/')
    expect(await page.text()).toBe('<h1>site</h1>')
    expect(shared.source.open).not.toHaveBeenCalled()
  })

  it('does not serve a shared copy whose bytes no longer hash to the declared hash, and has it removed', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: OTHER })
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
    const response = await get(handler)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(MODULE)
    expect(shared.source.remove).toHaveBeenCalledWith(sha(MODULE))
    expect(shared.source.noteUse).not.toHaveBeenCalled()
  })

  it('serves a declared file that is not a .wasm path as pinned, and never asks the store', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: MODULE })
    const video = utf8('a video, not a library'.padEnd(200, '.'))
    const handler = await handlerFor(await siteWith({ '/lib/clip.mp4': video }, declaring(sha(video), 'lib/clip.mp4')), shared.source)
    const response = await get(handler, '/lib/clip.mp4')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(video)
    expect(shared.source.open).not.toHaveBeenCalled()
    expect(shared.source.keep).not.toHaveBeenCalled()
  })

  it('serves its own file when the store fails to open the copy', async () => {
    const shared = sharedCopies()
    shared.source.open = async () => { throw new Error('the disk is gone') }
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
    const response = await get(handler)
    expect(response.status).toBe(200)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(MODULE)
  })

  describe('linking the pinned file to the shared copy', () => {
    const linking = async (files: Record<string, Uint8Array>, held: Record<string, Uint8Array>): Promise<{ linked: ReturnType<typeof vi.fn>, handler: Awaited<ReturnType<typeof handlerFor>>, shared: ReturnType<typeof sharedCopies> }> => {
      const storage = await siteWith(files, declaring(sha(MODULE)))
      const linked = vi.fn(async () => true)
      storage.linkAsset = linked
      const shared = sharedCopies(held)
      return { linked, handler: await handlerFor(storage, shared.source), shared }
    }

    it('links the pinned file once the store holds the copy, when the copy was already held', async () => {
      const { linked, handler } = await linking({ '/lib/add.wasm': MODULE }, { [sha(MODULE)]: MODULE })
      await get(handler)
      await get(handler)
      await vi.waitFor(() => { expect(linked).toHaveBeenCalledTimes(1) })
      expect(linked).toHaveBeenCalledWith(ORIGIN, '/lib/add.wasm', `/store/${sha(MODULE)}`, expect.any(String))
    })

    it('links the pinned file at the next load after the store has taken the site\'s own copy, and a body built before still reads', async () => {
      const { linked, handler, shared } = await linking({ '/lib/add.wasm': MODULE }, {})
      const first = await get(handler)
      await shared.settled()
      expect(linked).not.toHaveBeenCalled()
      expect(new Uint8Array(await first.arrayBuffer())).toEqual(MODULE)
      await get(handler)
      await vi.waitFor(() => { expect(linked).toHaveBeenCalledTimes(1) })
    })

    it('links nothing for a file that is not the declared module, nor when the store holds no copy', async () => {
      const other = await linking({ '/lib/add.wasm': OTHER }, { [sha(MODULE)]: MODULE })
      await get(other.handler)
      const absent = await linking({ '/lib/add.wasm': MODULE }, {})
      absent.shared.source.keep = vi.fn(async () => ({ ok: false, reason: 'failed' }))
      await get(absent.handler)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(other.linked).not.toHaveBeenCalled()
      expect(absent.linked).not.toHaveBeenCalled()
    })

    it('serves the page whether or not the link could be made', async () => {
      const { linked, handler } = await linking({ '/lib/add.wasm': MODULE }, { [sha(MODULE)]: MODULE })
      linked.mockRejectedValue(new Error('the volume refuses links'))
      for (let request = 0; request < 2; request += 1) expect(new Uint8Array(await (await get(handler)).arrayBuffer())).toEqual(MODULE)
    })
  })
})
