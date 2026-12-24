// The node's files as the WASI host's `WasiFs`, over a `FileBackend`. A path arrives relative to the node's
// directory (`.` is the directory itself); one that climbs out by `..`, is absolute, holds a NUL or names a device is refused, on every system, so the policy is the
// same as the utility process's. There is no host path to escape: the backend holds only what the node wrote.

import type { WasiFs } from '@orivon/shim/wasi/context.js'
import type { DirectoryEntry, FileHandle, FileStat } from '../../../../contracts/index.js'
import { fail } from '../../../../broker/errors.js'
import { BackendError } from './backend.js'
import type { BackendFile, BackendStat, FileBackend, OpenMode } from './backend.js'

export const MAX_OPEN_FILES = 64
/** A read is served in pieces of at most this size, so a huge `length` allocates no more. */
const MAX_READ_BYTES = 8 * 1024 * 1024

/** The flags a program opens a file with: what each allows and how it opens. */
const FLAGS: Readonly<Record<string, { readonly mode: OpenMode, readonly writable: boolean, readonly append: boolean }>> = {
  r: { mode: { create: false, exclusive: false, truncate: false }, writable: false, append: false },
  'r+': { mode: { create: false, exclusive: false, truncate: false }, writable: true, append: false },
  w: { mode: { create: true, exclusive: false, truncate: true }, writable: true, append: false },
  'w+': { mode: { create: true, exclusive: false, truncate: true }, writable: true, append: false },
  wx: { mode: { create: true, exclusive: true, truncate: true }, writable: true, append: false },
  'wx+': { mode: { create: true, exclusive: true, truncate: true }, writable: true, append: false },
  a: { mode: { create: true, exclusive: false, truncate: false }, writable: true, append: true },
  'a+': { mode: { create: true, exclusive: false, truncate: false }, writable: true, append: true }
}

/** Names Windows reserves for devices, with any extension and in any case. */
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

/** The backend's path for `path`: its segments joined by `/`, `''` for the root. Throws `denied` for a path outside the directory. */
export function confined (path: string): string {
  const outside = (): never => { throw fail('denied', `${String(path)} is outside the node's directory`) }
  if (typeof path !== 'string' || path.includes('\0') || path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/.test(path)) return outside()
  const kept: string[] = []
  for (const segment of path.split(/[\\/]/)) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (kept.pop() === undefined) return outside()
      continue
    }
    if (DEVICE_NAME.test(segment)) return outside()
    kept.push(segment)
  }
  return kept.join('/')
}

/** A failure of the backend as the error the WASI host reads. */
function translated (error: unknown): unknown {
  return error instanceof BackendError ? fail(error.code, error.message) : error
}

async function guarded<T> (work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw translated(error)
  }
}

const statOf = (found: BackendStat): FileStat => ({ size: found.size, isFile: found.isFile, isDirectory: found.isDirectory, mtimeMs: found.mtimeMs })

function fileHandle (real: BackendFile, name: string, writable: boolean, append: boolean, release: () => void): FileHandle {
  let done: () => void = () => {}
  const closed = new Promise<void>((resolve) => { done = resolve })
  let shut = false
  return {
    id: `ipfs-node-file-${crypto.randomUUID()}`,
    name,
    closed,
    close: async () => {
      if (shut) return
      shut = true
      release()
      await real.close().catch(() => {})
      done()
    },
    read: async ({ position, length }) => await guarded(async () => await real.read(position, Math.min(length, MAX_READ_BYTES))),
    write: async ({ position, data }) => await guarded(async () => {
      if (!writable) throw fail('invalid', 'the file was opened to read')
      return await real.write(append ? await real.size() : position, data)
    }),
    readable: () => { throw fail('invalid', 'streams are not served') },
    writable: () => { throw fail('invalid', 'streams are not served') },
    stat: async () => await guarded(async () => ({ size: await real.size(), isFile: true, isDirectory: false, mtimeMs: Date.now() })),
    truncate: async (length) => { await guarded(async () => { await real.truncate(length) }) },
    sync: async () => { await guarded(async () => { await real.flush() }) }
  }
}

/** The node's files as the WASI host reads them, and the one call beyond it: what a component leaves open when it ends. */
export interface PageFs extends WasiFs {
  /** Closes every file opened through this file system that is still open. A component that ends leaves its descriptors behind, and a file held open cannot be deleted. */
  readonly closeOpen: () => Promise<void>
}

/** The files over `backend`. */
export function createPageFs (backend: FileBackend): PageFs {
  let openFiles = 0
  const held = new Set<FileHandle>()
  /** An entry gone since its folder was listed is neither kind. */
  async function kindOf (path: string): Promise<{ isFile: boolean, isDirectory: boolean }> {
    try {
      const { isFile, isDirectory } = await backend.stat(path)
      return { isFile, isDirectory }
    } catch {
      return { isFile: false, isDirectory: false }
    }
  }
  async function listing (path: string, options?: { kinds?: boolean }): Promise<string[] | DirectoryEntry[]> {
    return await guarded(async () => {
      const folder = confined(path)
      const names = await backend.readdir(folder)
      if (options?.kinds !== true) return names
      return await Promise.all(names.map(async (name) => ({ name, ...await kindOf(folder === '' ? name : `${folder}/${name}`) })))
    })
  }
  return {
    closeOpen: async () => { await Promise.allSettled([...held].map(async (handle) => { await handle.close() })) },
    open: async (path, flags) => await guarded(async () => {
      const kind = FLAGS[flags]
      if (kind === undefined) throw fail('invalid', 'unsupported open flags')
      const where = confined(path)
      if (where === '') throw fail('invalid', 'the directory is not a file')
      if (openFiles >= MAX_OPEN_FILES) throw fail('limit', 'too many open files')
      openFiles += 1
      try {
        const handle: FileHandle = fileHandle(await backend.open(where, kind.mode), where.slice(where.lastIndexOf('/') + 1), kind.writable, kind.append, () => { openFiles -= 1; held.delete(handle) })
        held.add(handle)
        return handle
      } catch (error) {
        openFiles -= 1
        throw error
      }
    }),
    stat: async (path) => await guarded(async () => statOf(await backend.stat(confined(path)))),
    readdir: listing as WasiFs['readdir'],
    mkdir: async (path, options) => { await guarded(async () => { await backend.mkdir(confined(path), options?.recursive === true) }) },
    rm: async (path, options) => {
      await guarded(async () => {
        const where = confined(path)
        if (where === '') throw fail('denied', 'the node cannot remove its own directory')
        await backend.remove(where, options?.recursive === true)
      })
    },
    rename: async (from, to) => {
      await guarded(async () => {
        const source = confined(from)
        const target = confined(to)
        if (source === '' || target === '') throw fail('denied', 'the node cannot move its own directory')
        await backend.rename(source, target)
      })
    }
  }
}
