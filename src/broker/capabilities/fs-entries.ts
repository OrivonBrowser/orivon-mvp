// A listing with kinds, `rmdir`, `utimes` and `chmod`: `orivon.fs`'s calls for them, and the one rule for each that a picked
// folder's handle applies too, whichever root the path is under.
//
// A LINK SAYS WHAT `stat` WOULD. The system's listing gives each entry's kind with no further call, except for a symbolic
// link. A link is put through the same confinement and `stat` a call naming it would go through, so a listing tells the
// app nothing about what lies outside its folder: a link that leads there, or nowhere, is neither a file nor a folder.

import { posix } from 'node:path'
import { errnoOf, fail } from '../errors.js'
import { confinePath } from '../policy/paths.js'
import { LIMITS } from '../../contracts/index.js'
import type { DirectoryEntry, Grant } from '../../contracts/index.js'
import type { BrokerFsMethods, BrokerFsSync, BrokerFsSyncMethods, FileTimes, OpenedFile, RawDirEntry, RawFileStat } from '../fs-contracts.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'

/** The folder listed: the root it is confined to, the path the app gave for it, and `confinePath`'s own `realpath`. */
export interface Listed {
  readonly root: string
  readonly path: string
  readonly realpath: (path: string) => string
  readonly readLink?: ((path: string) => string | undefined) | undefined
}

const NEITHER = { isFile: false, isDirectory: false }

/** The confined path `name` in `listed` is opened by, or `undefined` where a call naming it would be refused. */
function linkTarget (listed: Listed, name: string): string | undefined {
  const confined = confinePath(listed.root, posix.join(listed.path, name), listed.realpath, { readLink: listed.readLink })
  return confined.ok ? confined.resolved : undefined
}

function plain ({ name, isFile, isDirectory }: RawDirEntry): DirectoryEntry {
  return { name, isFile, isDirectory }
}

/** `entries` as the app sees them; `stat` is asked about links only. */
export async function describeEntries (entries: readonly RawDirEntry[], listed: Listed, stat: (path: string) => Promise<RawFileStat>): Promise<DirectoryEntry[]> {
  const described: DirectoryEntry[] = []
  for (const entry of entries) {
    if (!entry.isLink) {
      described.push(plain(entry))
      continue
    }
    const target = linkTarget(listed, entry.name)
    let kind = NEITHER
    if (target !== undefined) {
      try {
        kind = await stat(target)
      } catch {
        // Gone, or a link to nothing: `stat` would fail, so it has no kind.
      }
    }
    described.push({ name: entry.name, isFile: kind.isFile, isDirectory: kind.isDirectory })
  }
  return described
}

/** `describeEntries`, blocking. */
describeEntries.sync = (entries: readonly RawDirEntry[], listed: Listed, stat: (path: string) => RawFileStat): DirectoryEntry[] =>
  entries.map((entry) => {
    if (!entry.isLink) return plain(entry)
    const target = linkTarget(listed, entry.name)
    let kind = NEITHER
    if (target !== undefined) {
      try {
        kind = stat(target)
      } catch {
        // As above.
      }
    }
    return { name: entry.name, isFile: kind.isFile, isDirectory: kind.isDirectory }
  })

/**
 * The two ways a `rmdir` is refused that a program tells apart, each with the errno as `platformCode`. Anything else is
 * returned as it came, for `mapIoError`.
 */
export function rmdirFailure (error: unknown): unknown {
  const errno = errnoOf(error)
  // POSIX lets a system answer EEXIST for a folder with entries in it.
  if (errno === 'ENOTEMPTY' || errno === 'EEXIST') return fail('exists', 'the folder is not empty', undefined, 'ENOTEMPTY')
  if (errno === 'ENOTDIR') return fail('invalid', 'that is not a folder', undefined, 'ENOTDIR')
  return error
}

/** Refuses as 'invalid' anything but at least one date, each a finite number every supported system can store. */
export function assertFileTimes ({ atimeMs, mtimeMs }: FileTimes): void {
  const given = [atimeMs, mtimeMs].filter((time) => time !== undefined)
  if (given.length === 0 || !given.every((time) => Number.isFinite(time) && time >= 0 && time <= LIMITS.maxFileTimeMs)) {
    throw fail('invalid', 'utimes takes atimeMs, mtimeMs or both, each from 0 to LIMITS.maxFileTimeMs')
  }
}

/**
 * A mode `orivon.fs.chmod` takes: permission bits only, the owner's read and write left, and search on a folder, or
 * the browser could no longer read, list, count or remove what the app keeps. Refused rather than adjusted, so that
 * `stat` never answers a mode other than the one set.
 */
export function assertFileMode (mode: number, directory: boolean): void {
  const owner = directory ? 0o700 : 0o600
  if (!Number.isInteger(mode) || mode < 0 || mode > 0o777 || (mode & owner) !== owner) {
    throw fail('invalid', 'chmod takes permission bits (0o777 at most) that leave the owner able to read and write, and to search a folder')
  }
}

/** A stat of what the user picked: the mode of their own file is not the app's to learn. */
export function withoutMode ({ mode, ...stat }: RawFileStat): RawFileStat { return stat }

