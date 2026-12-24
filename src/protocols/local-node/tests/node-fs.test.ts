import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WasiFs } from '@orivon/shim/wasi/context.js'
import { MAX_OPEN_FILES, createConfinedFs } from '../node-fs.js'

// The system that writes at a named position even on a file opened to append.
vi.mock('node:fs/promises', async (original) => (await import('../../../broker/adapters/tests/positioned-append.test-helpers.js')).promisesMock(await original()))

let base: string
let outside: string
let root: string
let fs: WasiFs

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'local-node-fs-'))
  outside = join(base, 'outside')
  root = join(base, 'data')
  await mkdir(outside)
  await writeFile(join(outside, 'secret.txt'), 'secret')
  fs = await createConfinedFs(root)
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

describe('inside the directory', () => {
  it('lists with kinds, where a link that leads outside or nowhere is neither a file nor a folder', async () => {
    await mkdir(join(root, 'sub'))
    await writeFile(join(root, 'sub', 'a.txt'), 'a')
    await writeFile(join(root, 'b.txt'), 'b')
    await symlink(join(root, 'sub'), join(root, 'inside'))
    await symlink(outside, join(root, 'out'))
    await symlink(join(base, 'nothing'), join(root, 'gone'))
    const listed = await fs.readdir('.', { kinds: true })
    expect([...listed].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'b.txt', isFile: true, isDirectory: false },
      { name: 'gone', isFile: false, isDirectory: false },
      { name: 'inside', isFile: false, isDirectory: true },
      { name: 'out', isFile: false, isDirectory: false },
      { name: 'sub', isFile: false, isDirectory: true }
    ])
    expect(await fs.readdir('sub', { kinds: true })).toEqual([{ name: 'a.txt', isFile: true, isDirectory: false }])
    await expect(fs.readdir('out', { kinds: true })).rejects.toMatchObject({ code: 'denied' })
  })

  it('creates, writes, reads, lists, renames and removes a file', async () => {
    const created = await fs.open('a.txt', 'wx+')
    await created.write({ position: 0, data: new TextEncoder().encode('hello') })
    expect(text(await created.read({ position: 1, length: 3 }))).toBe('ell')
    expect((await created.stat()).size).toBe(5)
    await created.truncate(2)
    await created.sync()
    await created.close()
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('he')
    await fs.mkdir('sub/deeper', { recursive: true })
    await fs.rename('a.txt', 'sub/b.txt')
    expect(await fs.readdir('sub')).toEqual(expect.arrayContaining(['b.txt', 'deeper']))
    expect(await fs.readdir('.')).toEqual(['sub'])
    expect((await fs.stat('sub')).isDirectory).toBe(true)
    expect((await fs.stat('.')).isDirectory).toBe(true)
    await fs.rm('sub/b.txt')
    await fs.rm('sub', { recursive: true })
    expect(await fs.readdir('.')).toEqual([])
  })

  it.each(['a', 'a+'])('%s writes at the end, whatever position is named', async (flags) => {
    const opened = await fs.open('log.txt', flags)

    await opened.write({ position: 0, data: new TextEncoder().encode('one') })
    await opened.write({ position: 0, data: new TextEncoder().encode('two') })
    await opened.close()

    expect(await readFile(join(root, 'log.txt'), 'utf8')).toBe('onetwo')
  })

  it('reads at most a bounded piece however large the length asked', async () => {
    await writeFile(join(root, 'small'), 'abc')
    const file = await fs.open('small', 'r')
    expect(text(await file.read({ position: 0, length: 2 ** 40 }))).toBe('abc')
    await file.close()
  })

  it.each(['..cache', '...', '.hidden', '..a'])('serves the name %s, which only looks like climbing out', async (name) => {
    await fs.mkdir(`dir${name}`)
    const file = await fs.open(`dir${name}/${name}`, 'wx')
    await file.write({ position: 0, data: new TextEncoder().encode('ok') })
    await file.close()
    expect(await readFile(join(root, `dir${name}`, name), 'utf8')).toBe('ok')
    const top = await fs.open(name, 'wx')
    await top.close()
    expect(await fs.readdir('.')).toContain(name)
    expect((await fs.stat(name)).isFile).toBe(true)
  })

  it('accepts a path that goes up and comes back down inside', async () => {
    await mkdir(join(root, 'x'))
    await writeFile(join(root, 'f'), 'ok')
    expect((await fs.stat('x/../f')).isFile).toBe(true)
  })
})

