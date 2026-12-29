import { readFileSync, renameSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LibraryStore } from '../library-store.js'
import { A, B, NOTHING_NAMED, bytesOf, cleanRigs, entryOf, filesOf, hashOf, identityOf, indexOf, indexWithRoom, refOf, rig, sourceOf } from './store-rig.js'

afterEach(cleanRigs)

/** A copy whose file is as long as its entry says and whose bytes are not the ones its name says. */
function corrupted (text: string): Uint8Array {
  const bytes = Uint8Array.from(bytesOf(text))
  bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff
  return bytes
}

/** Whether the store opens the copy, closing what it opened. */
async function opens (store: LibraryStore, sha256: string): Promise<boolean> {
  const opened = await store.open(sha256)
  await opened?.close()
  return opened !== undefined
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
    expect(await opens(store, hash)).toBe(true)
    await store.markUnusable(hash, await identityOf(store, hash))
    expect(await opens(store, hash)).toBe(false)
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
    const identity = await identityOf(store, hash)
    await store.markUnusable(hash, identity)
    await store.markUnusable(hash, identity)
    await store.markUnusable('cd'.repeat(32), identity)
    expect(noted).toHaveLength(1)
  })

  it('is replaced by the bytes a site brings, which hash to its name, and is then served again with its repeats and keys as they were', async () => {
    const { start, root, index, indexText } = rig()
    const hash = hashOf('shared')
    writeFileSync(join(root, `${hash}.wasm`), corrupted('shared'))
    index(indexOf([entryOf('shared', { pinned: { by: 'later' } }), entryOf('shared', { id: 'lib.other', usedBy: [B] })]))
    const store = start({ named: NOTHING_NAMED })
    await store.markUnusable(hash, await identityOf(store, hash))
    const good = bytesOf('shared')
    expect(await store.keep(refOf(good), A, sourceOf(good))).toEqual({ ok: true, stored: true })
    expect(readFileSync(join(root, `${hash}.wasm`))).toEqual(Buffer.from(good))
    expect(await opens(store, hash)).toBe(true)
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
    await store.markUnusable(hash, await identityOf(store, hash))
    const other = corrupted('shared')
    expect(await store.keep(refOf(bytesOf('shared')), A, sourceOf(other))).toEqual({ ok: false, reason: 'hash-mismatch' })
    expect(await opens(store, hash)).toBe(false)
    expect(readFileSync(join(root, `${hash}.wasm`))).toEqual(Buffer.from(bad))
    expect(wasm()).toEqual(filesOf('shared'))
  })

  it('is not marked when the file that was hashed has been replaced by bytes that hash since, and the good copy is served', async () => {
    const { start, root, index, noted } = rig()
    const hash = hashOf('shared')
    const target = join(root, `${hash}.wasm`)
    writeFileSync(target, corrupted('shared'))
    index(indexOf([entryOf('shared')]))
    const store = start({ named: NOTHING_NAMED })
    const hashed = await identityOf(store, hash)
    writeFileSync(`${target}.replacement`, bytesOf('shared'))
    renameSync(`${target}.replacement`, target)
    noted.length = 0
    await store.markUnusable(hash, hashed)
    expect(await opens(store, hash)).toBe(true)
    expect(store.pathOf(hash)).toBe(target)
    expect(store.isUnusable(hash)).toBe(false)
    expect(noted).toEqual([])
    await store.markUnusable(hash, await identityOf(store, hash))
    expect(store.isUnusable(hash)).toBe(true)
  })
})

describe('a copy replaced while the list is as large as it may be', () => {
  it('is replaced and used again, and says the use was not recorded, not that the copy was not kept', async () => {
    const { start, root, index, indexText, logged, noted } = rig()
    const hash = hashOf('shared')
    writeFileSync(join(root, `${hash}.wasm`), corrupted('shared'))
    index(indexWithRoom([entryOf('shared')], 10))
    const store = start({ named: NOTHING_NAMED })
    await store.markUnusable(hash, await identityOf(store, hash))
    noted.length = 0
    const good = bytesOf('shared')
    expect(await store.keep(refOf(good), B, sourceOf(good))).toEqual({ ok: true, stored: true })
    expect(readFileSync(join(root, `${hash}.wasm`))).toEqual(Buffer.from(good))
    expect(await opens(store, hash)).toBe(true)
    expect(store.isUnusable(hash)).toBe(false)
    expect(noted.map((problem) => problem.code)).toEqual(['use-not-recorded'])
    expect(logged.join('\n')).not.toContain('not kept')
    expect((JSON.parse(indexText()) as { libraries: Array<{ usedBy: string[] }> }).libraries[0]?.usedBy).toEqual([A])
  })
})

describe('which copy cannot be used', () => {
  it('is said for one found not to hash to its name, one whose file is gone and one whose file is not the size recorded, and not for a copy that is whole', async () => {
    const { start, root, put, index } = rig()
    const whole = put('whole')
    const wrong = put('wrong')
    put('short')
    index(indexOf([entryOf('whole'), entryOf('wrong'), entryOf('short'), entryOf('lost')]))
    writeFileSync(join(root, `${wrong}.wasm`), corrupted('wrong'))
    truncateSync(join(root, `${hashOf('short')}.wasm`), 6)
    const store = start({ named: NOTHING_NAMED })
    await store.markUnusable(wrong, await identityOf(store, wrong))
    const unusable = (text: string): boolean => store.isUnusable(hashOf(text))
    expect([unusable('whole'), unusable('wrong'), unusable('short'), unusable('lost')]).toEqual([false, true, true, true])
    expect(store.isUnusable(whole)).toBe(false)
    expect(store.isUnusable('cd'.repeat(32))).toBe(false)
  })
})
