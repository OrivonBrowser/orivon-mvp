// `orivon.fs`'s path-based members over the origin's private file system (OPFS), for a component that runs in a sealed host: its
// files are the host session's, and the session's clearing takes them. Only the members `WasiFs` names are made.

import type { FileHandle, FileStat } from '../../contracts/handles.js'
import type { WasiFs } from '../wasi/context.js'

/** The slice of the File System API this file uses, so a test supplies its own. */
export interface OpfsWritable {
  write: (data: { type: 'write', position: number, data: Uint8Array }) => Promise<void>
  truncate: (size: number) => Promise<void>
  close: () => Promise<void>
}
export interface OpfsFile {
  readonly kind: 'file'
  getFile: () => Promise<{ readonly size: number, readonly lastModified: number, slice: (start: number, end: number) => { arrayBuffer: () => Promise<ArrayBuffer> } }>
  createWritable: (options?: { keepExistingData?: boolean }) => Promise<OpfsWritable>
  move: (directory: OpfsDirectory, name: string) => Promise<void>
}
export interface OpfsDirectory {
  readonly kind: 'directory'
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<OpfsFile>
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<OpfsDirectory>
  removeEntry: (name: string, options?: { recursive?: boolean }) => Promise<void>
  keys: () => AsyncIterable<string>
  move: (directory: OpfsDirectory, name: string) => Promise<void>
}

const PLATFORM: Readonly<Record<string, readonly [string, string]>> = {
  NotFoundError: ['notFound', 'ENOENT'],
  TypeMismatchError: ['invalid', 'ENOTDIR'],
  InvalidModificationError: ['invalid', 'ENOTEMPTY'],
  NoModificationAllowedError: ['denied', 'EACCES'],
  QuotaExceededError: ['limit', 'ENOSPC']
}

/** A DOMException of the File System API as the `OrivonError` shape `WasiFs` callers read. */
function fsError (error: unknown, message: string, override?: { code: string, platformCode: string }): Error {
  const [code, platformCode] = override === undefined ? PLATFORM[(error as { name?: string })?.name ?? ''] ?? ['unavailable', 'EIO'] : [override.code, override.platformCode]
  return Object.assign(new Error(message), { code, platformCode })
}

const segments = (path: string): string[] => path.split('/').filter((part) => part !== '' && part !== '.')

async function directoryAt (root: OpfsDirectory, parts: readonly string[], create = false): Promise<OpfsDirectory> {
  let directory = root
  for (const part of parts) directory = await directory.getDirectoryHandle(part, { create })
  return directory
}

/** The directory that holds `path` and the name it has there. */
async function parentOf (root: OpfsDirectory, path: string, create = false): Promise<{ directory: OpfsDirectory, name: string }> {
  const parts = segments(path)
  const name = parts.pop()
  if (name === undefined) throw fsError(undefined, 'the root has no parent', { code: 'invalid', platformCode: 'EINVAL' })
  return { directory: await directoryAt(root, parts, create).catch((error: unknown) => { throw fsError(error, `${path}: no such directory`) }), name }
}

async function entryAt (root: OpfsDirectory, path: string): Promise<OpfsFile | OpfsDirectory> {
  const parts = segments(path)
  if (parts.length === 0) return root
  const { directory, name } = await parentOf(root, path)
  try {
    return await directory.getFileHandle(name)
  } catch (fileError) {
    if ((fileError as { name?: string }).name !== 'TypeMismatchError') throw fsError(fileError, `${path}: no such file or directory`)
    return await directory.getDirectoryHandle(name).catch((error: unknown) => { throw fsError(error, `${path}: no such file or directory`) })
  }
}

async function statOf (entry: OpfsFile | OpfsDirectory): Promise<FileStat> {
  if (entry.kind === 'directory') return { size: 0, isFile: false, isDirectory: true, mtimeMs: 0 }
  const file = await entry.getFile()
  return { size: file.size, isFile: true, isDirectory: false, mtimeMs: file.lastModified }
}

