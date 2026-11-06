import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { A, B, NOTHING_NAMED, cleanRigs, entryOf, filesOf, hashOf, indexOf, namedAs, rig } from './store-rig.js'

afterEach(cleanRigs)

const C = 'https://c.example'
const entriesOf = (text: string): Array<Record<string, unknown>> => (JSON.parse(text) as { libraries: Array<Record<string, unknown>> }).libraries

describe('forgetting a site', () => {
  it('removes the file of a copy the site alone used, once the index without it is written, when nothing is in doubt', async () => {
    const { start, put, index, wasm, indexText } = rig()
    put('listed')
    put('shared')
    index(indexOf([entryOf('listed'), entryOf('shared', { usedBy: [A, B] })]))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(wasm()).toEqual(filesOf('shared'))
    expect(indexText()).not.toContain(hashOf('listed'))
    expect(entriesOf(indexText()).map((entry) => entry['usedBy'])).toEqual([[B]])
  })

  it('leaves the file of a copy that a record of the integrations names, or that they cannot rule out', async () => {
    for (const named of [namedAs(hashOf('listed')), () => ({ hashes: new Set<string>(), blind: true }), () => undefined, undefined]) {
      const { start, put, index, wasm, indexText } = rig()
      put('listed')
      index(indexOf([entryOf('listed')]))
      const store = start(named === undefined ? {} : { named })
      await store.forgetSite(A)
      expect(wasm()).toEqual(filesOf('listed'))
      expect(store.list()).toEqual([])
      expect(entriesOf(indexText())).toEqual([])
      expect(store.status().unlisted.count).toBe(1)
    }
  })

  it.each([
    ['a key of another entry that stays', (hash: string) => indexOf([entryOf('listed'), entryOf('other', { pinnedBy: hash, usedBy: [A, B] })])],
    ['a member of the file', (hash: string) => indexOf([entryOf('listed')], { mirror: { copy: hash } })],
    ['an entry kept as written', (hash: string) => indexOf([entryOf('listed'), { id: 5, copy: hash }])],
    ['an entry kept as written that names it in a form nothing here reads', (hash: string) => indexOf([entryOf('listed'), { id: 5, copy: [...Buffer.from(hash, 'hex')] }])],
    ['an element of the inherited list this build does not read', (hash: string) => indexOf([entryOf('listed')], { inherited: [{ sha256: hash }] })]
  ])('leaves the file of a copy the index may still name in %s', async (_name, indexFor) => {
    const { start, put, index, wasm } = rig()
    const listed = put('listed')
    index(indexFor(listed))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(store.list().map((row) => row.sha256).includes(listed)).toBe(false)
    expect(wasm()).toEqual(filesOf('listed'))
  })

  it('leaves the file when a copy of the index is set aside, whatever it holds', async () => {
    const { start, put, index, aside, wasm } = rig()
    put('listed')
    index(indexOf([entryOf('listed')]))
    aside('index.json.corrupt', 'nothing like a hash')
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(wasm()).toEqual(filesOf('listed'))
  })

  it('leaves the file of a copy whose entry has a key this build does not know, and still has it after a restart that sweeps', async () => {
    const { start, put, index, wasm, indexText } = rig()
    const listed = put('listed')
    put('companion')
    index(indexOf([entryOf('listed', { heldBy: ['https://b.example'], companion: hashOf('companion') })]))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(wasm()).toEqual(filesOf('companion', 'listed'))
    expect(indexText()).not.toContain('heldBy')
    for (let again = 0; again < 2; again += 1) start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('companion', 'listed'))
    expect((JSON.parse(indexText()) as { inherited: string[] }).inherited.sort()).toEqual([listed, hashOf('companion')].sort())
  })
})

describe('a repeat of a hash when a site is forgotten', () => {
  const twice = (second: Record<string, unknown>): string => indexOf([entryOf('twice'), entryOf('twice', { id: 'lib.other', ...second })])

  it('is not dropped while it names a site that is not forgotten, and the copy stays for that site across a restart', async () => {
    const { start, put, index, indexText, wasm } = rig()
    put('twice')
    index(twice({ usedBy: [B] }))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(wasm()).toEqual(filesOf('twice'))
    expect(store.list().map((row) => row.usedBy)).toEqual([[B]])
    expect(entriesOf(indexText()).map((entry) => [entry['id'], entry['usedBy']])).toEqual([['lib.sqlite3', [B]], ['lib.other', [B]]])
    const again = start({ named: NOTHING_NAMED })
    expect(again.list().map((row) => row.usedBy)).toEqual([[B]])
    expect(wasm()).toEqual(filesOf('twice'))
    await again.forgetSite(B)
    expect(wasm()).toEqual([])
    expect(entriesOf(indexText())).toEqual([])
    expect(start({ named: NOTHING_NAMED }).list()).toEqual([])
  })

  it('is written again without the site when the copy keeps other users, and keeps its keys', async () => {
    const { start, put, index, indexText } = rig()
    put('twice')
    index(twice({ usedBy: [A, C], pinned: { by: 'later' } }))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    const kept = entriesOf(indexText())
    expect(kept).toHaveLength(2)
    expect(kept[1]).toMatchObject({ id: 'lib.other', usedBy: [C], pinned: { by: 'later' } })
    expect(store.list().map((row) => row.usedBy)).toEqual([[C]])
  })

  it('goes with the entry when the site was the only one either named, so a Delete holds after a restart', async () => {
    const { start, put, index, wasm } = rig()
    put('twice')
    index(twice({}))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(wasm()).toEqual([])
    const again = start({ named: NOTHING_NAMED })
    expect(again.list()).toEqual([])
    expect(again.status().kept).toBe(0)
  })

  it('is judged over every entry that names the hash, one past the copies the store keeps among them', async () => {
    const { start, put, index, wasm } = rig()
    put('past the cap')
    const fillers = Array.from({ length: 256 }, (_value, n) => entryOf(`module ${String(n)}`, { usedBy: [C] }))
    index(JSON.stringify({ version: 1, libraries: [...fillers, entryOf('past the cap', { usedBy: [A, B] })] }))
    const store = start({ named: NOTHING_NAMED })
    expect(store.status().kept).toBe(1)
    await store.forgetSite(A)
    expect(wasm()).toEqual(filesOf('past the cap'))
    expect(store.status().kept).toBe(1)
    await store.forgetSite(B)
    expect(store.status().kept).toBe(0)
    expect(wasm()).toEqual([])
  })
})

