import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { A, B, NOTHING_NAMED, cleanRigs, bytesOf, entryOf, filesOf, hashOf, indexOf, namedAs, refOf, rig, sourceOf } from './store-rig.js'
import { base58, cidV1 } from './hash-encodings.js'
import { codeOf } from '../library-sweep.js'

afterEach(cleanRigs)

const digestOf = (text: string): Buffer => Buffer.from(hashOf(text), 'hex')

/** The text of a module whose digest passes `test`, so that the copy made of it is written the way the test needs. */
function textWhere (test: (digest: Buffer) => boolean): string {
  for (let n = 0; ; n += 1) {
    const text = `search ${String(n)}`
    if (test(digestOf(text))) return text
  }
}
const SLASHED = textWhere((digest) => digest.toString('base64').includes('/'))
const SHORT = textWhere((digest) => base58(digest).length === 43)

describe('the copies nothing names, when nothing is in doubt', () => {
  it('removes a copy nothing names, and a half-written file, and keeps the copy the index lists', () => {
    const { start, put, index, wasm, root } = rig()
    put('listed')
    put('stray')
    writeFileSync(join(root, `${'12'.repeat(32)}.wasm.4242.7.tmp`), 'half')
    index(indexOf([entryOf('listed')]))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed'))
    expect(existsSync(join(root, `${'12'.repeat(32)}.wasm.4242.7.tmp`))).toBe(false)
    expect(store.status()).toEqual({ blocked: false, full: null, kept: 0, leftInPlace: 0, byDoubt: 0, doubts: [], unlisted: { count: 0, bytes: 0 } })
  })

  it.each([
    ['no way to ask what the integrations name', undefined],
    ['the integrations\' records could not be told', () => undefined],
    ['a record of the integrations in doubt', () => ({ hashes: new Set<string>(), blind: true })]
  ])('removes no copy with %s, and counts it', (_name, named) => {
    const { start, put, index, wasm, logged } = rig()
    put('stray one')
    put('stray two')
    index(indexOf([]))
    const store = start(named === undefined ? {} : { named })
    expect(wasm()).toEqual(filesOf('stray one', 'stray two'))
    expect(store.status()).toMatchObject({ leftInPlace: 2, byDoubt: 2, doubts: ['records'], unlisted: { count: 2 } })
    expect(logged.join('\n')).toContain('copies in the folder that the list does not show: 2; left only because something is in doubt: 2')
  })

  it('keeps a copy that a record of the integrations names, and removes one it does not', () => {
    const { start, put, index, wasm } = rig()
    put('used by an integration')
    put('stray')
    index(indexOf([]))
    const store = start({ named: namedAs(hashOf('used by an integration')) })
    expect(wasm()).toEqual(filesOf('used by an integration'))
    expect(store.status()).toMatchObject({ leftInPlace: 1, byDoubt: 0, doubts: [] })
  })

  it('asks the integrations once, and only when a copy is left to judge and nothing else is in doubt', () => {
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
    const doubtful = rig()
    doubtful.put('stray')
    doubtful.index(indexOf([entryOf('listed'), null]))
    doubtful.start({ named })
    expect(asked).toBe(1)
  })
})

