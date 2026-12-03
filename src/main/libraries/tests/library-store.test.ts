import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LibraryRef } from '../../../integrations/library-ref.js'
import { createLibraryStore, MAX_LIBRARIES } from '../library-store.js'
import type { ByteSource, LibraryStore } from '../library-store.js'

const MAGIC = new Uint8Array([0x00, 0x61, 0x73, 0x6d])
const bytesOf = (text: string): Uint8Array => Uint8Array.from([...MAGIC, ...new TextEncoder().encode(text)])
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const refOf = (bytes: Uint8Array, name = 'sqlite3'): LibraryRef => ({ id: `lib.${name}`, version: '3.46.0', sha256: sha(bytes) })
const sourceOf = (bytes: Uint8Array, chunk = 3): ByteSource => ({
  byteLength: bytes.byteLength,
  chunks: (async function * () { for (let at = 0; at < bytes.byteLength; at += chunk) yield bytes.subarray(at, at + chunk) })()
})
const A = 'https://a.example'
const B = 'https://b.example'

function fresh (clock = { now: 1_000 }): { readonly root: string, readonly store: LibraryStore, readonly clock: { now: number } } {
  const root = join(mkdtempSync(join(tmpdir(), 'orivon-libraries-')), 'libraries')
  return { root, store: createLibraryStore({ root, now: () => clock.now, named: () => ({ hashes: new Set(), blind: false }) }), clock }
}

async function readAll (store: LibraryStore, sha256: string): Promise<Uint8Array | undefined> {
  const opened = await store.open(sha256)
  if (opened === undefined) return undefined
  try {
    const parts: Uint8Array[] = []
    for await (const part of opened.read(0, opened.byteLength - 1)) parts.push(part)
    return Buffer.concat(parts)
  } finally {
    await opened.close()
  }
}

describe('the file of a held copy', () => {
  it('names the file while the copy is held whole, and nothing once it is removed, absent or not the size recorded', async () => {
    const { root, store } = fresh()
    const bytes = bytesOf('a pure module, of some length')
    expect(store.pathOf(sha(bytes))).toBeUndefined()
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    expect(store.pathOf(sha(bytes))).toBe(join(root, `${sha(bytes)}.wasm`))
    writeFileSync(join(root, `${sha(bytes)}.wasm`), bytes.subarray(0, 6))
    expect(store.pathOf(sha(bytes))).toBeUndefined()
    writeFileSync(join(root, `${sha(bytes)}.wasm`), bytes)
    expect(store.pathOf(sha(bytes))).toBeDefined()
    await store.remove(sha(bytes))
    expect(store.pathOf(sha(bytes))).toBeUndefined()
  })
})

describe('keeping a library by its hash', () => {
  it('stores bytes that hash to the declared hash, as <sha256>.wasm, and serves them back whole', async () => {
    const { root, store } = fresh()
    const bytes = bytesOf('a pure module, of some length')
    const kept = await store.keep(refOf(bytes), A, sourceOf(bytes))
    expect(kept).toEqual({ ok: true, stored: true })
    expect(readFileSync(join(root, `${sha(bytes)}.wasm`))).toEqual(Buffer.from(bytes))
    expect(await readAll(store, sha(bytes))).toEqual(Buffer.from(bytes))
  })

  it('refuses bytes that do not hash to the declared hash, and keeps nothing', async () => {
    const { root, store } = fresh()
    const declared = refOf(bytesOf('the module the site declared'))
    const kept = await store.keep(declared, A, sourceOf(bytesOf('another module entirely')))
    expect(kept).toEqual({ ok: false, reason: 'hash-mismatch' })
    expect(existsSync(join(root, `${declared.sha256}.wasm`))).toBe(false)
    expect(await store.open(declared.sha256)).toBeUndefined()
    expect(store.list()).toEqual([])
    expect(readdirSync(root).filter((name) => name.endsWith('.wasm') || name.endsWith('.tmp'))).toEqual([])
  })

  it('refuses a source that is longer than it said, and one over the size a library may have', async () => {
    const { store } = fresh()
    const bytes = bytesOf('twelve bytes')
    expect(await store.keep(refOf(bytes), A, { byteLength: 4, chunks: sourceOf(bytes).chunks })).toEqual({ ok: false, reason: 'hash-mismatch' })
    expect(await store.keep(refOf(bytes), A, { byteLength: 1 << 30, chunks: sourceOf(bytes).chunks })).toEqual({ ok: false, reason: 'too-large' })
  })

  it('keeps one copy for two sites, names it for the first, and counts both as using it', async () => {
    const { root, store, clock } = fresh()
    const bytes = bytesOf('shared by two')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    clock.now = 5_000
    const second = await store.keep({ ...refOf(bytes), id: 'lib.other-name' }, B, sourceOf(bytes))
    expect(second).toEqual({ ok: true, stored: false })
    expect(readdirSync(root).filter((name) => name.endsWith('.wasm'))).toEqual([`${sha(bytes)}.wasm`])
    expect(store.list()).toEqual([{ id: 'lib.sqlite3', version: '3.46.0', sha256: sha(bytes), bytes: bytes.byteLength, firstFetchMs: 1_000, usedBy: [A, B] }])
  })

  it('notes a use of a copy it holds, once per site, and ignores one it does not hold', async () => {
    const { store } = fresh()
    const bytes = bytesOf('used')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    await store.noteUse(sha(bytes), B)
    await store.noteUse(sha(bytes), B)
    await store.noteUse('cd'.repeat(32), B)
    expect(store.list().map((row) => row.usedBy)).toEqual([[A, B]])
  })

  it('stops keeping new copies at the number it allows, and still serves the ones it has', async () => {
    const { store } = fresh()
    for (let n = 0; n < MAX_LIBRARIES; n += 1) {
      const bytes = bytesOf(`module ${String(n)}`)
      expect(await store.keep(refOf(bytes, `m${String(n)}`), A, sourceOf(bytes))).toEqual({ ok: true, stored: true })
    }
    const one = bytesOf('one too many')
    expect(await store.keep(refOf(one), A, sourceOf(one))).toEqual({ ok: false, reason: 'store-full' })
    expect(await store.open(sha(bytesOf('module 0')))).toBeDefined()
  }, 60_000)
})

