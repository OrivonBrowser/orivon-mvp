import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { A, B, NOTHING_NAMED, cleanRigs, bytesOf, entryOf, filesOf, hashOf, indexOf, refOf, rig, sha, sourceOf } from './store-rig.js'
import { cidV0, cidV1 } from './hash-encodings.js'

afterEach(cleanRigs)

const namedAs = (...hashes: string[]) => (): { readonly hashes: ReadonlySet<string>, readonly blind: boolean } => ({ hashes: new Set(hashes), blind: false })
const digestOf = (text: string): Buffer => Buffer.from(hashOf(text), 'hex')
/** The index with `rawValue` (JSON text) as a key of the entry for 'listed' that this build does not know. */
const withKey = (rawValue: string): string => `{"version":1,"libraries":[${JSON.stringify(entryOf('listed')).slice(0, -1)},"pinned":${rawValue}}]}`

describe('the copies nothing names', () => {
  it('removes a copy nothing names, and a half-written file, and keeps the copy the index lists', () => {
    const { start, put, index, wasm, root } = rig()
    put('listed')
    put('stray')
    writeFileSync(join(root, `${'12'.repeat(32)}.wasm.4242.7.tmp`), 'half')
    index(indexOf([entryOf('listed')]))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed'))
    expect(existsSync(join(root, `${'12'.repeat(32)}.wasm.4242.7.tmp`))).toBe(false)
    expect(store.status()).toEqual({ blocked: false, full: false, kept: 0, leftInPlace: 0, byDoubt: 0 })
  })

  it.each([
    ['no way to ask what the integrations name', undefined],
    ['the integrations\' records could not be told', () => undefined],
    ['a value in the integrations\' records that could encode a hash it cannot read', () => ({ hashes: new Set<string>(), blind: true })]
  ])('removes no copy with %s, and counts it', (_name, named) => {
    const { start, put, index, wasm, logged } = rig()
    put('stray one')
    put('stray two')
    index(indexOf([]))
    const store = start(named === undefined ? {} : { named })
    expect(wasm()).toEqual(filesOf('stray one', 'stray two'))
    expect(store.status()).toMatchObject({ leftInPlace: 2, byDoubt: 2 })
    expect(logged.join('\n')).toContain('copies left in place that no readable entry names: 2')
  })

  it('keeps a copy that a record of the integrations names, and removes one it does not', () => {
    const { start, put, index, wasm } = rig()
    put('used by an integration')
    put('stray')
    index(indexOf([]))
    const store = start({ named: namedAs(hashOf('used by an integration')) })
    expect(wasm()).toEqual(filesOf('used by an integration'))
    expect(store.status()).toMatchObject({ leftInPlace: 1, byDoubt: 0 })
  })

  it('asks the integrations once, and only when a copy is left to judge', () => {
    let asked = 0
    const named = (): { readonly hashes: ReadonlySet<string>, readonly blind: boolean } => { asked += 1; return { hashes: new Set(), blind: false } }
    const held = rig()
    held.put('listed')
    held.index(indexOf([entryOf('listed')]))
    held.start({ named })
    expect(asked).toBe(0)
    const strays = rig()
    for (const text of ['one', 'two', 'three']) strays.put(text)
    strays.index(indexOf([]))
    strays.start({ named })
    expect(asked).toBe(1)
  })
})

