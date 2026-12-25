// The node's files, as the WASI host's WasiFs, over the page's own storage. Every file is held whole in memory and written back to the store when it is synced, closed
// or flushed; a path the node keeps only for this run (its key, in plain form) is never written to the store, so it dies with the page. A path arrives relative to the
// node's directory ('.' is the directory itself); one that climbs out by `..` is refused.
import type { FileHandle, FileStat } from '../../../contracts/index.js'
import { fail } from '../../../broker/errors.js'
import type { WasiFs } from 'orivon-shim/wasi/context.js'
import { VAULT_PATH_PREFIX } from '../publisher/page-vault.js'
import type { PageStore } from './page-store.js'

/** The files the node holds open at once. */
export const MAX_OPEN_FILES = 64
const OPEN_FLAGS: ReadonlySet<string> = new Set(['r', 'r+', 'w', 'w+', 'wx', 'wx+', 'a', 'a+'])

interface Held {
  bytes: Uint8Array
  mtimeMs: number
  dirty: boolean
}

export interface PageFiles {
  readonly fs: WasiFs
  /** Writes every changed file that is kept back to the store. */
  readonly flush: () => Promise<void>
}

export interface PageFsOptions {
  /** Whether a file is written to the store; a file this says no to lives in memory for the run. Absent: all are kept. */
  readonly keep?: (path: string) => boolean
  readonly now?: () => number
}

/** The page's vault shares the store and is no part of the node's directory: it is neither listed nor read, and nothing of the node's is written there. */
const VAULT_FOLDER = VAULT_PATH_PREFIX.slice(0, -1)
const inVault = (path: string): boolean => path === VAULT_FOLDER || path.startsWith(VAULT_PATH_PREFIX)

/** The path as its segments, or a refusal: absolute paths, `..`, NUL and an empty segment's neighbours are not the node's. */
function segmentsOf (path: string): string[] {
  if (typeof path !== 'string' || path.includes('\0') || path.startsWith('/')) throw fail('denied', `${String(path)} is outside the node's directory`)
  const segments: string[] = []
  for (const segment of path.split('/')) {
    if (segment === '..') throw fail('denied', `${path} is outside the node's directory`)
    if (segment !== '' && segment !== '.') segments.push(segment)
  }
  return segments
}