describe('a copy kept in doubt when a site is forgotten', () => {
  it('is protected from the sweep that follows when the entry that kept it in doubt went with the site', async () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    put('named by a key')
    index(indexOf([entryOf('listed', { heldBy: hashOf('named by a key') })]))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    start({ named: NOTHING_NAMED })
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'named by a key'))
  })

  it('does not stand in the way of a forget when it would make the index too large to write', async () => {
    const { start, put, index, wasm, indexText } = rig()
    put('listed')
    for (let n = 0; n < 3; n += 1) put(`other ${String(n)}`)
    const limit = 8 * 1024 * 1024
    const made = (filler: number): string => `{"version":1,"libraries":[${JSON.stringify(entryOf('listed', { heldBy: 'x' }))}],"filler":"${'x'.repeat(filler)}"}`
    index(made(limit - 10 - made(0).length))
    const store = start({ named: NOTHING_NAMED })
    await expect(store.forgetSite(A)).resolves.toBeUndefined()
    expect(store.list()).toEqual([])
    expect(Buffer.byteLength(indexText())).toBeLessThanOrEqual(limit)
    expect(wasm()).toContain(`${hashOf('listed')}.wasm`)
  })
})

describe('a removal by the person', () => {
  it('drops the entry and every repeat, and writes the index before it removes the file', async () => {
    const { start, put, index, indexText, wasm } = rig()
    put('twice')
    index(indexOf([entryOf('twice'), entryOf('twice', { id: 'lib.other', usedBy: [B] })]))
    const store = start({ named: NOTHING_NAMED })
    expect(await store.remove(hashOf('twice'))).toBe(true)
    expect(wasm()).toEqual([])
    expect(entriesOf(indexText())).toEqual([])
    expect(start({ named: NOTHING_NAMED }).list()).toEqual([])
  })

  it('leaves the file of a copy the index still names in a part it keeps as written, and removes it once nothing does', async () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    put('other')
    index(indexOf([entryOf('listed'), entryOf('other', { pinnedBy: hashOf('listed') })]))
    const store = start({ named: NOTHING_NAMED })
    expect(await store.remove(hashOf('listed'))).toBe(true)
    expect(wasm()).toEqual(filesOf('listed', 'other'))
    expect(store.list().map((row) => row.sha256)).toEqual([hashOf('other')])
    expect(await store.remove(hashOf('other'))).toBe(true)
    expect(wasm()).toEqual(filesOf('listed'))
  })

  it('removes the file of a copy a person removes, though a copy of the index set aside, a record of the integrations or a kept entry may name it', async () => {
    const { start, put, index, aside, wasm } = rig()
    put('listed')
    index(indexOf([entryOf('listed')], { mirror: 7 }))
    aside('index.json.corrupt', hashOf('listed'))
    const store = start({ named: namedAs(hashOf('listed')) })
    expect(await store.remove(hashOf('listed'))).toBe(true)
    expect(wasm()).toEqual([])
  })

  it('writes the index before it removes the file, so a write that fails leaves both as they were', async () => {
    const { start, put, index, wasm, root } = rig()
    put('held')
    index(indexOf([entryOf('held')]))
    const store = start({ named: NOTHING_NAMED })
    rmSync(join(root, 'index.json'))
    mkdirSync(join(root, 'index.json'))
    await expect(store.remove(hashOf('held'))).rejects.toThrow()
    expect(wasm()).toEqual(filesOf('held'))
    expect(store.list()).toHaveLength(1)
    await expect(store.forgetSite(A)).rejects.toThrow()
    expect(wasm()).toEqual(filesOf('held'))
    expect(store.list()).toHaveLength(1)
  })

  it('protects the copies beside it from the sweep when the entry removed held keys that may have named them', async () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    put('named by a key')
    index(indexOf([entryOf('listed', { heldBy: hashOf('named by a key') })]))
    const store = start({ named: NOTHING_NAMED })
    expect(await store.remove(hashOf('listed'))).toBe(true)
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('named by a key'))
  })
})