describe('a doubt in the index leaves every copy that no readable entry lists where it is', () => {
  /** The ways an index can hold something it cannot read; each writes the hash of the copy `lonely` in the form the name says, or in none. */
  const doubts: Array<{ readonly name: string, readonly indexFor: (lonely: string) => string, readonly doubt: string, readonly text?: string }> = [
    { name: 'a number kept as written', indexFor: () => indexOf([entryOf('listed'), 7]), doubt: 'entries' },
    { name: 'a null kept as written', indexFor: () => indexOf([entryOf('listed'), null]), doubt: 'entries' },
    { name: 'an entry of another shape that names the hash in hexadecimal', indexFor: (lonely) => indexOf([entryOf('listed'), { id: 5, digest: lonely }]), doubt: 'entries' },
    { name: 'an entry that holds the hash as a Buffer written as JSON', indexFor: (lonely) => indexOf([entryOf('listed'), { id: 5, digest: JSON.parse(JSON.stringify(Buffer.from(lonely, 'hex'))) as unknown }]), doubt: 'entries' },
    { name: 'an entry that holds the hash as a list of bytes', indexFor: (lonely) => indexOf([entryOf('listed'), { id: 5, digest: [...Buffer.from(lonely, 'hex')] }]), doubt: 'entries' },
    { name: 'an entry that holds two forms of hashes in one run', indexFor: (lonely) => indexOf([entryOf('listed'), { id: 5, mixed: `/ipfs/${cidV1(Buffer.from(hashOf('listed'), 'hex'))}/z${base58(Buffer.from(lonely, 'hex'))}` }]), doubt: 'entries' },
    { name: 'an entry that holds the hash in base64 with a slash after a path', indexFor: (lonely) => indexOf([entryOf('listed'), { id: 5, path: `libs/${Buffer.from(lonely, 'hex').toString('base64')}` }]), doubt: 'entries', text: SLASHED },
    { name: 'an entry that holds the hash as 43 characters of base58', indexFor: (lonely) => indexOf([entryOf('listed'), { id: 5, key: base58(Buffer.from(lonely, 'hex')) }]), doubt: 'entries', text: SHORT },
    { name: 'an entry that holds a value nothing here reads', indexFor: () => indexOf([entryOf('listed'), { id: 5, other: { deep: ['value'] } }]), doubt: 'entries' },
    { name: 'a readable repeat of a hash', indexFor: () => indexOf([entryOf('listed'), entryOf('listed', { id: 'lib.other' })]), doubt: 'entries' },
    { name: 'a key of a readable entry that this build does not know', indexFor: (lonely) => indexOf([entryOf('listed', { pinnedBy: { copy: lonely } })]), doubt: 'keys' },
    { name: 'a key of a readable entry that holds a number', indexFor: () => indexOf([entryOf('listed', { pinned: 5 })]), doubt: 'keys' },
    { name: 'a member of the file that this build does not know', indexFor: (lonely) => indexOf([entryOf('listed')], { mirror: [lonely] }), doubt: 'members' },
    { name: 'a member of the file that is a number', indexFor: () => indexOf([entryOf('listed')], { generation: 12 }), doubt: 'members' },
    { name: 'an element of the inherited list that is an object', indexFor: (lonely) => indexOf([entryOf('listed')], { inherited: [{ sha256: lonely }] }), doubt: 'inherited' },
    { name: 'an element of the inherited list in capitals', indexFor: (lonely) => indexOf([entryOf('listed')], { inherited: [lonely.toUpperCase()] }), doubt: 'inherited' },
    { name: 'an element of the inherited list in base58', indexFor: (lonely) => indexOf([entryOf('listed')], { inherited: [base58(Buffer.from(lonely, 'hex'))] }), doubt: 'inherited' },
    { name: 'an inherited member that is not a list', indexFor: (lonely) => indexOf([entryOf('listed')], { inherited: { copy: lonely } }), doubt: 'members' }
  ]

  it.each(doubts)('with $name: nothing is removed, through a save and a restart', async ({ indexFor, doubt, text }) => {
    const { start, put, index, wasm } = rig()
    put('listed')
    const lonely = put(text ?? 'lonely')
    put('stray')
    index(indexFor(lonely))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', text ?? 'lonely', 'stray'))
    expect(store.status()).toMatchObject({ leftInPlace: 2, byDoubt: 2 })
    expect(store.status().doubts).toContain(doubt)
    await store.noteUse(hashOf('listed'), B)
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', text ?? 'lonely', 'stray'))
  })

  it('counts a copy that a readable entry past the copies the store keeps lists as listed, not as one the list does not show', () => {
    const { start, put, index, wasm } = rig()
    put('past the cap')
    put('stray')
    const fillers = Array.from({ length: 256 }, (_value, n) => entryOf(`module ${String(n)}`))
    index(JSON.stringify({ version: 1, libraries: [...fillers, entryOf('past the cap', { usedBy: [B] })] }))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('past the cap', 'stray'))
    expect(store.status()).toMatchObject({ kept: 1, leftInPlace: 1, byDoubt: 1 })
  })

  it('does not take a null, a number or a word that is nowhere near a hash for nothing: it is kept, and in doubt', () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    put('stray')
    index(indexOf([entryOf('listed'), null, 7, 'a word']))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'stray'))
    expect(store.status()).toMatchObject({ kept: 3, leftInPlace: 1, byDoubt: 1 })
  })
})

