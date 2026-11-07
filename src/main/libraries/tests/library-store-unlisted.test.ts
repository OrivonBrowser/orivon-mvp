import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { A, B, NOTHING_NAMED, bytesOf, cleanRigs, entryOf, filesOf, hashOf, indexOf, refOf, rig, sourceOf } from './store-rig.js'

afterEach(cleanRigs)

const LIMIT = 8 * 1024 * 1024
/** An index of `entries` made `room` bytes short of the size this build reads. */
function indexWithRoom (entries: readonly unknown[], room: number): string {
  const made = (filler: number): string => `{"version":1,"libraries":${JSON.stringify(entries)},"filler":"${'x'.repeat(filler)}"}`
  return made(LIMIT - room - made(0).length)
}

describe('the copies in the folder that the list does not show', () => {
  it('are counted with the space they take, and the count follows what lies there', () => {
    const { start, put, index } = rig()
    put('listed')
    put('left one')
    put('left two')
    index(indexOf([entryOf('listed')], { mirror: 7 }))
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().unlisted).toEqual({ count: 2, bytes: bytesOf('left one').byteLength + bytesOf('left two').byteLength })
  })

  it('are counted when there is no index at all, every copy among them, and a folder of the name of one is not', () => {
    const { start, put, root } = rig()
    put('one')
    put('two')
    mkdirSync(join(root, `${'ab'.repeat(32)}.wasm`))
    expect(start({ named: NOTHING_NAMED }).status().unlisted.count).toBe(2)
  })

  it('are removed, with their hashes in the inherited list, only when the person asks; those the list shows stay', async () => {
    const { start, put, index, wasm, indexText } = rig()
    put('listed')
    const old = put('old')
    put('left')
    index(indexOf([entryOf('listed')], { mirror: 7, inherited: [old] }))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'old', 'left'))
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 2, failed: 0 })
    expect(wasm()).toEqual(filesOf('listed'))
    expect(store.status().unlisted).toEqual({ count: 0, bytes: 0 })
    expect(JSON.parse(indexText())).toMatchObject({ mirror: 7 })
    expect(JSON.parse(indexText())).not.toHaveProperty('inherited')
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed'))
  })

  it('leave in the inherited list an element this build does not read, as written', async () => {
    const { start, put, index, indexText } = rig()
    put('listed')
    const old = put('old')
    index(`{"version":1,"libraries":[${JSON.stringify(entryOf('listed'))}],"inherited":["${old}",{"sha256": "ab"},7]}`)
    const store = start({ named: NOTHING_NAMED })
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 1, failed: 0 })
    expect(indexText()).toContain('"inherited":[{"sha256": "ab"},7]')
  })

  it('are removed when there is no index, and no index is written for it', async () => {
    const { start, put, wasm, root } = rig()
    put('one')
    put('two')
    const store = start({ named: NOTHING_NAMED })
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 2, failed: 0 })
    expect(wasm()).toEqual([])
    expect(existsSync(join(root, 'index.json'))).toBe(false)
    const more = bytesOf('kept afterwards')
    expect(await store.keep(refOf(more), A, sourceOf(more))).toEqual({ ok: true, stored: true })
    expect(wasm()).toEqual(filesOf('kept afterwards'))
  })

  it('are never removed while the index cannot be read, and nothing is written', async () => {
    const { start, put, index, indexText, wasm } = rig()
    put('one')
    index('{ not json')
    const store = start({ named: NOTHING_NAMED })
    expect(await store.removeUnlisted()).toEqual({ ok: false, reason: 'blocked' })
    expect(wasm()).toEqual(filesOf('one'))
    expect(indexText()).toBe('{ not json')
  })

  it('are not the copies a readable entry lists, though it lies past the copies the store keeps, and are never removed with the others', async () => {
    const { start, put, index, wasm, indexText } = rig()
    const past = put('past the cap')
    put('stray')
    const fillers = Array.from({ length: 256 }, (_value, n) => entryOf(`module ${String(n)}`, { usedBy: [A] }))
    index(JSON.stringify({ version: 1, libraries: [...fillers, entryOf('past the cap', { usedBy: [B] })] }))
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().kept).toBe(1)
    expect(store.status().unlisted).toEqual({ count: 1, bytes: bytesOf('stray').byteLength })
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 1, failed: 0 })
    expect(wasm()).toEqual(filesOf('past the cap'))
    expect(indexText()).toContain(past)
    expect(store.status().unlisted.count).toBe(0)
  })

  it('take the repeats of their hash in the inherited list with them, so that none comes back at a restart', async () => {
    const { start, put, index, indexText } = rig()
    put('listed')
    const old = put('old')
    index(indexOf([entryOf('listed')], { inherited: [old, old] }))
    const store = start({ named: NOTHING_NAMED })
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 1, failed: 0 })
    expect(indexText()).not.toContain(old)
    expect(start({ named: NOTHING_NAMED }).status().unlisted.count).toBe(0)
  })

  it('take with them a repeat of a hash in the inherited list whose file is no longer there, so that none comes back at a restart', async () => {
    const { start, put, index, indexText } = rig()
    put('listed')
    const gone = hashOf('long gone')
    const old = put('old')
    index(indexOf([entryOf('listed')], { inherited: [gone, old, gone] }))
    const store = start({ named: NOTHING_NAMED })
    expect(await store.removeUnlisted()).toMatchObject({ ok: true, removed: 1 })
    expect(indexText()).not.toContain(gone)
    expect(start({ named: NOTHING_NAMED }).status().doubts).not.toContain('inherited')
  })

  it('drop from the inherited list a hash whose file is no longer there', async () => {
    const { start, put, index, indexText } = rig()
    put('listed')
    const gone = hashOf('long gone')
    const old = put('old')
    index(indexOf([entryOf('listed')], { inherited: [gone, old] }))
    const store = start({ named: NOTHING_NAMED })
    expect(await store.removeUnlisted()).toMatchObject({ ok: true, removed: 1 })
    expect(indexText()).not.toContain(gone)
  })

  it('are not removed, and the files stay, when the index without their hashes cannot be written; the page is told it was not saved', async () => {
    const { start, put, index, wasm, root, logged, noted } = rig()
    put('listed')
    const old = put('old')
    index(indexOf([entryOf('listed')], { inherited: [old] }))
    const store = start({ named: NOTHING_NAMED })
    rmSync(join(root, 'index.json'))
    mkdirSync(join(root, 'index.json'))
    expect(await store.removeUnlisted()).toEqual({ ok: false, reason: 'not-written' })
    expect(wasm()).toEqual(filesOf('listed', 'old'))
    expect(logged.join('\n')).toContain('copies the list does not show were not removed')
    expect(noted.map((problem) => problem.code)).toContain('unlisted-removed')
  })

  it('are not the copies the list shows, even when the file of one is not the size it records', async () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    index(indexOf([entryOf('listed', { bytes: 3 })]))
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().unlisted.count).toBe(0)
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 0, failed: 0 })
    expect(wasm()).toEqual(filesOf('listed'))
  })
})