describe('what a restart finds', () => {
  it('reads the index back, with what the store held', async () => {
    const { root, store } = fresh()
    const bytes = bytesOf('kept across a restart')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    const again = createLibraryStore({ root, now: () => 9_000 })
    expect(again.list()).toEqual(store.list())
    expect(await readAll(again, sha(bytes))).toEqual(Buffer.from(bytes))
  })

  it('does not serve a file whose size is not the one it recorded, or one the index does not name', async () => {
    const { root, store } = fresh()
    const bytes = bytesOf('exactly this long')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    writeFileSync(join(root, `${sha(bytes)}.wasm`), 'shorter')
    expect(await store.open(sha(bytes))).toBeUndefined()
    writeFileSync(join(root, `${'ef'.repeat(32)}.wasm`), 'a file nothing recorded')
    expect(await store.open('ef'.repeat(32))).toBeUndefined()
  })

  it('starts empty from an index that does not read, and removes nothing beside it', async () => {
    const { root, store } = fresh()
    const bytes = bytesOf('something')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    writeFileSync(join(root, 'index.json'), '{ not json')
    writeFileSync(join(root, `${'12'.repeat(32)}.wasm.4242.tmp`), 'half')
    const again = createLibraryStore({ root, now: () => 1 })
    expect(again.list()).toEqual([])
    expect(readdirSync(root).filter((name) => name.endsWith('.wasm') || name.endsWith('.tmp')).sort()).toEqual([`${sha(bytes)}.wasm`, `${'12'.repeat(32)}.wasm.4242.tmp`].sort())
  })

  it('sweeps what a crash left half written, and a copy the index does not name', async () => {
    const { root, store } = fresh()
    const bytes = bytesOf('something')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    writeFileSync(join(root, `${'12'.repeat(32)}.wasm.4242.tmp`), 'half')
    writeFileSync(join(root, `${'ab'.repeat(32)}.wasm`), 'a copy a crash left')
    const again = createLibraryStore({ root, now: () => 1, named: () => ({ hashes: new Set<string>(), blind: false }) })
    expect(again.list()).toHaveLength(1)
    expect(readdirSync(root).filter((name) => name.endsWith('.wasm') || name.endsWith('.tmp'))).toEqual([`${sha(bytes)}.wasm`])
  })

  it('reads the rows that are well formed, and keeps the ones that are not, a number among them, as the file has them', async () => {
    const { root, store } = fresh()
    const bytes = bytesOf('good one')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    const good = store.list()[0]
    writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, libraries: [{ ...good, sha256: 'short' }, { ...good, usedBy: 'not a list' }, good, 7] }))
    const again = createLibraryStore({ root, now: () => 1 })
    expect(again.list()).toEqual([good])
    await again.noteUse(sha(bytes), B)
    expect((JSON.parse(readFileSync(join(root, 'index.json'), 'utf8')) as { libraries: unknown[] }).libraries).toHaveLength(4)
  })
})

describe('removing', () => {
  it('removes a copy and its file, so sites bring their own again', async () => {
    const { root, store } = fresh()
    const bytes = bytesOf('to remove')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    expect(await store.remove(sha(bytes))).toBe(true)
    expect(store.list()).toEqual([])
    expect(await store.open(sha(bytes))).toBeUndefined()
    expect(existsSync(join(root, `${sha(bytes)}.wasm`))).toBe(false)
    expect(await store.remove(sha(bytes))).toBe(false)
  })

  it('forgets a site that was deleted, and keeps the copy for the others', async () => {
    const { store } = fresh()
    const bytes = bytesOf('two users')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    await store.noteUse(sha(bytes), B)
    await store.forgetSite(A)
    expect(store.list().map((row) => row.usedBy)).toEqual([[B]])
  })

  it('keeps the copies it is told to spare in use by the deleted site, and forgets the others', async () => {
    const { root, store } = fresh()
    const kept = bytesOf('still installed')
    const gone = bytesOf('deleted with the site')
    await store.keep(refOf(kept), A, sourceOf(kept))
    await store.keep(refOf(gone), A, sourceOf(gone))
    await store.forgetSite(A, new Set([sha(kept)]))
    expect(store.list().map((row) => [row.sha256, row.usedBy])).toEqual([[sha(kept), [A]]])
    expect(existsSync(join(root, `${sha(kept)}.wasm`))).toBe(true)
    expect(existsSync(join(root, `${sha(gone)}.wasm`))).toBe(false)
  })

  it('removes a copy that only the deleted site used, file and row', async () => {
    const { root, store } = fresh()
    const bytes = bytesOf('one user')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    await store.forgetSite(A)
    expect(store.list()).toEqual([])
    expect(existsSync(join(root, `${sha(bytes)}.wasm`))).toBe(false)
  })

  it('refuses bytes that are not a WebAssembly module, whatever they hash to', async () => {
    const { root, store } = fresh()
    const text = new TextEncoder().encode('not a module at all')
    expect(await store.keep(refOf(text), A, sourceOf(text))).toEqual({ ok: false, reason: 'not-wasm' })
    expect(existsSync(join(root, `${sha(text)}.wasm`))).toBe(false)
  })
})