describe('the inherited list', () => {
  it('spares the copies it lists that it reads, with nothing else in doubt, and lets the sweep take a copy it does not list', () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    const old = put('old')
    put('stray')
    index(indexOf([entryOf('listed')], { inherited: [old] }))
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'old'))
    expect(store.status()).toMatchObject({ leftInPlace: 1, byDoubt: 0, doubts: [] })
  })

  it('keeps every element of it as written through every save, those this build does not read as well, and in their places', async () => {
    const { start, put, index, indexText, wasm } = rig()
    put('listed')
    const old = put('old')
    const odd = '{"sha256": "ab" , "extra":1.0}'
    index(`{"version":1,"libraries":[${JSON.stringify(entryOf('listed'))}],"inherited":["${old}",${odd},"${hashOf('shouted').toUpperCase()}",7,null,"${old}"]}`)
    const store = start({ named: NOTHING_NAMED })
    await store.noteUse(hashOf('listed'), B)
    const written = indexText()
    expect(written).toContain(`"inherited":["${old}",${odd},"${hashOf('shouted').toUpperCase()}",7,null,"${old}"]`)
    const more = bytesOf('later')
    await store.keep(refOf(more, 'later'), B, sourceOf(more))
    expect(indexText()).toContain(`"inherited":["${old}",${odd},"${hashOf('shouted').toUpperCase()}",7,null,"${old}"]`)
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'old', 'later'))
  })

  it('is kept when the elements it holds are all of a shape this build does not read, and the copies they could name stay for as long as they do', async () => {
    const { start, put, index, wasm } = rig()
    put('listed')
    const old = put('old')
    put('stray')
    index(indexOf([entryOf('listed')], { inherited: [{ sha256: old }] }))
    const store = start({ named: NOTHING_NAMED })
    await store.noteUse(hashOf('listed'), B)
    start({ named: NOTHING_NAMED })
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'old', 'stray'))
  })
})

describe('a copy of the index set aside', () => {
  it.each([
    'index.json.corrupt',
    'index.json.corrupt-1793900000',
    'index.json.1793900000.corrupt',
    'index.json.bak',
    'index.json.'
  ])('leaves every copy where it is while a file named %s lies beside the index, whatever it holds', (name) => {
    for (const text of ['', 'not even JSON', '{"copies":[]}']) {
      const { start, put, index, aside, wasm } = rig()
      put('listed')
      put('lonely')
      put('stray')
      index(indexOf([entryOf('listed')]))
      aside(name, text)
      const store = start({ named: NOTHING_NAMED })
      expect(wasm()).toEqual(filesOf('listed', 'lonely', 'stray'))
      expect(store.status()).toMatchObject({ leftInPlace: 2, byDoubt: 2, doubts: ['index-copy'] })
    }
  })

  it('leaves every copy where it is while a folder of such a name lies there, or the copy cannot be read', () => {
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
      start({ named: NOTHING_NAMED })
      expect(wasm()).toEqual(filesOf('listed', 'stray'))
    }
  })

  it('does not take the temporary file of a write of the index for one', () => {
    const { start, put, index, aside, wasm } = rig()
    put('listed')
    put('stray')
    index(indexOf([entryOf('listed')]))
    aside('index.json.4242.tmp', '{}')
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed'))
  })

  it('stays in doubt at the next start and the one after, until the copy is removed', async () => {
    const { start, put, index, aside, wasm, root } = rig()
    put('listed')
    put('stray')
    index(indexOf([entryOf('listed')]))
    aside('index.json.corrupt', hashOf('stray'))
    const store = start({ named: NOTHING_NAMED })
    await store.noteUse(hashOf('listed'), B)
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'stray'))
    writeFileSync(join(root, 'index.json.corrupt'), '')
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed', 'stray'))
    rmSync(join(root, 'index.json.corrupt'))
    start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('listed'))
  })
})

describe('no index', () => {
  it('removes nothing, writes nothing, and says every copy was left by doubt', () => {
    const { start, put, wasm, root, logged } = rig()
    for (const text of ['one', 'two', 'three']) put(text)
    const store = start({ named: NOTHING_NAMED })
    expect(wasm()).toEqual(filesOf('one', 'two', 'three'))
    expect(existsSync(join(root, 'index.json'))).toBe(false)
    expect(store.status()).toMatchObject({ blocked: false, leftInPlace: 3, byDoubt: 3, doubts: ['no-index'], unlisted: { count: 3 } })
    expect(logged.join('\n')).toContain('copies in the folder that the list does not show: 3')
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
    expect(logged.join('\n')).toContain('[libraries] a copy is a folder and is left alone')
    for (const word of ['ab'.repeat(32), 'cd'.repeat(32), root]) expect(logged.join('\n')).not.toContain(word)
    expect(wasm()).toContain(`${hashOf('listed')}.wasm`)
  })
})

