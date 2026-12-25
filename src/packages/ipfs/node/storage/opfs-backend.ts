// The node's files in the origin's private file system (OPFS), for the Worker that serves them (`worker.ts`): a file is opened through a synchronous access
// handle, which reads and writes at a position without copying the file, as a database that writes in pages needs. One handle is held for each path and shared
// by every open of it, since the file system lets one handle hold a file at a time. The browser's own types for these objects differ between its engines, so the
// parts used are named here.

import { BackendError } from './backend.js'
import type { BackendFile, BackendStat, FileBackend, OpenMode } from './backend.js'

export interface SyncHandle {
  read: (buffer: Uint8Array, options: { at: number }) => number
  write: (buffer: Uint8Array, options: { at: number }) => number
  getSize: () => number
  truncate: (length: number) => void
  flush: () => void
  close: () => void
}

export interface FileEntry {
  readonly kind: 'file'
  readonly name: string
  getFile: () => Promise<{ readonly size: number, readonly lastModified: number }>
  createSyncAccessHandle: () => Promise<SyncHandle>
  move: (directory: DirectoryEntry, name: string) => Promise<void>
}

export interface DirectoryEntry {
  readonly kind: 'directory'
  readonly name: string
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<DirectoryEntry>
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileEntry>
  removeEntry: (name: string, options?: { recursive?: boolean }) => Promise<void>
  keys: () => AsyncIterable<string>
}

/** Failures the file system reports by name, as the codes the page-side filesystem reads. */
function refusal (error: unknown, path: string): BackendError {
  const name = (error as { name?: unknown } | null)?.name
  if (name === 'NotFoundError') return new BackendError('notFound', `${path} does not exist`)
  if (name === 'TypeMismatchError') return new BackendError('invalid', `${path} is not what it was asked to be`)
  if (name === 'NoModificationAllowedError' || name === 'InvalidModificationError') return new BackendError('denied', `${path} cannot be changed now`)
  if (name === 'QuotaExceededError') return new BackendError('limit', 'the browser has no more room for the node')
  return error instanceof BackendError ? error : new BackendError('internal', error instanceof Error ? error.message : String(error))
}

async function guarded<T> (path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw refusal(error, path)
  }
}

/** The backend over `root`, the directory `navigator.storage.getDirectory()` gives. */
export function createOpfsBackend (root: DirectoryEntry): FileBackend {
  const held = new Map<string, { handle: SyncHandle, opens: number }>()

  async function directoryOf (path: string, create: boolean): Promise<DirectoryEntry> {
    let directory = root
    for (const segment of path === '' ? [] : path.split('/')) directory = await directory.getDirectoryHandle(segment, { create })
    return directory
  }
  const split = (path: string): { parent: string, name: string } => ({ parent: path.slice(0, Math.max(path.lastIndexOf('/'), 0)), name: path.slice(path.lastIndexOf('/') + 1) })

  async function remove (path: string, recursive: boolean): Promise<void> {
    const { parent, name } = split(path)
    await (await directoryOf(parent, false)).removeEntry(name, { recursive })
  }

  return {
    open: async (path, mode: OpenMode) => await guarded(path, async () => {
      const { parent, name } = split(path)
      const directory = await directoryOf(parent, mode.create)
      let entry: FileEntry | undefined
      try {
        entry = await directory.getFileHandle(name)
      } catch (error) {
        if ((error as { name?: unknown } | null)?.name !== 'NotFoundError' || !mode.create) throw error
      }
      if (entry !== undefined && mode.exclusive) throw new BackendError('exists', `${path} already exists`)
      entry ??= await directory.getFileHandle(name, { create: true })
      let slot = held.get(path)
      if (slot === undefined) {
        slot = { handle: await entry.createSyncAccessHandle(), opens: 0 }
        held.set(path, slot)
      }
      slot.opens += 1
      const { handle } = slot
      if (mode.truncate) handle.truncate(0)
      let shut = false
      const file: BackendFile = {
        read: async (position, length) => {
          const buffer = new Uint8Array(Math.max(0, Math.min(length, handle.getSize() - position)))
          return buffer.subarray(0, handle.read(buffer, { at: position }))
        },
        write: async (position, data) => handle.write(data, { at: position }),
        size: async () => handle.getSize(),
        truncate: async (length) => { handle.truncate(length) },
        flush: async () => { handle.flush() },
        close: async () => {
          if (shut) return
          shut = true
          slot.opens -= 1
          if (slot.opens > 0) return
          held.delete(path)
          // A handle that is not closed holds the file against every later open.
          try { handle.flush() } finally { handle.close() }
        }
      }
      return file
    }),
    stat: async (path): Promise<BackendStat> => await guarded(path, async () => {
      if (path === '') return { size: 0, isFile: false, isDirectory: true, mtimeMs: 0 }
      const { parent, name } = split(path)
      const directory = await directoryOf(parent, false)
      try {
        const entry = await directory.getFileHandle(name)
        const open = held.get(path)
        if (open !== undefined) return { size: open.handle.getSize(), isFile: true, isDirectory: false, mtimeMs: Date.now() }
        const file = await entry.getFile()
        return { size: file.size, isFile: true, isDirectory: false, mtimeMs: file.lastModified }
      } catch (error) {
        if ((error as { name?: unknown } | null)?.name !== 'TypeMismatchError') throw error
        await directory.getDirectoryHandle(name)
        return { size: 0, isFile: false, isDirectory: true, mtimeMs: 0 }
      }
    }),
    readdir: async (path) => await guarded(path, async () => {
      const names: string[] = []
      for await (const name of (await directoryOf(path, false)).keys()) names.push(name)
      return names
    }),
    mkdir: async (path, recursive) => await guarded(path, async () => {
      if (!recursive) {
        const { parent, name } = split(path)
        const directory = await directoryOf(parent, false)
        const exists = await directory.getDirectoryHandle(name).then(() => true, () => false)
        if (exists) throw new BackendError('exists', `${path} already exists`)
      }
      await directoryOf(path, true)
    }),
    remove: async (path, recursive) => { await guarded(path, async () => { await remove(path, recursive) }) },
    rename: async (from, to) => await guarded(from, async () => {
      const source = split(from)
      const target = split(to)
      const entry = await (await directoryOf(source.parent, false)).getFileHandle(source.name)
      if (held.has(from)) throw new BackendError('denied', `${from} is open`)
      await entry.move(await directoryOf(target.parent, true), target.name)
    })
  }
}