export async function createPageFiles (store: PageStore, options: PageFsOptions = {}): Promise<PageFiles> {
  const now = options.now ?? Date.now
  const keep = options.keep ?? (() => true)
  const files = new Map<string, Held>()
  const folders = new Set<string>()
  for (const path of await store.keys()) {
    if (inVault(path)) continue
    const bytes = await store.get(path)
    if (bytes !== undefined) files.set(path, { bytes, mtimeMs: 0, dirty: false })
  }
  let open = 0

  const isFolder = (path: string): boolean => path === '' || folders.has(path) || [...files.keys()].some((file) => file.startsWith(`${path}/`)) || [...folders].some((folder) => folder.startsWith(`${path}/`))
  const statOf = (path: string): FileStat => {
    const file = files.get(path)
    if (file !== undefined) return { size: file.bytes.length, isFile: true, isDirectory: false, mtimeMs: file.mtimeMs }
    if (isFolder(path)) return { size: 0, isFile: false, isDirectory: true, mtimeMs: 0 }
    throw fail('notFound', `${path === '' ? '.' : path} does not exist`)
  }
  const write = async (path: string, file: Held): Promise<void> => {
    if (file.dirty && keep(path)) await store.put(path, file.bytes)
    file.dirty = false
  }
  const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
  const notVault = (path: string): void => { if (inVault(path)) throw fail('denied', `${path} is not the node's`) }
  const needParent = (path: string): void => {
    const parent = parentOf(path)
    if (parent !== '' && !isFolder(parent)) throw fail('notFound', `${parent} does not exist`)
    if (files.has(parent)) throw fail('invalid', `${parent} is a file`)
  }

  function handleOf (path: string, held: Held, flags: string): FileHandle {
    let shut = false
    let done: () => void = () => {}
    const closed = new Promise<void>((resolve) => { done = resolve })
    const writable = flags !== 'r'
    const end = (): never => { throw fail('closed', 'the file is closed') }
    const sync = async (): Promise<void> => { await write(path, held) }
    return {
      id: `swarm-node-file-${globalThis.crypto.randomUUID()}`,
      name: path.slice(path.lastIndexOf('/') + 1),
      closed,
      close: async () => {
        if (shut) return
        shut = true
        open -= 1
        await sync()
        done()
      },
      read: async ({ position, length }) => {
        if (shut) end()
        return held.bytes.slice(position, position + length)
      },
      write: async ({ position, data }) => {
        if (shut) end()
        if (!writable) throw fail('denied', 'the file was opened for reading')
        const at = flags.startsWith('a') ? held.bytes.length : position
        if (at + data.length > held.bytes.length) {
          const grown = new Uint8Array(at + data.length)
          grown.set(held.bytes)
          held.bytes = grown
        }
        held.bytes.set(data, at)
        held.mtimeMs = now()
        held.dirty = true
        return data.length
      },
      readable: () => { throw fail('unavailable', 'streams are not served') },
      writable: () => { throw fail('unavailable', 'streams are not served') },
      stat: async () => ({ size: held.bytes.length, isFile: true, isDirectory: false, mtimeMs: held.mtimeMs }),
      truncate: async (length) => {
        if (shut) end()
        if (!writable) throw fail('denied', 'the file was opened for reading')
        const resized = new Uint8Array(length)
        resized.set(held.bytes.subarray(0, length))
        held.bytes = resized
        held.mtimeMs = now()
        held.dirty = true
      },
      sync
    }
  }

  const fs: WasiFs = {
    open: async (given, flags) => {
      if (!OPEN_FLAGS.has(flags)) throw fail('invalid', 'unsupported open flags')
      const path = segmentsOf(given).join('/')
      if (isFolder(path)) throw fail('invalid', `${path === '' ? '.' : path} is a directory`)
      if (open >= MAX_OPEN_FILES) throw fail('limit', 'too many open files')
      if (flags !== 'r' && flags !== 'r+') notVault(path)
      let held = files.get(path)
      if (flags === 'r' || flags === 'r+') {
        if (held === undefined) throw fail('notFound', `${path} does not exist`)
      } else if (held !== undefined && flags.startsWith('wx')) {
        throw fail('exists', `${path} exists`)
      } else if (held === undefined) {
        needParent(path)
        held = { bytes: new Uint8Array(0), mtimeMs: now(), dirty: true }
        files.set(path, held)
      } else if (flags.startsWith('w')) {
        held.bytes = new Uint8Array(0)
        held.mtimeMs = now()
        held.dirty = true
      }
      open += 1
      return handleOf(path, held, flags)
    },
    stat: async (path) => statOf(segmentsOf(path).join('/')),
    // Names alone: a caller that asks for each entry's kind is ready for a file system that does not say it.
    readdir: (async (given: string) => {
      const path = segmentsOf(given).join('/')
      statOf(path)
      if (files.has(path)) throw fail('invalid', `${path} is a file`)
      const prefix = path === '' ? '' : `${path}/`
      const names = new Set<string>()
      for (const entry of [...files.keys(), ...folders]) if (entry.startsWith(prefix) && entry !== path) names.add(entry.slice(prefix.length).split('/')[0] ?? '')
      return [...names].sort()
    }) as unknown as WasiFs['readdir'],
    mkdir: async (given, mkdirOptions) => {
      const segments = segmentsOf(given)
      const path = segments.join('/')
      notVault(path)
      if (files.has(path)) throw fail('exists', `${path} is a file`)
      if (mkdirOptions?.recursive !== true) {
        if (isFolder(path)) throw fail('exists', `${path} exists`)
        needParent(path)
        folders.add(path)
        return
      }
      for (let index = 1; index <= segments.length; index += 1) {
        const part = segments.slice(0, index).join('/')
        if (files.has(part)) throw fail('exists', `${part} is a file`)
        folders.add(part)
      }
    },
    rm: async (given, rmOptions) => {
      const path = segmentsOf(given).join('/')
      if (path === '') throw fail('denied', 'the node\'s directory is not removed')
      notVault(path)
      statOf(path)
      if (!files.has(path) && rmOptions?.recursive !== true && [...files.keys(), ...folders].some((entry) => entry.startsWith(`${path}/`))) throw fail('invalid', `${path} is not empty`)
      for (const entry of [...files.keys()]) {
        if (entry === path || entry.startsWith(`${path}/`)) { files.delete(entry); if (keep(entry)) await store.delete(entry) }
      }
      for (const folder of [...folders]) if (folder === path || folder.startsWith(`${path}/`)) folders.delete(folder)
    },
    rename: async (from, to) => {
      const source = segmentsOf(from).join('/')
      const target = segmentsOf(to).join('/')
      notVault(target)
      const file = files.get(source)
      if (file === undefined) throw fail('notFound', `${source} does not exist`)
      if (isFolder(target)) throw fail('invalid', `${target} is a directory`)
      needParent(target)
      files.delete(source)
      if (keep(source)) await store.delete(source)
      files.set(target, { ...file, dirty: true })
      await write(target, files.get(target) as Held)
    }
  }

  return {
    fs,
    flush: async () => { for (const [path, file] of files) await write(path, file) }
  }
}