describe('the copies the index names without a readable entry', () => {
  it.each([
    ['a key of an entry that this build does not know', (hash: string) => indexOf([entryOf('listed', { pinnedBy: { copy: hash } })])],
    ['a member of the file that this build does not know', (hash: string) => indexOf([entryOf('listed')], { mirror: [hash] })],
    ['an entry that this build cannot read', (hash: string) => indexOf([entryOf('listed'), { id: 5, digest: hash }])],
    ['the copies it inherited', (hash: string) => indexOf([entryOf('listed')], { inherited: [hash] })]
  ])('keeps a copy that names itself in %s, through a save and a restart', async (_name, indexFor) => {
    const { start, put, index, wasm } = rig()
    put('listed')
    const lonely = put('lonely')
    put('stray')
    index(indexFor(lonely))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'lonely'))
    expect(store.status()).toMatchObject({ leftInPlace: 1, byDoubt: 0 })
    await store.noteUse(hashOf('listed'), B)
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'lonely'))
  })

  it.each([
    ['in capitals', (digest: Buffer) => `"${digest.toString('hex').toUpperCase()}"`],
    ['after sha256:', (digest: Buffer) => `"sha256:${digest.toString('hex')}"`],
    ['as a multihash', (digest: Buffer) => `"1220${digest.toString('hex')}"`],
    ['as an integrity value', (digest: Buffer) => `"sha256-${digest.toString('base64')}"`],
    ['as base64', (digest: Buffer) => `"${digest.toString('base64')}"`],
    ['as base64url', (digest: Buffer) => `"${digest.toString('base64url')}"`],
    ['as a CIDv1 of raw bytes', (digest: Buffer) => `"${cidV1(digest)}"`],
    ['as a CIDv0', (digest: Buffer) => `"${cidV0(digest)}"`],
    ['as JSON escapes', (digest: Buffer) => `"${[...digest.toString('hex')].map((char) => `\\u00${char.charCodeAt(0).toString(16)}`).join('')}"`],
    ['as an item of a list', (digest: Buffer) => `["x",["${digest.toString('hex')}"]]`]
  ])('keeps a copy that an unknown key of an entry writes %s', (_name, written) => {
    const { start, put, index, wasm } = rig()
    put('listed')
    put('lonely')
    put('stray')
    index(withKey(written(digestOf('lonely'))))
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'lonely'))
  })

  it('keeps every copy while an entry kept as written holds a value that could encode a hash it cannot read, though the entry also writes hashes it can', () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    put('in hex')
    put('in a cid')
    put('in neither')
    const kept = { id: 5, first: hashOf('in hex'), cid: cidV1(digestOf('in a cid')), unread: 'z'.repeat(52) }
    index(indexOf([entryOf('listed'), kept]))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'in hex', 'in a cid', 'in neither'))
    expect(store.status()).toMatchObject({ leftInPlace: 3, byDoubt: 1 })
  })

  it('removes the copy nothing names when an entry kept as written holds no such value, since it then names what it names', () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    put('in hex')
    put('in neither')
    index(indexOf([entryOf('listed'), { id: 5, first: hashOf('in hex'), note: 'a few words, none long' }]))
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'in hex'))
  })

  it('does not take a null, a number or a word kept as written for a reason to keep anything', () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    put('stray')
    index(indexOf([entryOf('listed'), null, 7, 'a word']))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed'))
    expect(store.status()).toMatchObject({ kept: 3, leftInPlace: 0, byDoubt: 0 })
  })

  it('does not take a longer run of hexadecimal digits for the hash of a copy, and keeps every copy since it cannot tell what the run encodes', () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    const lonely = put('lonely')
    index(indexOf([entryOf('listed')], { mirror: `${lonely}${'0'.repeat(8)}` }))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'lonely'))
    expect(store.status()).toMatchObject({ leftInPlace: 1, byDoubt: 1 })
  })
})

describe('a copy of the index set aside', () => {
  it.each([
    'index.json.corrupt',
    'index.json.corrupt-1793900000',
    'index.json.1793900000.corrupt',
    'index.json.bak'
  ])('keeps a copy that %s names, whatever shape the text has', (name) => {
    const { start, put, index, aside, wasm } = rig()
    put('listed')
    const lonely = put('lonely')
    put('stray')
    index(indexOf([entryOf('listed')]))
    aside(name, `not even JSON, the copies were: ["sha256-${Buffer.from(lonely, 'hex').toString('base64')}"]`)
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'lonely'))
    expect(store.status()).toMatchObject({ leftInPlace: 1, byDoubt: 0 })
  })

  it('keeps every copy when one set aside cannot be told: a folder of that name, text past the size read, or UTF-16 without its mark', () => {
    for (const make of [
      (root: string) => { mkdirSync(join(root, 'index.json.old')) },
      (root: string) => { writeFileSync(join(root, 'index.json.old'), ` ${'x'.repeat(9 * 1024 * 1024)}`) },
      (root: string) => { writeFileSync(join(root, 'index.json.old'), Buffer.from('{"copies":[]}', 'utf16le')) }
    ]) {
      const { start, put, index, wasm, root } = rig()
      put('listed')
      put('stray')
      index(indexOf([entryOf('listed')]))
      make(root)
      const store = start({ named: NOTHING_NAMED })
      expect(wasm()).toEqual(filesOf('listed', 'stray'))
      expect(store.status()).toMatchObject({ leftInPlace: 1, byDoubt: 1 })
    }
  })

  it('keeps every copy when one set aside holds a value that could encode a hash it cannot read', () => {
    const { start, put, index, aside, wasm } = rig()
    put('listed')
    put('stray')
    index(indexOf([entryOf('listed')]))
    aside('index.json.corrupt', JSON.stringify({ copies: ['q'.repeat(60)] }))
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'stray'))
  })

  it('names the copy in every file of the set-aside copies, not only the first', () => {
    const { start, put, index, aside, wasm } = rig()
    put('listed')
    const one = put('named by the first')
    const two = put('named by the second')
    put('stray')
    index(indexOf([entryOf('listed')]))
    aside('index.json.corrupt', one)
    aside('index.json.corrupt-2', two)
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'named by the first', 'named by the second'))
  })
})

