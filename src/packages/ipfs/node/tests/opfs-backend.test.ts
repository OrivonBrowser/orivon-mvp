import { describe, expect, it } from 'vitest'
import { createOpfsBackend } from '../storage/opfs-backend.js'
import type { DirectoryEntry, FileEntry, SyncHandle } from '../storage/opfs-backend.js'

const named = (name: string): Error => Object.assign(new Error(name), { name })

class FakeFile implements FileEntry {
  readonly kind = 'file'
  data = new Uint8Array(0)
  held = false
  flushFails = false
  constructor (public name: string, private readonly parent: FakeDirectory) {}
  getFile = async (): Promise<{ size: number, lastModified: number }> => ({ size: this.data.length, lastModified: 7 })
  createSyncAccessHandle = async (): Promise<SyncHandle> => {
    if (this.held) throw named('NoModificationAllowedError')
    this.held = true
    return {
      read: (buffer, { at }) => { const part = this.data.subarray(at, at + buffer.length); buffer.set(part); return part.length },
      write: (buffer, { at }) => { const grown = new Uint8Array(Math.max(this.data.length, at + buffer.length)); grown.set(this.data); grown.set(buffer, at); this.data = grown; return buffer.length },
      getSize: () => this.data.length,
      truncate: (length) => { const next = new Uint8Array(length); next.set(this.data.subarray(0, length)); this.data = next },
      flush: () => { if (this.flushFails) throw named('QuotaExceededError') },
      close: () => { this.held = false }
    }
  }
  move = async (directory: DirectoryEntry, name: string): Promise<void> => {
    this.parent.entries.delete(this.name)
    this.name = name
    ;(directory as FakeDirectory).entries.set(name, this)
  }
}

class FakeDirectory implements DirectoryEntry {
  readonly kind = 'directory'
  readonly entries = new Map<string, FakeFile | FakeDirectory>()
  constructor (readonly name = '') {}
  getDirectoryHandle = async (name: string, options?: { create?: boolean }): Promise<DirectoryEntry> => {
    const found = this.entries.get(name)
    if (found instanceof FakeFile) throw named('TypeMismatchError')
    if (found !== undefined) return found
    if (options?.create !== true) throw named('NotFoundError')
    const made = new FakeDirectory(name)
    this.entries.set(name, made)
    return made
  }
  getFileHandle = async (name: string, options?: { create?: boolean }): Promise<FileEntry> => {
    const found = this.entries.get(name)
    if (found instanceof FakeDirectory) throw named('TypeMismatchError')
    if (found !== undefined) return found
    if (options?.create !== true) throw named('NotFoundError')
    const made = new FakeFile(name, this)
    this.entries.set(name, made)
    return made
  }
  removeEntry = async (name: string, options?: { recursive?: boolean }): Promise<void> => {
    const found = this.entries.get(name)
    if (found === undefined) throw named('NotFoundError')
    if (found instanceof FakeDirectory && found.entries.size > 0 && options?.recursive !== true) throw named('InvalidModificationError')
    this.entries.delete(name)
  }
  keys = async function * (this: FakeDirectory): AsyncIterable<string> { for (const name of this.entries.keys()) yield name }
}

const WRITE = { create: true, exclusive: false, truncate: false }
const READ = { create: false, exclusive: false, truncate: false }

