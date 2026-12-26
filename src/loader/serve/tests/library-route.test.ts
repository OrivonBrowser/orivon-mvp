import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import type { LibraryRef } from '../../../integrations/library-ref.js'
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

/** The shared copies, held in a storage of their own; `settled` waits for a copy being stored, `hold` keeps every open of one waiting until released, and `reads` lists each range read from a copy. */
function sharedCopies (held: Record<string, Uint8Array> = {}): { source: LibrarySource, storage: MemoryStorage, kept: Array<{ ref: LibraryRef, origin: string }>, reads: Array<readonly [number, number]>, hold: () => () => void, settled: () => Promise<void> } {
  const storage = memoryStorage()
  for (const [hash, bytes] of Object.entries(held)) void storage.writeAsset(STORE, `/${hash}`, bytes)
  const kept: Array<{ ref: LibraryRef, origin: string }> = []
  const hashes = new Set(Object.keys(held))
  const pending: Array<Promise<unknown>> = []
  const reads: Array<readonly [number, number]> = []
  let gate: Promise<void> = Promise.resolve()
  const source: LibrarySource = {
    open: vi.fn(async (hash: string) => {
      await gate
      const opened = await storage.openAsset(STORE, `/${hash}`)
      if (opened === undefined) return undefined
      return { ...opened, identity: `store:${opened.identity}`, read: (start: number, end: number) => { reads.push([start, end]); return opened.read(start, end) } }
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
    markUnusable: vi.fn(async () => {})
  }
  const hold = (): (() => void) => {
    let release = (): void => {}
    gate = new Promise<void>((resolve) => { release = resolve })
    return release
  }
  return { source, storage, kept, reads, hold, settled: async () => { await Promise.all(pending) } }
}

const get = async (handler: Awaited<ReturnType<typeof createAppRequestHandler>>, path = '/lib/add.wasm'): Promise<Response> => await handler(new Request(`${ORIGIN}${path}`))
const handlerFor = async (storage: MemoryStorage, libraries?: LibrarySource): Promise<Awaited<ReturnType<typeof createAppRequestHandler>>> =>
  await createAppRequestHandler(storage, ORIGIN, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, libraries)

type Handler = Awaited<ReturnType<typeof createAppRequestHandler>>
const bytesOf = async (response: Response): Promise<Uint8Array> => new Uint8Array(await response.arrayBuffer())
const slice = (handler: Handler): Promise<Response> => handler(new Request(`${ORIGIN}/lib/add.wasm`, { headers: { range: 'bytes=4-9' } }))
const wholeFileReads = (shared: { reads: Array<readonly [number, number]> }): number => shared.reads.filter(([start, end]) => start === 0 && end === MODULE.length - 1).length

/** Asks for a slice of the module until a request is answered from the shared copy, which a read of its bytes shows. */
async function untilShared (handler: Handler, shared: { reads: Array<readonly [number, number]> }): Promise<{ status: number, body: Uint8Array }> {
  let answer: { status: number, body: Uint8Array } = { status: 0, body: new Uint8Array() }
  await vi.waitFor(async () => {
    const response = await slice(handler)
    answer = { status: response.status, body: await bytesOf(response) }
    expect(shared.reads).toContainEqual([4, 9])
  })
  return answer
}

describe('a pinned site that declares a library', () => {
  it('answers the first request from its own file without waiting on the shared copy, in the same way whether it is held or not', async () => {
    const answers: Array<{ headers: Array<[string, string]>, body: Uint8Array }> = []
    for (const held of [false, true]) {
      const shared = sharedCopies(held ? { [sha(MODULE)]: MODULE } : {})
      const release = shared.hold()
      const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
      const first = await Promise.race([get(handler), new Promise<'waited'>((resolve) => setTimeout(() => { resolve('waited') }, 200))])
      const answeredFirst = first !== 'waited'
      const readBeforeRelease = shared.reads.length
      release()
      expect(answeredFirst).toBe(true)
      expect(readBeforeRelease).toBe(0)
      if (first === 'waited') continue
      answers.push({ headers: [...first.headers.entries()], body: await bytesOf(first) })
      await vi.waitFor(() => { expect(shared.source.noteUse).toHaveBeenCalledWith(sha(MODULE), ORIGIN) })
    }
    expect(answers).toHaveLength(2)
    expect(answers[1]).toEqual(answers[0])
    expect(answers[0]?.body).toEqual(MODULE)
  })

  it('hashes the shared copy once however many requests come, Range requests included', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: MODULE })
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
    await Promise.all(Array.from({ length: 20 }, async () => await (await slice(handler)).arrayBuffer()))
    await untilShared(handler, shared)
    for (let request = 0; request < 20; request += 1) expect(new Uint8Array(await (await slice(handler)).arrayBuffer())).toEqual(MODULE.subarray(4, 10))
    expect(wholeFileReads(shared)).toBe(1)
  })

  it('serves its own file, and checks the copy again, once the shared copy is not the one that was checked', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: MODULE })
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
    await untilShared(handler, shared)
    expect(wholeFileReads(shared)).toBe(1)

    await shared.storage.writeAsset(STORE, `/${sha(MODULE)}`, OTHER)
    expect(await bytesOf(await slice(handler))).toEqual(MODULE.subarray(4, 10))
    await vi.waitFor(() => { expect(shared.source.markUnusable).toHaveBeenCalledWith(sha(MODULE), expect.stringMatching(/^store:/)) })
    expect(wholeFileReads(shared)).toBeGreaterThan(1)
  })

  it('serves its own file when a copy it checked has been removed from the store since', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: MODULE })
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
    await untilShared(handler, shared)
    shared.source.open = async () => undefined
    const response = await slice(handler)
    expect(response.status).toBe(206)
    expect(await bytesOf(response)).toEqual(MODULE.subarray(4, 10))
  })

  it('goes on from the site\'s own linked file when the copy is taken out of the store while a response is open', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: MODULE })
    const site = await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE)))
    const handler = await handlerFor(site, shared.source)
    await untilShared(handler, shared)
    const linkedAs = (await shared.source.open(sha(MODULE)))?.identity as string
    const open = await slice(handler)
    shared.source.open = async () => undefined
    // The site's file is a link to the copy, so it is the same file on disk.
    const own = site.openAsset
    site.openAsset = async (origin, path) => { const file = await own(origin, path); return file === undefined ? undefined : { ...file, identity: linkedAs } }
    expect(await bytesOf(open)).toEqual(MODULE.subarray(4, 10))
  })

  it('serves its own file when no copy is held, keeps it, and serves the shared copy once it is held, with the same bytes and headers', async () => {
    const shared = sharedCopies()
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)

    const absent = await get(handler)
    expect(absent.status).toBe(200)
    expect(new Uint8Array(await absent.arrayBuffer())).toEqual(MODULE)
    await shared.settled()
    expect(shared.kept).toEqual([{ ref: { id: 'lib.add', version: '1.0.0', sha256: sha(MODULE) }, origin: ORIGIN }])

    let present = await get(handler)
    await vi.waitFor(async () => {
      present = await get(handler)
      expect(shared.source.noteUse).toHaveBeenCalled()
    })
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
    const answer = await untilShared(handler, shared)
    expect(answer.status).toBe(206)
    expect(answer.body).toEqual(MODULE.subarray(4, 10))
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

  it('does not serve a shared copy whose bytes no longer hash to the declared hash, and has it marked unusable, never removed', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: OTHER })
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
    const response = await get(handler)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(MODULE)
    await vi.waitFor(() => { expect(shared.source.markUnusable).toHaveBeenCalledWith(sha(MODULE), expect.stringMatching(/^store:/)) })
    await shared.settled()
    expect(shared.kept).toEqual([{ ref: { id: 'lib.add', version: '1.0.0', sha256: sha(MODULE) }, origin: ORIGIN }])
  })

  it('removes nothing and marks nothing when the shared copy cannot be read to the end, and serves its own file', async () => {
    const shared = sharedCopies({ [sha(MODULE)]: MODULE })
    const open = shared.source.open
    shared.source.open = vi.fn(async (hash: string) => {
      const opened = await open(hash)
      if (opened === undefined) return undefined
      return { ...opened, read: () => (async function * () { throw new Error('the disk would not be read') })() }
    })
    const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
    for (let request = 0; request < 3; request += 1) {
      const response = await get(handler)
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(MODULE)
    }
    await vi.waitFor(() => { expect(shared.source.open).toHaveBeenCalled() })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(shared.source.markUnusable).not.toHaveBeenCalled()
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

    it('links the pinned file when the handler is built, before any response, if the copy is already held', async () => {
      const { linked, handler } = await linking({ '/lib/add.wasm': MODULE }, { [sha(MODULE)]: MODULE })
      expect(linked).toHaveBeenCalledTimes(1)
      await get(handler)
      await get(handler)
      expect(linked).toHaveBeenCalledTimes(1)
      expect(linked).toHaveBeenCalledWith(ORIGIN, '/lib/add.wasm', `/store/${sha(MODULE)}`, expect.any(String))
    })

    it('links the pinned file at the next load after the store has taken the site\'s own copy, and a body built before still reads', async () => {
      const { linked, handler, shared } = await linking({ '/lib/add.wasm': MODULE }, {})
      const first = await get(handler)
      await shared.settled()
      expect(linked).not.toHaveBeenCalled()
      expect(new Uint8Array(await first.arrayBuffer())).toEqual(MODULE)
      await vi.waitFor(async () => {
        await get(handler)
        expect(linked).toHaveBeenCalledTimes(1)
      })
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

describe('a copy the store will not keep', () => {
  it('says in the log why, and serves the site\'s own file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const shared = sharedCopies()
      shared.source.keep = vi.fn(async () => ({ ok: false, reason: 'blocked' }))
      const handler = await handlerFor(await siteWith({ '/lib/add.wasm': MODULE }, declaring(sha(MODULE))), shared.source)
      expect(new Uint8Array(await (await get(handler)).arrayBuffer())).toEqual(MODULE)
      await vi.waitFor(() => { expect(warn).toHaveBeenCalledWith('[libraries] lib.add@1.0.0 was not kept: blocked') })
    } finally {
      warn.mockRestore()
    }
  })
})