describe('what the store tells diagnostics at start', () => {
  it('notes the entries it keeps and the copies it left, with their counts, once, and why in the detail', () => {
    const { start, put, index, noted } = rig()
    put('listed')
    put('left')
    index(indexOf([entryOf('listed'), null, 7]))
    start({ named: NOTHING_NAMED })
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'libraries', code: 'entries-kept' })
    expect(noted[0]?.summary).toContain('keeps 2 entries')
    expect(noted[0]?.summary).toContain('leaves 1 copy in place')
    expect(noted[0]?.summary).toContain('1 of them by doubt')
    expect(noted[0]?.detail).toContain('entries of the index are kept as written')
  })

  it('says only what is so: no entries kept when only copies were left, and no copies left when only entries were kept', () => {
    const copies = rig()
    copies.put('stray')
    copies.index(indexOf([]))
    copies.start({ named: () => undefined })
    expect(copies.noted).toHaveLength(1)
    expect(copies.noted[0]?.code).toBe('copies-left')
    expect(copies.noted[0]?.summary).toContain('leaves 1 copy in place')
    expect(copies.noted[0]?.summary).not.toContain('entries')
    expect(copies.noted[0]?.summary).not.toContain('keeps 0')
    const entries = rig()
    entries.put('listed')
    entries.index(indexOf([entryOf('listed'), 7]))
    entries.start({ named: NOTHING_NAMED })
    expect(entries.noted).toHaveLength(1)
    expect(entries.noted[0]?.summary).toContain('keeps 1 entry')
    expect(entries.noted[0]?.summary).not.toContain('leaves')
    expect(entries.noted[0]?.summary).not.toContain(' 0 ')
  })

  it('notes nothing when the index reads whole and everything is accounted for', () => {
    const { start, put, index, noted } = rig()
    put('listed')
    index(indexOf([entryOf('listed')]))
    start({ named: NOTHING_NAMED })
    expect(noted).toEqual([])
  })

  it('puts no hash, no address, no path and no word the index holds into a note', () => {
    const { start, put, index, aside, noted, root } = rig()
    const left = put('left')
    const odd = { id: 'lib.secretname', version: '9.9.9', digest: left, origin: 'https://private.example/path', where: root }
    index(indexOf([entryOf('listed', { usedBy: [A, 'https://third.example'] }), odd, null], { mirror: left, note: 'a private remark' }))
    aside('index.json.corrupt', left)
    start({ named: NOTHING_NAMED })
    const words = JSON.stringify(noted)
    expect(noted.length).toBeGreaterThan(0)
    expect(words).not.toMatch(/[0-9a-f]{20}/)
    expect(words).not.toContain('://')
    expect(words).not.toContain(root)
    for (const word of [left, A, B, 'lib.secretname', '9.9.9', 'private.example', 'third.example', 'a private remark', 'secretname', 'index.json.corrupt', 'mirror']) expect(words).not.toContain(word)
  })

  it('is told of a start that finds the list full, and says which way', () => {
    const count = rig()
    count.index(JSON.stringify({ version: 1, libraries: Array.from({ length: 256 }, (_value, n) => entryOf(`module ${String(n)}`)) }))
    count.start({ named: NOTHING_NAMED })
    expect(count.noted.map((problem) => problem.code)).toEqual(['full-at-start'])
    expect(count.noted[0]?.summary).toContain('holds as many copies as it keeps')
    const size = rig()
    size.index(`{"version":1,"libraries":[],"filler":"${'x'.repeat(8 * 1024 * 1024 - 100)}"}`)
    size.start({ named: NOTHING_NAMED })
    expect(size.noted.map((problem) => problem.code)).toContain('full-at-start')
    expect(size.noted.find((problem) => problem.code === 'full-at-start')?.summary).toContain('nearly as large as this version of Orivon reads')
  })
})

describe('the reason a failure is logged with', () => {
  it('is the system code when it has one and otherwise the kind of error, and never what the error says, which may name a file', () => {
    class IndexFull extends Error {}
    expect(codeOf(Object.assign(new Error("EBUSY: the file is in use, unlink '/profile/libraries/x.wasm'"), { code: 'EBUSY' }))).toBe('EBUSY')
    expect(codeOf(new IndexFull('/profile/libraries/index.json would pass the size'))).toBe('IndexFull')
    expect(codeOf('a thrown string')).toBe('unknown')
  })
})