describe('the node\'s files in the origin\'s private file system', () => {
  it('gives a file back when its last flush fails, so it can be opened again', async () => {
    const root = new FakeDirectory()
    const backend = createOpfsBackend(root)
    const file = await backend.open('blocks.db', WRITE)
    const stored = root.entries.get('blocks.db') as FakeFile
    stored.flushFails = true
    await expect(file.close()).rejects.toThrow()
    stored.flushFails = false
    await expect(backend.open('blocks.db', WRITE)).resolves.toBeDefined()
  })

  it('makes the directories a file is in when it creates the file, and reads short at the end', async () => {
    const root = new FakeDirectory()
    const backend = createOpfsBackend(root)
    const file = await backend.open('a/b/blocks.db', WRITE)
    await file.write(0, new Uint8Array([1, 2, 3]))
    expect([...await file.read(1, 10)]).toEqual([2, 3])
    expect([...await file.read(5, 10)]).toEqual([])
    expect(await file.size()).toBe(3)
    await file.close()
    expect(await backend.readdir('a/b')).toEqual(['blocks.db'])
  })

  it('does not create what only reading asks for, refuses an existing file when exclusive, and truncates when asked', async () => {
    const backend = createOpfsBackend(new FakeDirectory())
    await expect(backend.open('x', READ)).rejects.toMatchObject({ code: 'notFound' })
    await (await backend.open('x', WRITE)).write(0, new Uint8Array([1, 2]))
    await expect(backend.open('x', { create: true, exclusive: true, truncate: true })).rejects.toMatchObject({ code: 'exists' })
    const emptied = await backend.open('x', { create: true, exclusive: false, truncate: true })
    expect(await emptied.size()).toBe(0)
  })

  it('shares the one handle the file system allows among the opens of a path, and lets it go with the last close', async () => {
    const root = new FakeDirectory()
    const backend = createOpfsBackend(root)
    const first = await backend.open('x', WRITE)
    const second = await backend.open('x', WRITE)
    await first.write(0, new Uint8Array([5]))
    expect([...await second.read(0, 1)]).toEqual([5])
    await first.close()
    await first.close()
    expect((root.entries.get('x') as FakeFile).held).toBe(true)
    await second.close()
    expect((root.entries.get('x') as FakeFile).held).toBe(false)
    await expect(backend.open('x', READ)).resolves.toBeDefined()
  })

  it('reports files and directories, with the size an open file has now', async () => {
    const backend = createOpfsBackend(new FakeDirectory())
    expect(await backend.stat('')).toMatchObject({ isDirectory: true })
    await backend.mkdir('d', false)
    expect(await backend.stat('d')).toMatchObject({ isDirectory: true, isFile: false })
    const file = await backend.open('d/f', WRITE)
    await file.write(0, new Uint8Array(9))
    expect(await backend.stat('d/f')).toMatchObject({ isFile: true, size: 9 })
    await file.close()
    expect(await backend.stat('d/f')).toMatchObject({ isFile: true, size: 9, mtimeMs: 7 })
    await expect(backend.stat('d/none')).rejects.toMatchObject({ code: 'notFound' })
  })

  it('makes a directory that is not there and refuses one that is, unless recursive', async () => {
    const backend = createOpfsBackend(new FakeDirectory())
    await backend.mkdir('a', false)
    await expect(backend.mkdir('a', false)).rejects.toMatchObject({ code: 'exists' })
    await expect(backend.mkdir('a', true)).resolves.toBeUndefined()
    await backend.mkdir('p/q/r', true)
    await expect(backend.mkdir('x/y', false)).rejects.toMatchObject({ code: 'notFound' })
  })

  it('removes a file, and a directory only with what is in it when recursive', async () => {
    const backend = createOpfsBackend(new FakeDirectory())
    await (await backend.open('d/f', WRITE)).close()
    await expect(backend.remove('d', false)).rejects.toMatchObject({ code: 'denied' })
    await backend.remove('d', true)
    await expect(backend.stat('d')).rejects.toMatchObject({ code: 'notFound' })
    await expect(backend.remove('d', true)).rejects.toMatchObject({ code: 'notFound' })
  })

  it('moves a file that is not open, and refuses one that is', async () => {
    const backend = createOpfsBackend(new FakeDirectory())
    const open = await backend.open('a', WRITE)
    await expect(backend.rename('a', 'b')).rejects.toMatchObject({ code: 'denied' })
    await open.close()
    await backend.rename('a', 'sub/b')
    expect(await backend.readdir('sub')).toEqual(['b'])
    await expect(backend.rename('a', 'c')).rejects.toMatchObject({ code: 'notFound' })
  })

  it('reports a full disk as a limit', async () => {
    const root = new FakeDirectory()
    root.getFileHandle = async () => { throw named('QuotaExceededError') }
    await expect(createOpfsBackend(root).open('x', WRITE)).rejects.toMatchObject({ code: 'limit' })
  })
})
