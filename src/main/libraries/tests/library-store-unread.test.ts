import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_LIBRARIES } from '../library-store.js'
import { A, B, NOTHING_NAMED, cleanRigs, bytesOf, entryOf, filesOf, hashOf, indexOf, refOf, rig, sha, sourceOf } from './store-rig.js'

afterEach(cleanRigs)

describe('an index this build cannot read as a whole', () => {
  it('leaves every copy and the index as they are, and refuses a write, when the index is of a newer version', async () => {
    const { start, put, index, indexText, wasm, root, logged, noted } = rig()
    const first = put('first copy')
    put('second copy')
    const newer = JSON.stringify({ version: 2, copies: [{ hash: first, sites: [A] }] })
    index(newer)
    const store = start()
    expect(store.list()).toEqual([])
    expect(wasm()).toEqual(filesOf('first copy', 'second copy'))
    expect(indexText()).toBe(newer)
    const more = bytesOf('a third copy')
    expect(await store.keep(refOf(more), A, sourceOf(more))).toEqual({ ok: false, reason: 'blocked' })
    expect(wasm()).toEqual(filesOf('first copy', 'second copy'))
    expect(indexText()).toBe(newer)
    expect(readFileSync(join(root, 'index.json.corrupt'), 'utf8')).toBe(newer)
    start()
    expect(wasm()).toEqual(filesOf('first copy', 'second copy'))
    expect(indexText()).toBe(newer)
    expect(store.status()).toMatchObject({ blocked: true, leftInPlace: 2 })
    expect(logged.join('\n')).toContain('[libraries] lib.sqlite3@3.46.0 was not kept: the index could not be read as a whole and is not written')
    expect(noted.map((problem) => problem.code)).toEqual(['index-unreadable', 'blocked', 'index-unreadable'])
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

  it('keeps the copies when the person mends the way the notice says: the file removed, a copy made first, a store started', async () => {
    const { start, put, index, wasm, root } = rig()
    const names = ['one', 'two', 'three']
    for (const name of names) put(name)
    index(JSON.stringify({ version: 2, copies: names.map(hashOf) }))
    start()
    rmSync(join(root, 'index.json'))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf(...names))
    const more = bytesOf('a site keeps this')
    expect(await store.keep(refOf(more), A, sourceOf(more))).toEqual({ ok: true, stored: true })
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf(...names, 'a site keeps this'))
    rmSync(join(root, 'index.json.corrupt'))
    start({ named: NOTHING_NAMED })
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf(...names, 'a site keeps this'))
  })
})