describe('errors the WASI host reads', () => {
  it('names a missing file notFound with the errno as the platform code', async () => {
    await expect(fs.stat('missing')).rejects.toMatchObject({ code: 'notFound', platformCode: 'ENOENT' })
    await expect(fs.open('missing', 'r')).rejects.toMatchObject({ code: 'notFound', platformCode: 'ENOENT' })
    await expect(fs.open('nodir/x', 'wx')).rejects.toMatchObject({ code: 'notFound', platformCode: 'ENOENT' })
  })

  it('names an exclusive create of an existing file exists', async () => {
    await writeFile(join(root, 'there'), '')
    await expect(fs.open('there', 'wx')).rejects.toMatchObject({ code: 'exists', platformCode: 'EEXIST' })
  })

  it('keeps ENOTEMPTY and EISDIR', async () => {
    await mkdir(join(root, 'full'))
    await writeFile(join(root, 'full', 'f'), '')
    await expect(fs.rm('full')).rejects.toMatchObject({ platformCode: expect.stringMatching(/^(EISDIR|ERR_FS_EISDIR|ENOTEMPTY)$/) as string })
    await expect(fs.open('full', 'r+')).rejects.toMatchObject({ platformCode: 'EISDIR' })
  })

  it('refuses flags the host never sends', async () => {
    await expect(fs.open('x', 'ax+')).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('confinement', () => {
  it.each(['..', '../outside/secret.txt', 'a/../../outside/secret.txt', '../data/../outside'])('refuses %s', async (path) => {
    await expect(fs.open(path, 'r')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.stat(path)).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.readdir(path)).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.mkdir(path)).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.rm(path)).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.rename(path, 'x')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.rename('x', path)).rejects.toMatchObject({ code: 'denied' })
  })

  it('refuses an absolute path, even to a file that exists', async () => {
    await expect(fs.open(join(outside, 'secret.txt'), 'r')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.stat('/etc/passwd')).rejects.toMatchObject({ code: 'denied' })
  })

  it('refuses a symlinked directory that leads out, for reads, listing and creates', async () => {
    await symlink(outside, join(root, 'link'))
    await expect(fs.readdir('link')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.open('link/secret.txt', 'r')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.open('link/new.txt', 'wx')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.mkdir('link/newdir')).rejects.toMatchObject({ code: 'denied' })
  })

  it('refuses a symlinked file that leads out', async () => {
    await symlink(join(outside, 'secret.txt'), join(root, 'filelink'))
    await expect(fs.open('filelink', 'r')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.stat('filelink')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.open('filelink', 'w')).rejects.toMatchObject({ code: 'denied' })
  })

  it('refuses a dangling symlink, which opening for writing would follow out', async () => {
    await symlink(join(outside, 'not-yet'), join(root, 'dangling'))
    await symlink('dangling', join(root, 'chain'))
    for (const path of ['dangling', 'chain']) {
      await expect(fs.open(path, 'w')).rejects.toMatchObject({ code: 'denied' })
      await expect(fs.open(path, 'wx')).rejects.toMatchObject({ code: 'denied' })
    }
    await expect(readFile(join(outside, 'not-yet'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('allows a symlink that stays inside', async () => {
    await mkdir(join(root, 'real'))
    await writeFile(join(root, 'real', 'f'), 'in')
    await symlink('real', join(root, 'alias'))
    const file = await fs.open('alias/f', 'r')
    expect(text(await file.read({ position: 0, length: 10 }))).toBe('in')
    await file.close()
  })

  it('never removes or renames the directory itself', async () => {
    await expect(fs.rm('.', { recursive: true })).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.rename('.', 'moved')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.rename('x', '.')).rejects.toBeDefined()
  })

  it.each(['CON', 'con', 'PRN', 'aux', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9', 'con.txt', 'NUL.tar.gz', 'dir/aux', 'dir/COM3.log', 'a/b/prn.x/c'])('refuses the device name %s on every system', async (path) => {
    await expect(fs.open(path, 'wx')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.mkdir(path, { recursive: true })).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.stat(path)).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.rename(path, 'ok')).rejects.toMatchObject({ code: 'denied' })
  })

  it.each(['console', 'COM0', 'COM10', 'LPT', 'auxiliary.txt', 'nul-x', 'xcon', 'con-x.txt'])('serves %s, which is not a device name', async (name) => {
    const file = await fs.open(name, 'wx')
    await file.close()
  })

  it('refuses a path with a NUL', async () => {
    await expect(fs.open('a\0b', 'r')).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('limits', () => {
  it('holds at most 64 files open, and a closed one frees its place', async () => {
    const held = []
    for (let index = 0; index < MAX_OPEN_FILES; index++) held.push(await fs.open(`f${String(index)}`, 'wx'))
    await expect(fs.open('one-more', 'wx')).rejects.toMatchObject({ code: 'limit' })
    await held[0]?.close()
    await expect(fs.open('one-more', 'wx')).resolves.toBeDefined()
    for (const file of held) await file.close()
  })
})