describe('no index', () => {
  it('removes nothing, writes nothing, and says every copy was left by doubt', () => {
    const { start, put, wasm, root, logged } = rig()
    for (const text of ['one', 'two', 'three']) put(text)
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('one', 'two', 'three'))
    expect(existsSync(join(root, 'index.json'))).toBe(false)
    expect(store.status()).toMatchObject({ blocked: false, leftInPlace: 3, byDoubt: 3 })
    expect(logged.join('\n')).toContain('copies left in place that no readable entry names: 3')
  })

  it('records the copies beside it as inherited when it first writes an index, and no later start removes one', async () => {
    const { start, put, wasm, indexText } = rig()
    const old = [put('old one'), put('old two')].sort()
    const first = start({ named: NOTHING_NAMED })
    const bytes = bytesOf('kept now')
    expect(await first.keep(refOf(bytes), A, sourceOf(bytes))).toEqual({ ok: true, stored: true })
    const inherited = (): string[] => (JSON.parse(indexText()) as { inherited: string[] }).inherited.slice().sort()
    expect(inherited()).toEqual(old)
    const expected = ['old one', 'old two', 'kept now']
    for (let restart = 0; restart < 3; restart += 1) {
      const store = start({ named: NOTHING_NAMED })
      expect(wasm()).toEqual(filesOf(...expected))
      expect(store.status()).toMatchObject({ leftInPlace: 2, byDoubt: 0 })
      const text = `kept later ${String(restart)}`
      const more = bytesOf(text)
      await store.keep(refOf(more, `later${String(restart)}`), B, sourceOf(more))
      expected.push(text)
    }
    expect(inherited()).toEqual(old)
  })

  it('writes no inherited list when no copy lay beside it', async () => {
    const { start, indexText } = rig()
    const store = start()
    const bytes = bytesOf('first')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    expect(JSON.parse(indexText())).not.toHaveProperty('inherited')
  })

  it('lets only an explicit removal take an inherited copy', async () => {
    const { start, put, wasm, indexText } = rig()
    put('old one')
    put('old two')
    const store = start({ named: NOTHING_NAMED })
    const bytes = bytesOf('kept now')
    await store.keep(refOf(bytes), A, sourceOf(bytes))
    expect(await store.remove(sha(bytesOf('not held at all')))).toBe(false)
    expect(await store.remove(hashOf('old one'))).toBe(true)
    expect(wasm()).toEqual(filesOf('old two', 'kept now'))
    expect((JSON.parse(indexText()) as { inherited: string[] }).inherited).toEqual([hashOf('old two')])
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('old two', 'kept now'))
  })
})

describe('a removal', () => {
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

  it('removes the file of a copy a person removes, though a copy of the index set aside names it', async () => {
    const { start, put, index, aside, wasm } = rig()
    put('listed')
    index(indexOf([entryOf('listed')]))
    aside('index.json.corrupt', hashOf('listed'))
    const store = start({ named: NOTHING_NAMED })
    expect(await store.remove(hashOf('listed'))).toBe(true)
    expect(wasm()).toEqual([])
  })
})

