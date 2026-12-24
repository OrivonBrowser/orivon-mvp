import { describe, expect, it } from 'vitest'
import { MAX_OPEN_FILES, confined, createPageFs } from '../storage/page-fs.js'
import { memoryBackend } from './memory-backend.test-helpers.js'

const bytes = (...values: number[]): Uint8Array => new Uint8Array(values)

describe('confined', () => {
  it('reads a path relative to the node\'s directory, with the root as the empty path', () => {
    expect(confined('.')).toBe('')
    expect(confined('blocks.db')).toBe('blocks.db')
    expect(confined('a/./b//c')).toBe('a/b/c')
    expect(confined('a/../b')).toBe('b')
  })

  it.each(['..', '../x', 'a/../../x', '/abs', '\\abs', 'C:\\x', 'C:x', 'a\0b', 'con', 'a/NUL.txt', 'com1', 'lpt9.log'])('refuses %j as outside the directory', (path) => {
    expect(() => confined(path)).toThrow(expect.objectContaining({ code: 'denied' }) as Error)
  })

  it('keeps a name that only starts like a parent link', () => {
    expect(confined('..cache')).toBe('..cache')
    expect(confined('console')).toBe('console')
  })
})

describe('the page filesystem', () => {
  it('writes and reads a file at a position, and reports its size', async () => {
    const backend = memoryBackend()
    const fs = createPageFs(backend)
    const file = await fs.open('blocks.db', 'w+')
    expect(await file.write({ position: 0, data: bytes(1, 2, 3, 4) })).toBe(4)
    await file.write({ position: 2, data: bytes(9, 9) })
    expect([...await file.read({ position: 1, length: 10 })]).toEqual([2, 9, 9])
    expect((await file.stat()).size).toBe(4)
    await file.truncate(2)
    expect((await fs.stat('blocks.db')).size).toBe(2)
    await file.sync()
    await file.close()
    await file.close()
    await expect(file.closed).resolves.toBeUndefined()
  })

  it('opens by the flags a program uses: a missing file is not created by r, w truncates, wx refuses a file that is there, a appends', async () => {
    const fs = createPageFs(memoryBackend())
    await expect(fs.open('x', 'r')).rejects.toMatchObject({ code: 'notFound' })
    const made = await fs.open('x', 'wx')
    await made.write({ position: 0, data: bytes(1, 2, 3) })
    await made.close()
    await expect(fs.open('x', 'wx')).rejects.toMatchObject({ code: 'exists' })
    const appended = await fs.open('x', 'a')
    await appended.write({ position: 0, data: bytes(4) })
    await appended.close()
    const read = await fs.open('x', 'r')
    expect([...await read.read({ position: 0, length: 10 })]).toEqual([1, 2, 3, 4])
    await expect(read.write({ position: 0, data: bytes(0) })).rejects.toMatchObject({ code: 'invalid' })
    await read.close()
    await (await fs.open('x', 'w')).close()
    expect((await fs.stat('x')).size).toBe(0)
    await expect(fs.open('x', 'nope')).rejects.toMatchObject({ code: 'invalid' })
  })

  it('refuses a path outside the directory before the backend is asked, and the directory itself as a file', async () => {
    const backend = memoryBackend()
    const fs = createPageFs(backend)
    await expect(fs.open('../x', 'w')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.stat('/etc')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.open('.', 'r')).rejects.toMatchObject({ code: 'invalid' })
    expect(backend.opens()).toBe(0)
  })

  it('holds the open files to a limit, and gives a place back when a file closes', async () => {
    const fs = createPageFs(memoryBackend())
    const open = []
    for (let index = 0; index < MAX_OPEN_FILES; index++) open.push(await fs.open(`f${String(index)}`, 'w'))
    await expect(fs.open('one-more', 'w')).rejects.toMatchObject({ code: 'limit' })
    await open[0]?.close()
    await expect(fs.open('one-more', 'w')).resolves.toBeDefined()
  })

  it('closes every file still open when asked, which gives their places back', async () => {
    const fs = createPageFs(memoryBackend())
    const open = []
    for (let index = 0; index < MAX_OPEN_FILES; index++) open.push(await fs.open(`f${String(index)}`, 'w'))
    await open[1]?.close()
    await fs.closeOpen()
    await Promise.all(open.map(async (file) => await file.closed))
    for (let index = 0; index < MAX_OPEN_FILES; index++) await fs.open(`g${String(index)}`, 'w')
    await expect(fs.closeOpen()).resolves.toBeUndefined()
  })

  it('makes, lists, moves and removes, and never removes or moves its own directory', async () => {
    const fs = createPageFs(memoryBackend())
    await fs.mkdir('locks', { recursive: true })
    await (await fs.open('locks/a', 'w')).close()
    expect(await fs.readdir('locks')).toEqual(['a'])
    expect((await fs.stat('locks')).isDirectory).toBe(true)
    await fs.rename('locks/a', 'b')
    expect(await fs.readdir('.')).toContain('b')
    await expect(fs.rm('locks', {})).resolves.toBeUndefined()
    await expect(fs.rm('.', { recursive: true })).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.rename('b', '.')).rejects.toMatchObject({ code: 'denied' })
    await expect(fs.rm('missing', {})).rejects.toMatchObject({ code: 'notFound' })
  })

  it('lists with kinds where asked', async () => {
    const fs = createPageFs(memoryBackend())
    await fs.mkdir('sub', { recursive: true })
    await (await fs.open('sub/a', 'w')).close()
    await (await fs.open('b', 'w')).close()
    expect([...await fs.readdir('.', { kinds: true })].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'b', isFile: true, isDirectory: false },
      { name: 'sub', isFile: false, isDirectory: true }
    ])
    expect(await fs.readdir('sub', { kinds: true })).toEqual([{ name: 'a', isFile: true, isDirectory: false }])
  })

  it('serves no stream: a program of this host reads and writes by position', async () => {
    const file = await createPageFs(memoryBackend()).open('x', 'w')
    expect(() => file.readable()).toThrow()
    expect(() => file.writable()).toThrow()
  })
})
