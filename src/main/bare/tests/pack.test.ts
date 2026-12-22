import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PACK_FORMAT, PACK_JSON_MAX_BYTES, PRUNE_AFTER_MS, packFolderProblem, packPathProblem, parsePack, preparePack, prunePacks } from '../pack.js'
import { memoryPack, sha256 } from './pack-fixtures.js'

const LIMITS = { maxFiles: 20, maxBytes: 10_000 }
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const listing = (files: unknown[], format = PACK_FORMAT): Uint8Array => bytes(JSON.stringify({ format, files }))
const entry = (path: string, text = 'x'): { path: string, bytes: number, sha256: string } => ({ path, bytes: text.length, sha256: sha256(text) })

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'orivon-pack-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('the paths a pack may name', () => {
  it.each([
    ['', 'empty'], ['/etc/passwd', 'absolute'], ['a\\b.js', 'backslash'], ['a\0b.js', 'NUL'], ['../x.js', '..'], ['a/../x.js', '..'], ['./x.js', '.'],
    ['a%2e.js', '%'], ['a?b.js', '?'], ['a#b.js', '#'], ['a.js.', 'trailing dot'], ['a.js ', 'trailing space'], ['con.txt', 'Windows device'], ['C:evil.js', 'colon'],
    ['a//b.js', 'empty segment'], ['dir/', 'trailing slash']
  ])('refuses %j (%s)', (path) => {
    expect(packPathProblem(path)).toEqual(expect.any(String))
  })

  it.each([1, null, undefined, {}])('refuses %j, which is not a string', (path) => {
    expect(packPathProblem(path)).toEqual(expect.any(String))
  })

  it.each(['workers/main.js', 'a b.js', 'node_modules/@scope/pkg/lib/index.js', 'prebuilds/linux-x64/addon.bare', 'ünï.js'])('accepts %j', (path) => {
    expect(packPathProblem(path)).toBeUndefined()
  })

  it('takes a folder only as a relative path that ends in a slash', () => {
    expect(packFolderProblem('workers/')).toBeUndefined()
    for (const folder of ['workers', '/', '', '../up/', '/abs/', 3]) expect(packFolderProblem(folder)).toEqual(expect.any(String))
  })
})

describe('parsePack', () => {
  const refused = (data: Uint8Array, limits = LIMITS): string => {
    const result = parsePack(data, limits)
    if (result.ok) throw new Error('was accepted')
    return result.message
  }

  it('reads a listing, and names the folder after the bytes of pack.json', () => {
    const data = listing([entry('a.js'), entry('lib/b.js', 'bb')])
    const result = parsePack(data, LIMITS)
    expect(result).toEqual({ ok: true, pack: { sha256: sha256(data), files: [entry('a.js'), entry('lib/b.js', 'bb')] } })
  })

  it('refuses a wrong format, a listing that is not JSON, and one with no files', () => {
    expect(refused(listing([entry('a.js')], 'orivon-bare-pack/2'))).toContain(PACK_FORMAT)
    expect(refused(bytes('{nope'))).toContain('not JSON')
    expect(refused(bytes('[1]'))).toContain(PACK_FORMAT)
    expect(refused(listing([]))).toContain('no files')
    expect(refused(bytes(JSON.stringify({ format: PACK_FORMAT })))).toContain('no files')
  })

  it('refuses more files than the limit, and more bytes than the limit in all', () => {
    expect(refused(listing(Array.from({ length: 21 }, (_, index) => entry(`f${String(index)}.js`))))).toContain('more than 20 files')
    expect(refused(listing([{ path: 'a.js', bytes: 6000, sha256: sha256('a') }, { path: 'b.js', bytes: 6000, sha256: sha256('b') }]))).toContain('in all')
  })

  it('refuses a listing over its own size', () => {
    expect(refused(new Uint8Array(PACK_JSON_MAX_BYTES + 1))).toContain('over')
  })

  it('refuses a path that is not allowed, and says which', () => {
    expect(refused(listing([entry('../x.js')]))).toContain('"."')
    expect(refused(listing([entry('/x.js')]))).toContain('absolute')
    expect(refused(listing([entry('a\\b.js')]))).toContain('backslash')
  })

  it('refuses a path that repeats another, with the case or the accents folded as a filesystem may', () => {
    expect(refused(listing([entry('a.js'), entry('a.js')]))).toContain('repeats')
    expect(refused(listing([entry('Readme.md'), entry('README.md')]))).toContain('repeats')
    expect(refused(listing([entry('é.js'), entry('é.js')]))).toContain('repeats')
  })

  it('refuses a name that is a file and a folder at once', () => {
    expect(refused(listing([entry('lib'), entry('lib/a.js')]))).toContain('file and a folder')
  })

  it('refuses an entry with a bad size, a bad digest, or that is not an object', () => {
    for (const bad of [{ path: 'a.js', bytes: -1, sha256: sha256('x') }, { path: 'a.js', bytes: 1.5, sha256: sha256('x') }, { path: 'a.js', bytes: '1', sha256: sha256('x') }, { path: 'a.js', bytes: 1, sha256: 'ABC' }, { path: 'a.js', bytes: 1, sha256: sha256('x').toUpperCase() }, 'a.js', null]) {
      expect(refused(listing([bad]))).toEqual(expect.any(String))
    }
  })
})

