import { BackendError } from '../storage/backend.js'
import type { BackendFile, BackendStat, FileBackend, OpenMode } from '../storage/backend.js'

/** A backend over maps: the files by path and the directories by path. */
export function memoryBackend (): FileBackend & { readonly files: Map<string, Uint8Array>, readonly directories: Set<string>, readonly opens: () => number } {
  const files = new Map<string, Uint8Array>()
  const directories = new Set<string>([''])
  let opens = 0
  const parentOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 0))
  const ensureParent = (path: string): void => { if (!directories.has(parentOf(path))) throw new BackendError('notFound', `${parentOf(path)} does not exist`) }
  return {
    files,
    directories,
    opens: () => opens,
    open: async (path, mode: OpenMode) => {
      ensureParent(path)
      const exists = files.has(path)
      if (exists && mode.create && mode.exclusive) throw new BackendError('exists', `${path} exists`)
      if (!exists && !mode.create) throw new BackendError('notFound', `${path} does not exist`)
      if (!exists || mode.truncate) files.set(path, new Uint8Array(0))
      opens += 1
      const file: BackendFile = {
        read: async (position, length) => (files.get(path) ?? new Uint8Array(0)).slice(position, position + length),
        write: async (position, data) => {
          const old = files.get(path) ?? new Uint8Array(0)
          const grown = new Uint8Array(Math.max(old.length, position + data.length))
          grown.set(old)
          grown.set(data, position)
          files.set(path, grown)
          return data.length
        },
        size: async () => files.get(path)?.length ?? 0,
        truncate: async (length) => { const old = files.get(path) ?? new Uint8Array(0); const next = new Uint8Array(length); next.set(old.subarray(0, length)); files.set(path, next) },
        flush: async () => {},
        close: async () => {}
      }
      return file
    },
    stat: async (path): Promise<BackendStat> => {
      const file = files.get(path)
      if (file !== undefined) return { size: file.length, isFile: true, isDirectory: false, mtimeMs: 0 }
      if (directories.has(path)) return { size: 0, isFile: false, isDirectory: true, mtimeMs: 0 }
      throw new BackendError('notFound', `${path} does not exist`)
    },
    readdir: async (path) => {
      if (!directories.has(path)) throw new BackendError('notFound', `${path} does not exist`)
      const inside = (entry: string): boolean => parentOf(entry) === path && entry !== path && entry !== ''
      return [...files.keys(), ...directories].filter(inside).map((entry) => entry.slice(entry.lastIndexOf('/') + 1))
    },
    mkdir: async (path, recursive) => {
      if (directories.has(path) && !recursive) throw new BackendError('exists', `${path} exists`)
      if (!recursive) ensureParent(path)
      const parts = path.split('/')
      for (let index = 1; index <= parts.length; index++) directories.add(parts.slice(0, index).join('/'))
    },
    remove: async (path, recursive) => {
      if (files.delete(path)) return
      if (!directories.has(path)) throw new BackendError('notFound', `${path} does not exist`)
      const inside = [...files.keys(), ...directories].filter((entry) => entry.startsWith(`${path}/`))
      if (inside.length > 0 && !recursive) throw new BackendError('denied', `${path} is not empty`)
      for (const entry of inside) { files.delete(entry); directories.delete(entry) }
      directories.delete(path)
    },
    rename: async (from, to) => {
      const file = files.get(from)
      if (file === undefined) throw new BackendError('notFound', `${from} does not exist`)
      files.delete(from)
      files.set(to, file)
    }
  }
}
