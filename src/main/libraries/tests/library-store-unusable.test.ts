import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { A, B, NOTHING_NAMED, bytesOf, cleanRigs, entryOf, filesOf, hashOf, indexOf, refOf, rig, sourceOf } from './store-rig.js'

afterEach(cleanRigs)

/** A copy whose file is as long as its entry says and whose bytes are not the ones its name says. */
function corrupted (text: string): Uint8Array {
  const bytes = Uint8Array.from(bytesOf(text))
  bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff
  return bytes
}

describe('a copy that no longer hashes to its name', () => {
  it('is not served or linked once marked, and nothing of the index or the folder changes: the entry, its repeats and its keys all stay', async () => {
    const { start, root, index, indexText, wasm, logged, noted } = rig()
    const hash = hashOf('shared')
    writeFileSync(join(root, `${hash}.wasm`), corrupted('shared'))
    index(indexOf([entryOf('shared', { pinned: { by: 'later' } }), entryOf('shared', { id: 'lib.other', usedBy: [B], extra: 1 })]))
    const before = indexText()
    const store = start({ named: NOTHING_NAMED })
    noted.length = 0
    expect(await store.open(hash)).toBeDefined()
    await store.markUnusable(hash)
    expect(await store.open(hash)).toBeUndefined()
    expect(store.pathOf(hash)).toBeUndefined()
    expect(store.list().map((row) => row.sha256)).toEqual([hash])
    expect(indexText()).toBe(before)
    expect(wasm()).toEqual(filesOf('shared'))
    expect(logged.join('\n')).toContain('no longer hashes to its name')
    expect(noted.map((problem) => problem.code)).toEqual(['copy-unusable'])
    expect(JSON.stringify(noted)).not.toContain(hash)
    expect(start({ named: NOTHING_NAMED }).list()).toHaveLength(1)
    expect(indexText()).toBe(before)
  })

  it('is marked once however often it is asked, and a hash with no entry is ignored', async () => {
    const { start, root, index, noted } = rig()
    const hash = hashOf('shared')
    writeFileSync(join(root, `${hash}.wasm`), corrupted('shared'))
    index(indexOf([entryOf('shared')]))
    const store = start({ named: NOTHING_NAMED })
    noted.length = 0
    await store.markUnusable(hash)
    await store.markUnusable(hash)
    await store.markUnusable('cd'.repeat(32))
    expect(noted).toHaveLength(1)
  })

  it('is replaced by the bytes a site brings, which hash to its name, and is then served again with its repeats and keys as they were', async () => {
    const { start, root, index, indexText } = rig()
    const hash = hashOf('shared')
    writeFileSync(join(root, `${hash}.wasm`), corrupted('shared'))
    index(indexOf([entryOf('shared', { pinned: { by: 'later' } }), entryOf('shared', { id: 'lib.other', usedBy: [B] })]))
    const store = start({ named: NOTHING_NAMED })
    await store.markUnusable(hash)
    const good = bytesOf('shared')
    expect(await store.keep(refOf(good), A, sourceOf(good))).toEqual({ ok: true, stored: true })
    expect(readFileSync(join(root, `${hash}.wasm`))).toEqual(Buffer.from(good))
    expect(await store.open(hash)).toBeDefined()
    expect(store.pathOf(hash)).toBeDefined()
    const saved = JSON.parse(indexText()) as { libraries: Array<Record<string, unknown>> }
    expect(saved.libraries).toHaveLength(2)
    expect(saved.libraries[0]).toMatchObject({ pinned: { by: 'later' } })
    expect(saved.libraries[1]).toMatchObject({ id: 'lib.other', usedBy: [B] })
  })

  it('stays unusable when the bytes a site brings do not hash to its name either, and the file is left', async () => {
    const { start, root, index, wasm } = rig()
    const hash = hashOf('shared')
    const bad = corrupted('shared')
    writeFileSync(join(root, `${hash}.wasm`), bad)
    index(indexOf([entryOf('shared')]))
    const store = start({ named: NOTHING_NAMED })
    await store.markUnusable(hash)
    const other = corrupted('shared')
    expect(await store.keep(refOf(bytesOf('shared')), A, sourceOf(other))).toEqual({ ok: false, reason: 'hash-mismatch' })
    expect(await store.open(hash)).toBeUndefined()
    expect(readFileSync(join(root, `${hash}.wasm`))).toEqual(Buffer.from(bad))
    expect(wasm()).toEqual(filesOf('shared'))
  })
})
