// The folders a profile has loaded as unpacked integrations, kept beside the registry's files so that the Unpacked page can list them and a reload finds the
// folder again. Read only when first asked, and a profile that never loads a folder has no file. What runs is always the copy pinned at the last load, so
// this file records where a folder was and what it held, never what to run. A private session keeps it in memory only. A file that cannot be used as a whole is left
// as `readStoredFile` leaves it (a copy beside it, and bytes that are not JSON start an empty list); while it is left, a folder lasts for the run only, and the store says so.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { noteStore, prefixed } from '../integrations/kept-stores.js'
import { INTEGRATIONS_DIR, isRecord, isStoredFileBlocked, mustLeave, readStoredFile } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'

export const UNPACKED_FILE = 'unpacked.json'

const VERSION = 1
const LIST_KEY = 'folders'
const STORE = 'unpacked'
const WORDS = { area: STORE, what: 'The folders loaded as unpacked integrations' } as const

/** One folder: the origin it is served at, where it was, the bundle hash of the files read from it at the last load, and when it was first added (milliseconds since the epoch). */
export interface UnpackedFolder {
  readonly origin: string
  readonly path: string
  readonly bundleHash: string
  readonly addedAt: number
}

export interface UnpackedStore {
  /** Every folder, in the order they were added. */
  list: () => readonly UnpackedFolder[]
  get: (origin: string) => UnpackedFolder | undefined
  /** Adds the folder, or replaces the one of the same origin. False when it could not be written down: it then stands for this run only. */
  put: (folder: UnpackedFolder) => boolean
  /** Forgets the folder. False when the change could not be written down. */
  remove: (origin: string) => boolean
}

export interface UnpackedStoreOptions {
  /** The profile folder; absent, nothing is written. */
  readonly userData: string | undefined
  readonly log?: Log
}

function readFolder (value: unknown): UnpackedFolder | undefined {
  if (!isRecord(value)) return undefined
  const { origin, path, bundleHash, addedAt } = value
  if (typeof origin !== 'string' || !isUnpackedOrigin(origin)) return undefined
  if (typeof path !== 'string' || path === '' || typeof bundleHash !== 'string' || bundleHash === '') return undefined
  if (typeof addedAt !== 'number' || !Number.isFinite(addedAt)) return undefined
  return { origin, path, bundleHash, addedAt }
}

const same = (a: UnpackedFolder, b: UnpackedFolder): boolean => a.path === b.path && a.bundleHash === b.bundleHash && a.addedAt === b.addedAt

interface Opened {
  readonly folders: Map<string, UnpackedFolder>
  /** Whether the file must be left as it is: it could not be read or copied, or it is of a version this build does not read. */
  readonly blocked: boolean
}

function open (path: string, log: Log): Opened {
  const read = readStoredFile(path, VERSION, log, { list: LIST_KEY, ownNote: true })
  if (read.kind !== 'read') {
    noteStore(WORDS, read, 0, UNPACKED_FILE)
    return { folders: new Map(), blocked: mustLeave(read) || isStoredFileBlocked(path) }
  }
  const listed = read.file[LIST_KEY] as readonly unknown[]
  const folders = new Map<string, UnpackedFolder>()
  for (const value of listed) {
    const folder = readFolder(value)
    if (folder !== undefined) folders.set(folder.origin, folder)
  }
  if (folders.size < listed.length) {
    log(`[${STORE}] ${String(listed.length - folders.size)} entries of the file cannot be read, or repeat another, and are dropped at the next save`)
    noteProblem({ area: STORE, summary: `${WORDS.what}: some entries of the file could not be read and were left out.`, code: 'dropped', detail: UNPACKED_FILE })
  }
  return { folders, blocked: isStoredFileBlocked(path) }
}

export function createUnpackedStore (options: UnpackedStoreOptions): UnpackedStore {
  const log = prefixed(options.log ?? ((message: string) => { console.warn(message) }), STORE)
  const path = options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, UNPACKED_FILE)
  let opened: Opened | undefined
  const state = (): Opened => {
    opened ??= path === undefined ? { folders: new Map(), blocked: false } : open(path, log)
    return opened
  }
  const save = (): boolean => {
    const { folders, blocked } = state()
    if (path === undefined || options.userData === undefined) return true
    if (blocked) {
      log(`[${STORE}] the file could not be read and is not written over`)
      noteProblem({ area: STORE, summary: `${WORDS.what}: a change is remembered until Orivon closes only, because the file that holds them is left as it is.`, code: 'not-saved', detail: UNPACKED_FILE })
      return false
    }
    try {
      mkdirSync(join(options.userData, INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      writeFileAtomic(path, `${JSON.stringify({ version: VERSION, [LIST_KEY]: [...folders.values()] }, null, 2)}\n`)
      return true
    } catch (error) {
      log(`[${STORE}] the folders could not be saved: ${String(error)}`)
      return false
    }
  }
  return {
    list: () => [...state().folders.values()],
    get: (origin) => state().folders.get(origin),
    put: (folder) => {
      const { folders } = state()
      const held = folders.get(folder.origin)
      if (held !== undefined && same(held, folder)) return true
      folders.set(folder.origin, folder)
      return save()
    },
    remove: (origin) => {
      const { folders } = state()
      if (!folders.delete(origin)) return true
      return save()
    }
  }
}