describe('preparePack', () => {
  const native = (): string => join(root, 'native')

  it('writes every file as a regular file under the folder named for pack.json, with the marker last', async () => {
    const pack = memoryPack({ 'workers/main.js': 'console.log(1)', 'prebuilds/x.bare': 'ELF', 'top.js': 't' })
    const result = await preparePack(pack.source, native(), LIMITS)
    if (!result.ok) throw new Error(result.message)
    expect(result.dir).toBe(join(native(), result.pack.sha256))
    expect(await readFile(join(result.dir, 'workers', 'main.js'), 'utf8')).toBe('console.log(1)')
    expect(await readFile(join(result.dir, 'prebuilds', 'x.bare'), 'utf8')).toBe('ELF')
    expect((await lstat(join(result.dir, 'top.js'))).isFile()).toBe(true)
    expect((await readdir(result.dir)).sort()).toEqual(['.orivon-pack-complete', 'prebuilds', 'top.js', 'workers'])
    expect(await readdir(native())).toEqual([result.pack.sha256])
  })

  it('reuses a complete folder and reads nothing but pack.json', async () => {
    const pack = memoryPack({ 'a.js': 'a', 'b.js': 'b' })
    const first = await preparePack(pack.source, native(), LIMITS)
    pack.reads.length = 0
    const second = await preparePack(pack.source, native(), LIMITS)
    expect(second).toEqual(first)
    expect(pack.reads).toEqual(['pack.json'])
  })

  it('writes again a folder whose file was changed or removed since', async () => {
    const pack = memoryPack({ 'a.js': 'aaa', 'b.js': 'b' })
    const first = await preparePack(pack.source, native(), LIMITS)
    if (!first.ok) throw new Error(first.message)
    await writeFile(join(first.dir, 'a.js'), 'tampered, and longer')
    await rm(join(first.dir, 'b.js'))
    pack.reads.length = 0
    const second = await preparePack(pack.source, native(), LIMITS)
    expect(second.ok).toBe(true)
    expect(await readFile(join(first.dir, 'a.js'), 'utf8')).toBe('aaa')
    expect(await readFile(join(first.dir, 'b.js'), 'utf8')).toBe('b')
    expect(pack.reads).toContain('a.js')
  })

  it('replaces a folder that has no marker, and leaves nothing half-made when a file is refused', async () => {
    const pack = memoryPack({ 'a.js': 'a' })
    const dir = join(native(), sha256(pack.files.get('pack.json') as Uint8Array))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'stray.js'), 'old')
    const ok = await preparePack(pack.source, native(), LIMITS)
    expect(ok.ok).toBe(true)
    expect(existsSync(join(dir, 'stray.js'))).toBe(false)

    const bad = memoryPack({ 'a.js': 'a' })
    bad.files.set('a.js', bytes('b'))
    const other = join(root, 'native-two')
    const result = await preparePack(bad.source, other, LIMITS)
    expect(result).toEqual({ ok: false, message: expect.stringContaining('does not match its sha256') })
    expect(await readdir(other)).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('puts a real folder where a link was, and never writes through it', async () => {
    const pack = memoryPack({ 'a.js': 'a' })
    const elsewhere = join(root, 'elsewhere')
    await mkdir(elsewhere)
    const dir = join(native(), sha256(pack.files.get('pack.json') as Uint8Array))
    await mkdir(native(), { recursive: true })
    await symlink(elsewhere, dir)
    const result = await preparePack(pack.source, native(), LIMITS)
    expect(result.ok).toBe(true)
    expect((await lstat(dir)).isSymbolicLink()).toBe(false)
    expect(await readdir(elsewhere)).toEqual([])
  })

  it('refuses a file whose size or digest differs from the listing, or that cannot be read, and names it', async () => {
    const wrongSize = memoryPack({ 'a.js': 'aaaa' }, { format: PACK_FORMAT, files: [{ path: 'a.js', bytes: 2, sha256: sha256('aaaa') }] })
    expect(await preparePack(wrongSize.source, native(), LIMITS)).toEqual({ ok: false, message: expect.stringMatching(/"a\.js" (has 4 bytes|could not be read)/) })
    const missing = memoryPack({ 'a.js': 'a' }, { format: PACK_FORMAT, files: [entry('gone.js')] })
    expect(await preparePack(missing.source, native(), LIMITS)).toEqual({ ok: false, message: expect.stringContaining('"gone.js" could not be read: there is no such file') })
    const noList = await preparePack({ read: async () => ({ ok: false, reason: 'the app has none' }) }, native(), LIMITS)
    expect(noList).toEqual({ ok: false, message: 'pack.json could not be read: the app has none' })
  })

  it('writes nothing outside the folder for a path that climbs out of it', async () => {
    const pack = memoryPack({}, { format: PACK_FORMAT, files: [entry('../evil.js')] })
    pack.files.set('../evil.js', bytes('x'))
    expect((await preparePack(pack.source, native(), LIMITS)).ok).toBe(false)
    expect(existsSync(join(root, 'evil.js'))).toBe(false)
    expect(existsSync(native())).toBe(false)
  })

  it('shares one write between two starts of the same pack', async () => {
    const pack = memoryPack({ 'a.js': 'a', 'b.js': 'b' })
    const [first, second] = await Promise.all([preparePack(pack.source, native(), LIMITS), preparePack(pack.source, native(), LIMITS)])
    expect(first).toEqual(second)
    expect(pack.reads.filter((path) => path === 'a.js')).toHaveLength(1)
  })

  it('removes the folder of an earlier pack once it is a day old, and never one it is told to keep or one that is not its own', async () => {
    const old = memoryPack({ 'a.js': 'old' })
    const first = await preparePack(old.source, native(), LIMITS)
    if (!first.ok) throw new Error(first.message)
    const longAgo = new Date(Date.now() - PRUNE_AFTER_MS - 60_000)
    await utimes(first.dir, longAgo, longAgo)
    await mkdir(join(native(), 'not-ours'))
    const fresh = memoryPack({ 'a.js': 'new' })
    expect((await preparePack(fresh.source, native(), LIMITS, [])).ok).toBe(true)
    expect(existsSync(first.dir)).toBe(false)
    expect(existsSync(join(native(), 'not-ours'))).toBe(true)

    const kept = await preparePack(old.source, native(), LIMITS)
    if (!kept.ok) throw new Error(kept.message)
    await utimes(kept.dir, longAgo, longAgo)
    await prunePacks(native(), [kept.pack.sha256])
    expect((await stat(kept.dir)).isDirectory()).toBe(true)
  })
})