describe('an entry this build cannot read', () => {
  it('is kept as the file has it, in place, through every save, and its copy stays', async () => {
    const { start, put, index, indexText, wasm } = rig()
    put('listed')
    put('named by an odd entry')
    const odd = `{"id":"lib.future",  "version":"9","sha256":"${hashOf('named by an odd entry')}","bytes":"many",  "extra":[1.0,2]}`
    index(`{"version":1,"libraries":[${odd},${JSON.stringify(entryOf('listed'))}]}`)
    const store = start({ named: NOTHING_NAMED })
    expect(store.list().map((row) => row.sha256)).toEqual([hashOf('listed')])
    const added = bytesOf('added later')
    await store.keep(refOf(added, 'added'), B, sourceOf(added))
    await store.noteUse(hashOf('listed'), B)
    expect((JSON.parse(indexText()) as { libraries: unknown[] }).libraries).toHaveLength(3)
    expect(indexText().startsWith(`{"version":1,"libraries":[${odd},`)).toBe(true)
    expect(wasm()).toEqual(filesOf('listed', 'named by an odd entry', 'added later'))
    const again = start({ named: NOTHING_NAMED })
    expect(again.list().map((row) => row.sha256)).toEqual([hashOf('listed'), sha(added)])
    expect(indexText().startsWith(`{"version":1,"libraries":[${odd},`)).toBe(true)
  })

  it('keeps every item it cannot read as written, a number and a null too, and a repeat of a hash', async () => {
    const { start, index, indexText } = rig()
    const named = hashOf('somewhere')
    const repeat = JSON.stringify(entryOf('only readable', { usedBy: [B] }))
    index(`{"version":1,"libraries":[7,null,true,"sha256:${named}",[ "${named}" ], {"id": 5},${JSON.stringify(entryOf('only readable'))},${repeat}]}`)
    const store = start()
    expect(store.list()).toHaveLength(1)
    const bytes = bytesOf('written')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    const text = indexText()
    expect(text).toContain(`7,null,true,"sha256:${named}",[ "${named}" ],{"id": 5},{`)
    expect(text).toContain(repeat)
    expect((JSON.parse(text) as { libraries: unknown[] }).libraries).toHaveLength(9)
  })

  it('keeps the keys of a readable entry and of the file that this build does not know, and drops those of an entry that goes', async () => {
    const { start, index, indexText } = rig()
    const bytes = bytesOf('with extras')
    index(`{"version":1,"libraries":[${JSON.stringify(entryOf('with extras', { pinned: { by: ['x'] } }))}],"generation": 12,"note":"from later"}`)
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

  it('does not count against the copies the store keeps; a readable entry past that number is kept as written', async () => {
    const { start, index, wasm } = rig()
    index(JSON.stringify({ version: 1, libraries: [...Array.from({ length: MAX_LIBRARIES - 1 }, (_value, n) => entryOf(`module ${String(n)}`)), ...Array.from({ length: 300 }, () => null)] }))
    const store = start()
    const one = bytesOf('fits')
    expect(await store.keep(refOf(one, 'one'), A, sourceOf(one))).toEqual({ ok: true, stored: true })
    const two = bytesOf('does not fit')
    expect(await store.keep(refOf(two, 'two'), A, sourceOf(two))).toEqual({ ok: false, reason: 'store-full' })
    expect(store.status()).toMatchObject({ full: true, kept: 300 })
    expect(wasm()).toEqual(filesOf('fits'))
    const past = rig()
    past.index(JSON.stringify({ version: 1, libraries: Array.from({ length: MAX_LIBRARIES + 1 }, (_value, n) => entryOf(`module ${String(n)}`)) }))
    past.put(`module ${String(MAX_LIBRARIES)}`)
    const full = past.start()
    expect(full.list()).toHaveLength(MAX_LIBRARIES)
    expect(past.wasm()).toEqual(filesOf(`module ${String(MAX_LIBRARIES)}`))
  })

  it('stops keeping when the index would pass the size read, says so, and writes nothing', async () => {
    const { start, index, indexText, logged, noted } = rig()
    const filler = 'x'.repeat(8 * 1024 * 1024 - 100)
    index(`{"version":1,"libraries":[],"filler":"${filler}"}`)
    const store = start()
    const before = indexText()
    const bytes = bytesOf('one more')
    expect(await store.keep(refOf(bytes), A, sourceOf(bytes))).toEqual({ ok: false, reason: 'store-full' })
    expect(indexText()).toBe(before)
    expect(store.status().full).toBe(true)
    expect(logged.join('\n')).toContain('was not kept: the store holds as many copies as it keeps')
    expect(noted.map((problem) => problem.code)).toContain('store-full')
  })
})

describe('a repeat of a hash', () => {
  it('goes with its entry when the copy is removed, so a removal holds after a restart', async () => {
    const { start, put, index, indexText, wasm } = rig()
    put('twice')
    index(indexOfRepeat('twice'))
    const store = start()
    expect(store.list().map((row) => row.usedBy)).toEqual([[A]])
    expect(await store.remove(hashOf('twice'))).toBe(true)
    expect(wasm()).toEqual([])
    expect(JSON.parse(indexText())).toMatchObject({ libraries: [] })
    expect(start().list()).toEqual([])
  })

  it('goes with its entry when the last site of the copy is forgotten, so a Delete holds after a restart', async () => {
    const { start, put, index, wasm } = rig()
    put('twice')
    index(indexOfRepeat('twice'))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(wasm()).toEqual([])
    const again = start()
    expect(again.list()).toEqual([])
    expect(again.status().kept).toBe(0)
  })
})

function indexOfRepeat (text: string): string {
  return indexOf([entryOf(text), entryOf(text, { id: 'lib.other-name', usedBy: [B] })])
}

describe('the order of a removal', () => {
  it('writes the index before it removes the file, so a write that fails leaves both as they were', async () => {
    const { start, put, index, wasm, root } = rig()
    put('held')
    index(indexOf([entryOf('held')]))
    const store = start()
    rmSync(join(root, 'index.json'))
    mkdirSync(join(root, 'index.json'))
    await expect(store.remove(hashOf('held'))).rejects.toThrow()
    expect(wasm()).toEqual(filesOf('held'))
    expect(store.list()).toHaveLength(1)
    await expect(store.forgetSite(A)).rejects.toThrow()
    expect(wasm()).toEqual(filesOf('held'))
    expect(store.list()).toHaveLength(1)
  })
})