/** An open file of what the user picked, whose `stat` says no mode either. */
export function pickedFile (opened: OpenedFile): OpenedFile {
  return { ...opened, stat: async () => withoutMode(await opened.stat()) }
}

/** What a system answers when a file cannot be opened for writing and may still be read. */
const NO_WRITE: ReadonlySet<string> = new Set(['EACCES', 'EPERM', 'EROFS'])

function refuseWrite (): never {
  throw fail('denied', 'the picked file cannot be written')
}

/**
 * A picked file, open for reading and writing, or for reading alone where the person can only read it: every write on
 * it is then 'denied'.
 */
export async function openPickedFile (open: (path: string, flags: string) => Promise<OpenedFile>, path: string): Promise<OpenedFile> {
  try {
    return pickedFile(await open(path, 'r+'))
  } catch (error) {
    if (!NO_WRITE.has(errnoOf(error) ?? '')) throw error
  }
  return pickedFile({
    ...await open(path, 'r'),
    write: async () => refuseWrite(),
    truncate: async () => refuseWrite(),
    writable: () => new WritableStream<Uint8Array>({ write: () => refuseWrite() })
  })
}

/** The most names a blocking listing returns: about a tenth of a second of the main thread. The asynchronous call has no such limit. */
export const SYNC_LIST_ENTRY_LIMIT = 100_000

/** `readdir` and `stat` alone may name the app's files folder itself. */
export const READS_ROOT = { allowRoot: true }

/** A path of one origin's files that has passed the grant check and confinement, and the grant it passed under. */
export interface ConfinedForOrigin { root: string, resolved: string, grant: Grant }

/** What ./fs.ts lends these calls, so that they are confined and budgeted by the same code as its own. */
export interface FsEntriesOptions {
  readonly deps: CreateBrokerOptions
  readonly canonical: (origin: string) => string
  readonly confineForOrigin: (key: string, path: string, options?: { allowRoot?: boolean }) => ConfinedForOrigin
  readonly runFsIo: <T>(key: string, grant: Grant, io: () => Promise<T>) => Promise<T>
  readonly syncIo: () => BrokerFsSync
  readonly tooLargeForSync: () => Error
}

type EntryCall = 'readdirKinds' | 'rmdir' | 'utimes' | 'chmod'

export function createFsEntries ({ deps, canonical, confineForOrigin, runFsIo, syncIo, tooLargeForSync }: FsEntriesOptions):
Pick<BrokerFsMethods, EntryCall> & { sync: Pick<BrokerFsSyncMethods, EntryCall> } {
  async function readdirKinds (origin: string, path: string): Promise<readonly DirectoryEntry[]> {
    const key = canonical(origin)
    const { root, resolved, grant } = confineForOrigin(key, path, READS_ROOT)
    return await runFsIo(key, grant, async () => await describeEntries(
      await deps.fs.readdirKinds(resolved), { root, path, realpath: deps.fs.realpathSync, readLink: deps.fs.readLink }, async (target) => await deps.fs.stat(target)))
  }

  /** An empty folder holds no bytes, so the quota does not move. */
  async function rmdir (origin: string, path: string): Promise<void> {
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path)
    await runFsIo(key, grant, async () => {
      try {
        await deps.fs.rmdir(resolved)
      } catch (error) {
        throw rmdirFailure(error)
      }
    })
  }

  async function utimes (origin: string, path: string, times: FileTimes): Promise<void> {
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path)
    assertFileTimes(times)
    await runFsIo(key, grant, async () => { await deps.fs.utimes(resolved, times) })
  }

  /** The mode is checked before anything is read, and again, by the adapter, against what it is about to change. */
  async function chmod (origin: string, path: string, mode: number): Promise<void> {
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path)
    assertFileMode(mode, false)
    await runFsIo(key, grant, async () => { await deps.fs.chmod(resolved, mode, (directory) => { assertFileMode(mode, directory) }) })
  }

  const sync: Pick<BrokerFsSyncMethods, EntryCall> = {
    chmod: (origin, path, mode) => {
      const { resolved } = confineForOrigin(canonical(origin), path)
      assertFileMode(mode, false)
      syncIo().chmod(resolved, mode, (directory) => { assertFileMode(mode, directory) })
    },
    readdirKinds: (origin, path) => {
      const { root, resolved } = confineForOrigin(canonical(origin), path, READS_ROOT)
      const io = syncIo()
      if (io.holdsMoreThan?.(resolved, SYNC_LIST_ENTRY_LIMIT) === true) throw tooLargeForSync()
      return describeEntries.sync(io.readdirKinds(resolved), { root, path, realpath: deps.fs.realpathSync, readLink: deps.fs.readLink }, (target) => io.stat(target))
    },
    rmdir: (origin, path) => {
      const { resolved } = confineForOrigin(canonical(origin), path)
      try {
        syncIo().rmdir(resolved)
      } catch (error) {
        throw rmdirFailure(error)
      }
    },
    utimes: (origin, path, times) => {
      const { resolved } = confineForOrigin(canonical(origin), path)
      assertFileTimes(times)
      syncIo().utimes(resolved, times)
    }
  }

  return { readdirKinds, rmdir, utimes, chmod, sync }
}