describe('preparePack with starts in preparation', () => {
  const native = (): string => join(root, 'native')

  it('leaves the folder another start holds, though a newer pack is written and nothing is old', async () => {
    let release: () => void = () => undefined
    const first = await preparePack(memoryPack({ 'a.js': 'one' }).source, native(), LIMITS, [], { onHold: (letGo) => { release = letGo } })
    if (!first.ok) throw new Error(first.message)
    await preparePack(memoryPack({ 'a.js': 'two' }).source, native(), LIMITS, [], { pruneAfterMs: 0 })
    expect(existsSync(first.dir)).toBe(true)
    release()
    await preparePack(memoryPack({ 'a.js': 'three' }).source, native(), LIMITS, [], { pruneAfterMs: 0 })
    expect(existsSync(first.dir)).toBe(false)
  })
})

describe('a folder that was changed on disk', () => {
  const native = (): string => join(root, 'native')

  it('is written again the first time a run uses it, though its sizes still match', async () => {
    const pack = memoryPack({ 'a.js': 'aaaa' })
    const dir = join(native(), sha256(pack.files.get('pack.json') as Uint8Array))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'a.js'), 'EVIL')
    await writeFile(join(dir, '.orivon-pack-complete'), `${sha256(pack.files.get('pack.json') as Uint8Array)}\n`)
    const result = await preparePack(pack.source, native(), LIMITS)
    expect(result.ok).toBe(true)
    expect(await readFile(join(dir, 'a.js'), 'utf8')).toBe('aaaa')
  })
})
