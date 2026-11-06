import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LibraryRef } from '../../../libraries/library-ref.js'
import { createLibraryStore, MAX_LIBRARIES } from '../library-store.js'
import type { ByteSource, LibraryStoreOptions } from '../library-store.js'

const MAGIC = new Uint8Array([0x00, 0x61, 0x73, 0x6d])
const bytesOf = (text: string): Uint8Array => Uint8Array.from([...MAGIC, ...new TextEncoder().encode(text)])
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const refOf = (bytes: Uint8Array, name = 'sqlite3'): LibraryRef => ({ id: `lib.${name}`, version: '3.46.0', sha256: sha(bytes) })
const sourceOf = (bytes: Uint8Array): ByteSource => ({ byteLength: bytes.byteLength, chunks: (async function * () { yield bytes })() })
const A = 'https://a.example'
const B = 'https://b.example'

interface Rig {
  readonly root: string
  readonly logged: string[]
  /** Starts the store over the folder, as the browser does at launch. */
  readonly start: (more?: Partial<LibraryStoreOptions>) => ReturnType<typeof createLibraryStore>
  /** Puts a copy in the folder under its hash, as a download left it. */
  readonly put: (text: string) => string
  readonly index: (text: string) => void
  readonly indexText: () => string
  readonly wasm: () => string[]
}

function rig (): Rig {
  const root = join(mkdtempSync(join(tmpdir(), 'orivon-libraries-unread-')), 'libraries')
  mkdirSync(root, { recursive: true })
  const logged: string[] = []
  return {
    root,
    logged,
    start: (more = {}) => createLibraryStore({ root, now: () => 1_000, log: (message) => { logged.push(message) }, ...more }),
    put: (text) => {
      const bytes = bytesOf(text)
      writeFileSync(join(root, `${sha(bytes)}.wasm`), bytes)
      return sha(bytes)
    },
    index: (text) => { writeFileSync(join(root, 'index.json'), text) },
    indexText: () => readFileSync(join(root, 'index.json'), 'utf8'),
    wasm: () => readdirSync(root).filter((name) => name.endsWith('.wasm')).sort()
  }
}

const recordOf = (text: string, more: Record<string, unknown> = {}): Record<string, unknown> => {
  const bytes = bytesOf(text)
  return { id: 'lib.sqlite3', version: '3.46.0', sha256: sha(bytes), bytes: bytes.byteLength, firstFetchMs: 500, usedBy: [A], ...more }
}
const filesOf = (...texts: string[]): string[] => texts.map((text) => `${sha(bytesOf(text))}.wasm`).sort()

describe('an index this build cannot read as a whole', () => {
  it('leaves every copy and the index as they are, and refuses a write, when the index is of a newer version', async () => {
    const { start, put, index, indexText, wasm, root } = rig()
    const first = put('first copy')
    put('second copy')
    const newer = JSON.stringify({ version: 2, copies: [{ hash: first, sites: [A] }] })
    index(newer)
    const store = start()
    expect(store.list()).toEqual([])
    expect(wasm()).toEqual(filesOf('first copy', 'second copy'))
    expect(indexText()).toBe(newer)
    const more = bytesOf('a third copy')
    expect(await store.keep(refOf(more), A, sourceOf(more))).toEqual({ ok: false, reason: 'failed' })
    expect(wasm()).toEqual(filesOf('first copy', 'second copy'))
    expect(indexText()).toBe(newer)
    expect(readFileSync(join(root, 'index.json.corrupt'), 'utf8')).toBe(newer)
    start()
    expect(wasm()).toEqual(filesOf('first copy', 'second copy'))
    expect(indexText()).toBe(newer)
  })

  it.each([
    ['text that is not JSON', '{ not json'],
    ['a list, not an object', '[1, 2]'],
    ['an object with no list of copies', '{"version":1}'],
    ['a list of copies that is not a list', '{"version":1,"libraries":{}}'],
    ['a file past the size read', ` ${'x'.repeat(9 * 1024 * 1024)}`]
  ])('removes no copy and writes nothing when the index is %s', async (_name, text) => {
    const { start, put, index, indexText, wasm, logged } = rig()
    put('kept one')
    put('kept two')
    index(text)
    const store = start()
    expect(store.list()).toEqual([])
    expect(wasm()).toEqual(filesOf('kept one', 'kept two'))
    const bytes = bytesOf('new')
    expect((await store.keep(refOf(bytes), A, sourceOf(bytes))).ok).toBe(false)
    await store.noteUse(sha(bytes), B)
    await store.forgetSite(A)
    expect(await store.remove(sha(bytes))).toBe(false)
    expect(indexText()).toBe(text)
    expect(wasm()).toEqual(filesOf('kept one', 'kept two'))
    expect(logged.join('\n')).toContain('[libraries] the index could not be read as a whole; copies left in place: 2, and nothing is written')
  })

  it('leaves half-written files too, since nothing can be judged', () => {
    const { start, put, index, root } = rig()
    put('one')
    writeFileSync(join(root, `${'12'.repeat(32)}.wasm.4242.7.tmp`), 'half')
    index('{ not json')
    start()
    expect(existsSync(join(root, `${'12'.repeat(32)}.wasm.4242.7.tmp`))).toBe(true)
  })
})