function handleOf (file: OpfsFile, name: string, writable: boolean): FileHandle {
  let release!: () => void
  const closed = new Promise<void>((resolve) => { release = resolve })
  const read = async (position: number, length: number): Promise<Uint8Array> => {
    const content = await file.getFile()
    return new Uint8Array(await content.slice(position, Math.min(content.size, position + length)).arrayBuffer())
  }
  const write = async (position: number, data: Uint8Array): Promise<number> => {
    if (!writable) throw fsError(undefined, 'the file is not open for writing', { code: 'denied', platformCode: 'EBADF' })
    const sink = await file.createWritable({ keepExistingData: true })
    await sink.write({ type: 'write', position, data })
    await sink.close()
    return data.byteLength
  }
  const size = async (): Promise<number> => (await file.getFile()).size
  return {
    id: name,
    name,
    closed,
    close: async () => { release() },
    read: async ({ position, length }) => await read(position, length),
    write: async ({ position, data }) => await write(position, data),
    readable: (range) => {
      let at = range?.start ?? 0
      return new ReadableStream<Uint8Array>({
        pull: async (controller) => {
          const end = Math.min(range?.end ?? Infinity, await size())
          const chunk = at >= end ? new Uint8Array(0) : await read(at, Math.min(65_536, end - at))
          if (chunk.byteLength === 0) {
            controller.close()
          } else {
            controller.enqueue(chunk)
            at += chunk.byteLength
          }
        }
      })
    },
    writable: (range) => {
      let position = range?.start ?? 0
      return new WritableStream<Uint8Array>({ write: async (chunk) => { position += await write(position, chunk) } })
    },
    stat: async () => await statOf(file),
    truncate: async (length) => {
      const sink = await file.createWritable({ keepExistingData: true })
      await sink.truncate(length)
      await sink.close()
    },
    sync: async () => {}
  }
}

/** The flags `orivon.fs.open` takes: `w` and `a` create, `w` empties, `x` refuses a file that exists, `+` and `w` and `a` write. */
function intent (flags: string): { create: boolean, truncate: boolean, exclusive: boolean, writable: boolean } {
  const first = flags[0] ?? 'r'
  return { create: first === 'w' || first === 'a', truncate: first === 'w', exclusive: flags.includes('x'), writable: first !== 'r' || flags.includes('+') }
}

export function createOpfsFs (root: OpfsDirectory): WasiFs {
  return {
    open: async (path, flags) => {
      const want = intent(flags)
      const { directory, name } = await parentOf(root, path)
      const existed = await directory.getFileHandle(name).then(() => true, () => false)
      if (existed && want.exclusive) throw fsError(undefined, `${path} exists`, { code: 'exists', platformCode: 'EEXIST' })
      const file = await directory.getFileHandle(name, { create: want.create }).catch((error: unknown) => { throw fsError(error, `${path}: no such file`) })
      if (want.truncate && existed) await (await file.createWritable()).close()
      return handleOf(file, name, want.writable)
    },
    stat: async (path) => await statOf(await entryAt(root, path)),
    readdir: async (path) => {
      const entry = await entryAt(root, path)
      if (entry.kind !== 'directory') throw fsError(undefined, `${path} is not a directory`, { code: 'invalid', platformCode: 'ENOTDIR' })
      const names: string[] = []
      for await (const name of entry.keys()) names.push(name)
      return names
    },
    mkdir: async (path, options) => {
      const parts = segments(path)
      if (options?.recursive === true) { await directoryAt(root, parts, true); return }
      const { directory, name } = await parentOf(root, path)
      const existing = await directory.getDirectoryHandle(name).then(() => true, () => false)
      if (existing) throw fsError(undefined, `${path} exists`, { code: 'exists', platformCode: 'EEXIST' })
      await directory.getDirectoryHandle(name, { create: true }).catch((error: unknown) => { throw fsError(error, `${path}: cannot create`) })
    },
    rm: async (path, options) => {
      const { directory, name } = await parentOf(root, path)
      await directory.removeEntry(name, { recursive: options?.recursive === true }).catch((error: unknown) => { throw fsError(error, `${path}: cannot remove`) })
    },
    rename: async (from, to) => {
      const entry = await entryAt(root, from)
      const target = await parentOf(root, to, false)
      await (entry as { move: (directory: OpfsDirectory, name: string) => Promise<void> }).move(target.directory, target.name).catch((error: unknown) => { throw fsError(error, `${from}: cannot move`) })
    }
  }
}
