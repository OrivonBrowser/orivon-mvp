import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { A, NOTHING_NAMED, bytesOf, cleanRigs, entryOf, filesOf, hashOf, indexOf, refOf, rig, sourceOf } from './store-rig.js'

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
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 2 })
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
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 1 })
    expect(indexText()).toContain('"inherited":[{"sha256": "ab"},7]')
  })

  it('are removed when there is no index, and no index is written for it', async () => {
    const { start, put, wasm, root } = rig()
    put('one')
    put('two')
    const store = start({ named: NOTHING_NAMED })
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 2 })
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

  it('are not the copies the list shows, even when the file of one is not the size it records', async () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    index(indexOf([entryOf('listed', { bytes: 3 })]))
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().unlisted.count).toBe(0)
    expect(await store.removeUnlisted()).toEqual({ ok: true, removed: 0 })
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
})