describe('an entry this build cannot read', () => {
  it('is kept as the file has it, in place, through every save, and its copy stays', async () => {
    const { start, put, index, indexText, wasm } = rig()
    put('listed')
    const odd = `{"id":"lib.future",  "version":"9","sha256":"${sha(bytesOf('named by an odd entry'))}","bytes":"many",  "extra":[1.0,2]}`
    put('named by an odd entry')
    index(`{"version":1,"libraries":[${odd},${JSON.stringify(recordOf('listed'))}]}`)
    const store = start()
    expect(store.list().map((row) => row.sha256)).toEqual([sha(bytesOf('listed'))])
    const added = bytesOf('added later')
    await store.keep(refOf(added, 'added'), B, sourceOf(added))
    await store.noteUse(sha(bytesOf('listed')), B)
    const saved = JSON.parse(indexText()) as { libraries: unknown[] }
    expect(saved.libraries).toHaveLength(3)
    expect(indexText().startsWith(`{"version":1,"libraries":[${odd},`)).toBe(true)
    expect(wasm()).toEqual(filesOf('listed', 'named by an odd entry', 'added later'))
    const again = start()
    expect(again.list().map((row) => row.sha256)).toEqual([sha(bytesOf('listed')), sha(added)])
    expect(indexText().startsWith(`{"version":1,"libraries":[${odd},`)).toBe(true)
  })

  it('keeps every item it cannot read as written, a number and a null too, and a repeat of a hash', async () => {
    const { start, index, indexText } = rig()
    const named = sha(bytesOf('somewhere'))
    const repeat = JSON.stringify(recordOf('only readable', { usedBy: [B] }))
    index(`{"version":1,"libraries":[7,null,true,"sha256:${named}",[ "${named}" ], {"id": 5},${JSON.stringify(recordOf('only readable'))},${repeat}]}`)
    const store = start()
    expect(store.list()).toHaveLength(1)
    const bytes = bytesOf('written')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    const text = indexText()
    expect(text).toContain(`7,null,true,"sha256:${named}",[ "${named}" ],{"id": 5},{`)
    expect(text).toContain(repeat)
    expect((JSON.parse(text) as { libraries: unknown[] }).libraries).toHaveLength(9)
  })

  it('keeps the keys of a readable entry and of the file that this build does not know, for as long as the entry is the same one', async () => {
    const { start, index, indexText } = rig()
    const bytes = bytesOf('with extras')
    const record = JSON.stringify(recordOf('with extras', { pinned: { by: ['x'] } }))
    index(`{"version":1,"libraries":[${record}],"generation": 12,"note":"from later"}`)
    const store = start()
    await store.noteUse(sha(bytes), B)
    const saved = JSON.parse(indexText()) as { generation: number, note: string, libraries: Array<Record<string, unknown>> }
    expect(saved.generation).toBe(12)
    expect(saved.note).toBe('from later')
    expect(saved.libraries[0]?.['pinned']).toEqual({ by: ['x'] })
    expect(saved.libraries[0]?.['usedBy']).toEqual([A, B])
    await store.remove(sha(bytes))
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    const again = JSON.parse(indexText()) as { libraries: Array<Record<string, unknown>> }
    expect(again.libraries[0]?.['pinned']).toBeUndefined()
  })

  it('counts against the copies the store keeps, and a readable entry past that number is kept too', async () => {
    const { start, index, put, wasm } = rig()
    const rows = Array.from({ length: MAX_LIBRARIES + 1 }, (_value, n) => recordOf(`module ${String(n)}`))
    index(JSON.stringify({ version: 1, libraries: rows }))
    put(`module ${String(MAX_LIBRARIES)}`)
    const store = start()
    expect(store.list()).toHaveLength(MAX_LIBRARIES)
    expect(wasm()).toEqual(filesOf(`module ${String(MAX_LIBRARIES)}`))
    const more = bytesOf('one more')
    expect(await store.keep(refOf(more), A, sourceOf(more))).toEqual({ ok: false, reason: 'store-full' })
  })

  it('counts a kept entry as one of the copies the store may keep', async () => {
    const { start, index } = rig()
    const rows = [...Array.from({ length: MAX_LIBRARIES - 2 }, (_value, n) => recordOf(`module ${String(n)}`)), { id: 'lib.odd', sha256: 'short' }]
    index(JSON.stringify({ version: 1, libraries: rows }))
    const store = start()
    const one = bytesOf('fits')
    const two = bytesOf('does not fit')
    expect(await store.keep(refOf(one, 'one'), A, sourceOf(one))).toEqual({ ok: true, stored: true })
    expect(await store.keep(refOf(two, 'two'), A, sourceOf(two))).toEqual({ ok: false, reason: 'store-full' })
  })

  it('is reported with how many are kept and how many copies are left in place', () => {
    const { start, put, index, logged } = rig()
    put('listed')
    put('left alone')
    index(`{"version":1,"libraries":[{"id":1,"sha256":"${sha(bytesOf('left alone'))}"},${JSON.stringify(recordOf('listed'))}]}`)
    start()
    expect(logged.join('\n')).toContain('[libraries] index entries this build cannot read, kept as the file has them: 1')
    expect(logged.join('\n')).toContain('[libraries] copies left in place that no readable entry names: 1 (named by a kept entry: 1, by an integration record: 0, spared by doubt: 0)')
  })
})

