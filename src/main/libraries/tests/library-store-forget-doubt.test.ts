import { afterEach, describe, expect, it } from 'vitest'
import { MAX_USED_BY } from '../library-index.js'
import { A, B, NOTHING_NAMED, bytesOf, cleanRigs, entryOf, filesOf, hashOf, indexOf, refOf, rig, sourceOf } from './store-rig.js'

afterEach(cleanRigs)

const entriesOf = (text: string): Array<Record<string, unknown>> => (JSON.parse(text) as { libraries: Array<Record<string, unknown>> }).libraries
/** The hash as a list of bytes: a form `hash-names.ts` does not read, so that nothing but a protection written into the index can keep the copy. */
const asBytes = (hash: string): number[] => [...Buffer.from(hash, 'hex')]
const LIMIT = 8 * 1024 * 1024

/** An index of `entries` and one more entry of filler, made `room` bytes short of the size this build reads. */
function indexWithRoom (entries: readonly unknown[], room: number): string {
  const made = (filler: number): string => indexOf([...entries, 'x'.repeat(filler)])
  return made(LIMIT - room - made(0).length)
}

describe('a copy the store inherited when a site is forgotten', () => {
  it('is never removed by a deletion, though a site came to use it after the index was moved away, and a restart does not take it', async () => {
    const { start, put, wasm, indexText } = rig()
    const inherited = put('inherited')
    const store = start({ named: NOTHING_NAMED })
    const other = bytesOf('other')
    await store.keep(refOf(other, 'other'), B, sourceOf(other))
    const own = bytesOf('inherited')
    await store.keep(refOf(own, 'inherited'), A, sourceOf(own))
    expect(store.list().map((row) => row.sha256)).toContain(inherited)
    await store.forgetSite(A)
    expect(store.list().map((row) => row.sha256)).not.toContain(inherited)
    expect(wasm()).toEqual(filesOf('inherited', 'other'))
    expect(indexText()).toContain(inherited)
    const again = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('inherited', 'other'))
    expect(again.status().unlisted.count).toBe(1)
    expect(await again.removeUnlisted()).toMatchObject({ ok: true, removed: 1 })
    expect(wasm()).toEqual(filesOf('other'))
  })

  it('is spared when the index lists it as inherited and as an entry, and only a removal by the person takes it', async () => {
    const { start, put, index, wasm } = rig()
    const listed = put('listed')
    index(indexOf([entryOf('listed')], { inherited: [listed] }))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(wasm()).toEqual(filesOf('listed'))
    expect(store.list()).toEqual([])
    expect(start({ named: NOTHING_NAMED }).status().unlisted.count).toBe(1)
    const again = start({ named: NOTHING_NAMED })
    expect(await again.removeUnlisted()).toMatchObject({ ok: true, removed: 1 })
    expect(wasm()).toEqual([])
  })
})