describe('forgetting a site', () => {
  it('removes the file of a copy the site alone used, once the index without it is written', async () => {
    const { start, put, index, wasm, indexText } = rig()
    put('listed')
    put('shared')
    index(indexOf([entryOf('listed'), entryOf('shared', { usedBy: [A, B] })]))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(wasm()).toEqual(filesOf('shared'))
    expect(JSON.stringify(JSON.parse(indexText()))).not.toContain(hashOf('listed'))
  })

  it.each([
    ['a key of another entry that stays', (hash: string) => indexOf([entryOf('listed'), entryOf('other', { pinnedBy: hash, usedBy: [A, B] })])],
    ['a member of the file', (hash: string) => indexOf([entryOf('listed')], { mirror: { copy: hash } })],
    ['an entry kept as written', (hash: string) => indexOf([entryOf('listed'), { id: 5, copy: hash }])]
  ])('leaves the file of a copy the index still names in %s', async (_name, indexFor) => {
    const { start, put, index, wasm } = rig()
    const listed = put('listed')
    index(indexFor(listed))
    const store = start({ named: NOTHING_NAMED })
    await store.forgetSite(A)
    expect(store.list().map((row) => row.sha256).includes(listed)).toBe(false)
    expect(wasm()).toEqual(filesOf('listed'))
  })

  it('leaves the file when a copy of the index set aside names it, or an entry kept as written could name any', async () => {
    for (const make of [
      (rigged: ReturnType<typeof rig>) => { rigged.aside('index.json.corrupt', hashOf('listed')) },
      (rigged: ReturnType<typeof rig>) => { rigged.index(indexOf([entryOf('listed'), { id: 5, other: 'z'.repeat(52) }])) }
    ]) {
      const rigged = rig()
      rigged.put('listed')
      rigged.index(indexOf([entryOf('listed')]))
      make(rigged)
      const store = rigged.start({ named: NOTHING_NAMED })
      await store.forgetSite(A)
      expect(rigged.wasm()).toEqual(filesOf('listed'))
    }
  })
})

describe('a folder where a file is expected', () => {
  it('skips a copy and a half-written file that are folders, says so, and does not throw', () => {
    const { start, put, index, wasm, root, logged } = rig()
    put('listed')
    mkdirSync(join(root, `${'ab'.repeat(32)}.wasm`))
    mkdirSync(join(root, `${'cd'.repeat(32)}.wasm.1.1.tmp`))
    index(indexOf([entryOf('listed')]))
    expect(() => start({ named: NOTHING_NAMED })).not.toThrow()
    expect(existsSync(join(root, `${'ab'.repeat(32)}.wasm`))).toBe(true)
    expect(existsSync(join(root, `${'cd'.repeat(32)}.wasm.1.1.tmp`))).toBe(true)
    expect(logged.join('\n')).toContain(`[libraries] ${'ab'.repeat(32)}.wasm is a folder and is left alone`)
    expect(wasm()).toContain(`${hashOf('listed')}.wasm`)
  })
})

describe('what the store tells diagnostics', () => {
  it('notes the entries it keeps and the copies it left, with their counts, once at start', () => {
    const { start, put, index, noted } = rig()
    put('listed')
    put('left')
    index(indexOf([entryOf('listed'), null, 7], { mirror: hashOf('left') }))
    start({ named: NOTHING_NAMED })
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'libraries', code: 'entries-kept' })
    expect(noted[0]?.summary).toContain('keeps 2 entries')
    expect(noted[0]?.summary).toContain('leaves 1 copy in place')
  })

  it('notes nothing when the index reads whole and everything is accounted for', () => {
    const { start, put, index, noted } = rig()
    put('listed')
    index(indexOf([entryOf('listed')]))
    start({ named: NOTHING_NAMED })
    expect(noted).toEqual([])
  })

  it('does not put a hash, an address or a path into a note', () => {
    const { start, put, index, noted, root } = rig()
    put('left')
    index(indexOf([entryOf('listed', { usedBy: [A] }), null], { mirror: hashOf('left') }))
    start({ named: NOTHING_NAMED })
    const words = JSON.stringify(noted)
    expect(words).not.toContain(hashOf('left'))
    expect(words).not.toContain(A)
    expect(words).not.toContain(root)
  })
})