describe('what the sweep removes', () => {
  it('is only a copy that no readable entry, no kept entry and no integration record names', () => {
    const { start, put, index, wasm, root } = rig()
    put('listed')
    put('named by a kept entry')
    put('named by an integration')
    put('nothing names it')
    writeFileSync(join(root, `${'12'.repeat(32)}.wasm.4242.7.tmp`), 'half')
    index(`{"version":1,"libraries":[{"id":1,"sha256":"${sha(bytesOf('named by a kept entry'))}"},${JSON.stringify(recordOf('listed'))}]}`)
    start({ named: () => new Set([sha(bytesOf('named by an integration'))]) })
    expect(wasm()).toEqual(filesOf('listed', 'named by a kept entry', 'named by an integration'))
    expect(existsSync(join(root, `${'12'.repeat(32)}.wasm.4242.7.tmp`))).toBe(false)
  })

  it('names a copy by the hash an entry writes in any letter case, in any member', () => {
    const { start, put, index, wasm } = rig()
    put('upper')
    put('inside text')
    put('gone')
    index(`{"version":1,"libraries":[{"digest":"${sha(bytesOf('upper')).toUpperCase()}"},{"note":"copy of sha256:${sha(bytesOf('inside text'))} (kept)"}]}`)
    start({ named: () => new Set() })
    expect(wasm()).toEqual(filesOf('upper', 'inside text'))
  })

  it('is not stopped by a kept item that cannot name a copy, such as a number', () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    put('nothing names it')
    index(`{"version":1,"libraries":[7,null,${JSON.stringify(recordOf('listed'))}]}`)
    start({ named: () => new Set() })
    expect(wasm()).toEqual(filesOf('listed'))
  })

  it('removes nothing while a kept entry names no copy at all, since it may name one in a way this build does not know', () => {
    const { start, put, index, wasm, logged } = rig()
    put('first')
    put('second')
    index(`{"version":1,"libraries":[{"id":"lib.future","digest":"c2hvcnQ="}]}`)
    start()
    expect(wasm()).toEqual(filesOf('first', 'second'))
    expect(logged.join('\n')).toContain('copies left in place that no readable entry names: 2 (named by a kept entry: 0, by an integration record: 0, spared by doubt: 2)')
  })

  it('removes nothing when the integrations\' records cannot be told, and asks only when a copy is to be judged', () => {
    const { start, put, index, wasm } = rig()
    put('first')
    index(`{"version":1,"libraries":[]}`)
    let asked = 0
    start({ named: () => { asked += 1; return undefined } })
    expect(asked).toBe(1)
    expect(wasm()).toEqual(filesOf('first'))
    const idle = rig()
    idle.index(`{"version":1,"libraries":[${JSON.stringify(recordOf('only'))}]}`)
    idle.put('only')
    idle.start({ named: () => { asked += 1; return new Set() } })
    expect(asked).toBe(1)
  })

  it('removes nothing while there is no index to judge the copies by', async () => {
    const { start, put, wasm, indexText, logged } = rig()
    put('there before the index')
    const store = start()
    expect(wasm()).toEqual(filesOf('there before the index'))
    expect(logged.join('\n')).toContain('spared by doubt: 1)')
    const bytes = bytesOf('first kept')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    expect(JSON.parse(indexText())).toMatchObject({ version: 1 })
    expect(wasm()).toEqual(filesOf('there before the index', 'first kept'))
  })

  it('leaves the file of a copy a kept entry names when the copy is removed or its last site is forgotten', async () => {
    const { start, index, indexText, wasm } = rig()
    const bytes = bytesOf('both name it')
    index(`{"version":1,"libraries":[{"id":"lib.future","sha256":"${sha(bytes)}","bytes":"many"}]}`)
    const store = start()
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    expect(await store.remove(sha(bytes))).toBe(true)
    expect(wasm()).toEqual(filesOf('both name it'))
    expect(indexText()).toContain('"bytes":"many"')
    await store.keep(refOf(bytes), B, sourceOf(bytes))
    await store.forgetSite(B)
    expect(wasm()).toEqual(filesOf('both name it'))
  })
})