describe('what an entry names when it goes with a forgotten site', () => {
  it('is still protected from the sweep of the next start when a repeat that names it goes, though the copy it repeats stays', async () => {
    const { start, put, index, wasm, indexText } = rig()
    put('main')
    put('third')
    index(indexOf([entryOf('main', { usedBy: [A, B] }), entryOf('main', { id: 'lib.other', usedBy: [A], needs: asBytes(hashOf('third')) })]))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('main', 'third'))
    await store.forgetSite(A)
    expect(entriesOf(indexText())).toHaveLength(1)
    expect((JSON.parse(indexText()) as { inherited: string[] }).inherited).toEqual([hashOf('third')])
    for (let again = 0; again < 2; again += 1) start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('main', 'third'))
  })

  it('is protected when the repeat that goes is one of a copy that goes with the site', async () => {
    const { start, put, index, wasm } = rig()
    put('main')
    put('third')
    index(indexOf([entryOf('main'), entryOf('main', { id: 'lib.other', usedBy: [A], needs: asBytes(hashOf('third')) })]))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    for (let again = 0; again < 2; again += 1) start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('main', 'third'))
  })

  it('is not left unprotected when the index could not hold the protection: the change is refused, nothing is dropped, and it is said', async () => {
    const { start, put, index, wasm, indexText, logged, noted } = rig()
    put('main')
    for (let n = 0; n < 40; n += 1) put(`beside ${String(n)}`)
    const text = indexWithRoom([entryOf('main', { usedBy: [A, B] }), entryOf('main', { id: 'lib.other', usedBy: [A], needs: asBytes(hashOf('beside 0')) })], 200)
    index(text)
    const store = start({ named: NOTHING_NAMED })
    await expect(store.forgetSite(A)).resolves.toBeUndefined()
    expect(indexText()).toBe(text)
    expect(store.list().map((row) => row.usedBy)).toEqual([[A, B]])
    expect(wasm()).toHaveLength(41)
    expect(logged.join('\n')).toContain('no room')
    expect(noted.map((problem) => problem.code)).toContain('no-room-to-protect')
    expect(start({ named: NOTHING_NAMED }).list().map((row) => row.usedBy)).toEqual([[A, B]])
  })

  it('makes a removal by the person refuse in the same case, so that the entry and the keys it holds stay', async () => {
    const { start, put, index, wasm, indexText } = rig()
    put('main')
    for (let n = 0; n < 40; n += 1) put(`beside ${String(n)}`)
    const text = indexWithRoom([entryOf('main', { needs: asBytes(hashOf('beside 0')) })], 200)
    index(text)
    const store = start({ named: NOTHING_NAMED })
    await expect(store.remove(hashOf('main'))).rejects.toThrow()
    expect(indexText()).toBe(text)
    expect(wasm()).toHaveLength(41)
    expect(store.list()).toHaveLength(1)
  })
})

describe('what a deleted site leaves in the report', () => {
  it('says how many copies were left in place, with no address, hash or path, and nothing when every copy went', async () => {
    const { start, put, index, noted, root } = rig()
    put('left one')
    put('left two')
    index(indexOf([entryOf('left one'), entryOf('left two')], { mirror: 7 }))
    const store = start({ named: NOTHING_NAMED })
    noted.length = 0
    await store.forgetSite(A)
    expect(noted.map((problem) => problem.code)).toEqual(['copies-spared'])
    const words = JSON.stringify(noted)
    expect(noted[0]?.summary).toContain('2 copies')
    for (const word of [A, root, hashOf('left one'), '://']) expect(words).not.toContain(word)
    const clean = rig()
    clean.put('gone')
    clean.index(indexOf([entryOf('gone')]))
    const quiet = clean.start({ named: NOTHING_NAMED })
    clean.noted.length = 0
    await quiet.forgetSite(A)
    expect(clean.noted).toEqual([])
  })

  it('says in the log that a copy was left because it is inherited, not because something is in doubt', async () => {
    const { start, put, index, logged, noted } = rig()
    const listed = put('listed')
    index(indexOf([entryOf('listed')], { inherited: [listed] }))
    const store = start({ named: NOTHING_NAMED })
    noted.length = 0
    await store.forgetSite(A)
    expect(logged.join('\n')).toContain('inherited')
    expect(noted.map((problem) => problem.code)).toEqual(['copies-spared'])
  })
})

describe('the sites of a copy after a site is forgotten', () => {
  it('stay under the number the index reads, so that the record is still read at the next start', async () => {
    const { start, put, index } = rig()
    put('crowded')
    const sites = (from: number, count: number): string[] => Array.from({ length: count }, (_value, n) => `https://site-${String(from + n)}.example`)
    index(indexOf([entryOf('crowded', { usedBy: [A] }), entryOf('crowded', { id: 'lib.two', usedBy: sites(0, MAX_USED_BY) }), entryOf('crowded', { id: 'lib.three', usedBy: sites(MAX_USED_BY, MAX_USED_BY) })]))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    const kept = store.list()
    expect(kept).toHaveLength(1)
    expect(kept[0]?.usedBy.length).toBeLessThanOrEqual(MAX_USED_BY)
    expect(start({ named: NOTHING_NAMED }).list()).toHaveLength(1)
  })
})