describe('a store that is full', () => {
  it('says it holds as many copies as it keeps, and is no longer full once one is removed', async () => {
    const { start, index } = rig()
    index(JSON.stringify({ version: 1, libraries: Array.from({ length: 256 }, (_value, n) => entryOf(`module ${String(n)}`)) }))
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().full).toBe('count')
    expect(await store.remove(hashOf('module 0'))).toBe(true)
    expect(store.status().full).toBeNull()
  })

  it('says its index is as large as it may be, at start and after a refusal, and tells the report of it at start', async () => {
    const { start, index, noted } = rig()
    index(indexWithRoom([entryOf('listed')], 100))
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().full).toBe('size')
    expect(noted.map((problem) => problem.code)).toContain('full-at-start')
    const bytes = bytesOf('one more')
    expect(await store.keep(refOf(bytes), A, sourceOf(bytes))).toEqual({ ok: false, reason: 'store-full' })
  })

  it('refuses a copy before it writes the file, and leaves no file the list does not show', async () => {
    const { start, index, wasm, indexText } = rig()
    const text = indexWithRoom([entryOf('listed')], 100)
    index(text)
    const store = start({ named: NOTHING_NAMED })
    const bytes = bytesOf('does not fit')
    expect(await store.keep(refOf(bytes), A, sourceOf(bytes))).toEqual({ ok: false, reason: 'store-full' })
    expect(wasm()).toEqual([])
    expect(indexText()).toBe(text)
  })

  it('says in the report, and the log, when a use of a copy could not be recorded', async () => {
    const { start, put, index, logged, noted, indexText } = rig()
    put('listed')
    const text = indexWithRoom([entryOf('listed')], 10)
    index(text)
    const store = start({ named: NOTHING_NAMED })
    await store.noteUse(hashOf('listed'), 'https://another.example')
    expect(indexText()).toBe(text)
    expect(logged.join('\n')).toContain('a use of a copy was not recorded')
    expect(noted.map((problem) => problem.code)).toContain('use-not-recorded')
  })

  it('tells the report when a copy kept makes it hold as many as it keeps, once, and not before', async () => {
    const { start, index, noted } = rig()
    index(JSON.stringify({ version: 1, libraries: Array.from({ length: 254 }, (_value, n) => entryOf(`module ${String(n)}`)) }))
    const store = start({ named: NOTHING_NAMED })
    const one = bytesOf('the 255th')
    const two = bytesOf('the 256th')
    expect(await store.keep(refOf(one, 'one'), A, sourceOf(one))).toEqual({ ok: true, stored: true })
    expect(noted).toEqual([])
    expect(await store.keep(refOf(two, 'two'), A, sourceOf(two))).toEqual({ ok: true, stored: true })
    expect(store.status().full).toBe('count')
    expect(noted.map((problem) => problem.code)).toEqual(['full-now'])
    expect(noted[0]?.summary).toContain('holds as many copies as it keeps')
  })

  it('tells the report when a copy kept brings the file of the list within reach of the size it reads', async () => {
    const { start, index, noted } = rig()
    index(indexWithRoom([entryOf('listed')], 4096 + 100))
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().full).toBeNull()
    const bytes = bytesOf('one more')
    expect(await store.keep(refOf(bytes), A, sourceOf(bytes))).toEqual({ ok: true, stored: true })
    expect(store.status().full).toBe('size')
    expect(noted.map((problem) => problem.code)).toEqual(['full-now'])
    expect(noted[0]?.summary).toContain('nearly as large as this version of Orivon reads')
  })

  it('is no longer full by size once a removal by the person has made room', async () => {
    const { start, put, index } = rig()
    put('padded')
    index(JSON.stringify({ version: 1, libraries: [entryOf('padded', { pad: 'x'.repeat(LIMIT - 4000 - JSON.stringify(entryOf('padded')).length - 60) })] }))
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().full).toBe('size')
    expect(await store.remove(hashOf('padded'))).toBe(true)
    expect(store.status().full).toBeNull()
    const bytes = bytesOf('room again')
    expect(await store.keep(refOf(bytes), A, sourceOf(bytes))).toEqual({ ok: true, stored: true })
  })

  it('keeps a copy whose entry the list holds though its file is gone, and rewrites the file, even when the list is within reach of the size', async () => {
    const { start, index, wasm, indexText } = rig()
    const text = indexWithRoom([entryOf('listed', { bytes: bytesOf('listed').byteLength })], 100)
    index(text)
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().full).toBe('size')
    const bytes = bytesOf('listed')
    expect(await store.keep(refOf(bytes), A, sourceOf(bytes))).toEqual({ ok: true, stored: true })
    expect(wasm()).toEqual(filesOf('listed'))
    expect(indexText()).toBe(text)
  })
})

describe('what a removal of the copies the list does not show leaves behind', () => {
  it('is said in the log and noted for the report, with the counts and nothing that names a copy', async () => {
    const { start, put, index, logged, noted, root } = rig()
    put('listed')
    put('left one')
    put('left two')
    index(indexOf([entryOf('listed')], { mirror: 7 }))
    const store = start({ named: NOTHING_NAMED })
    noted.length = 0
    await store.removeUnlisted()
    expect(logged.join('\n')).toContain('copies the list does not show were removed by the person: 2')
    expect(noted.map((problem) => problem.code)).toEqual(['unlisted-removed'])
    const words = JSON.stringify(noted)
    expect(noted[0]?.summary).toContain('2 copies')
    for (const word of [root, hashOf('left one'), '://']) expect(words).not.toContain(word)
  })

  it('is not noted when there was nothing to remove', async () => {
    const { start, put, index, noted } = rig()
    put('listed')
    index(indexOf([entryOf('listed')]))
    const store = start({ named: NOTHING_NAMED })
    noted.length = 0
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 0, failed: 0 })
    expect(noted).toEqual([])
  })
})
