// Every store under src/main/ and src/broker/grants/ that persists a small
// JSON file uses this instead of a bare write, so a crash mid-write leaves
// the previous file intact rather than truncated. Each path has exactly one
// writer per process -- DebouncedWriter gives every async store that, and a
// sync store is only ever called from its one owning object -- so the temp
// name only needs to be unique per process, not per call.
//
// `groupNewFiles` (below) lets a caller make several writes durable together
// for the files it names that did not exist: what it gives up is only for
// those, and only if the computer itself stops before the group closes.

import { closeSync, existsSync, fsyncSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { open, rename, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Scoped by this process's pid: two processes can legitimately write the same path -- a profile store, for
 * one, writes another profile's `profile.json` from whichever process the person is renaming or deleting it
 * from -- and a name shared between them would let one process's temp file collide with, or its failure
 * cleanup unlink, the other's. */
export const tmpPathFor = (path: string): string => `${path}.${String(process.pid)}.tmp`

/** How many files or folders a closing group makes durable at once. */
const GROUP_SYNCS_AT_ONCE = 8

/** The open groups, each with the question that says which paths it may defer. */
const openGroups = new Set<{ readonly defers: (path: string) => boolean }>()
/** What the open groups have met, and whether each path was new then. Emptied when the last of them closes. */
const metInGroup = new Map<string, boolean>()

/** Whether this write of `path` is left for a group to make durable: decided the first time an open group meets the path, and kept until the last one closes. */
function isDeferred (path: string): boolean {
  const known = metInGroup.get(path)
  if (known !== undefined) return known
  if (![...openGroups].some((group) => group.defers(path))) return false
  const isNew = !existsSync(path)
  metInGroup.set(path, isNew)
  return isNew
}

/**
 * Opens a group. While one is open, `writeFileAtomic` of a path that `defers` accepts and that did not exist when a group first met it
 * renames the temp file into place with neither fsync, so a reader and a crash of the process still see whole files; the path is remembered.
 * A path that existed, and one no open group accepts, is written as always. Groups that overlap are one group: nothing is made durable until
 * the last of them closes, which only lengthens the time the earlier one's files wait.
 *
 * Answers the function that closes it. The last close stops the remembering at once (a write after it is durable as always), then makes each
 * remembered file durable once and each of their folders once, off the main thread, however often each was written, and answers how many files
 * it made durable. A file that is gone is skipped, a failure is logged once and never thrown, and closing again does nothing.
 *
 * Name only files the next start can lose, or find empty, with no harm: if the computer stops before the close, such a file may be either.
 */
export function groupNewFiles (defers: (path: string) => boolean): () => Promise<number> {
  const group = { defers }
  openGroups.add(group)
  return async () => {
    if (!openGroups.delete(group) || openGroups.size > 0) return 0
    const files = [...metInGroup].filter(([, isNew]) => isNew).map(([path]) => path)
    metInGroup.clear()
    return await makeDurable(files)
  }
}

async function eachInTurn<T> (items: readonly T[], each: (item: T) => Promise<void>): Promise<void> {
  const rest = items.values()
  await Promise.all(Array.from({ length: GROUP_SYNCS_AT_ONCE }, async () => {
    for (const item of rest) await each(item)
  }))
}

async function makeDurable (files: readonly string[]): Promise<number> {
  const folders = new Set<string>()
  let synced = 0
  const failures: unknown[] = []
  await eachInTurn(files, async (path) => {
    try {
      // `r+`: Windows flushes only a handle opened for writing.
      const handle = await open(path, 'r+')
      try {
        await handle.sync()
      } finally {
        await handle.close()
      }
      synced += 1
      folders.add(dirname(path))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failures.push(error)
    }
  })
  await eachInTurn([...folders], async (dir) => { await fsyncDirectoryAsync(dir).catch((error: unknown) => { failures.push(error) }) })
  if (failures.length > 0) console.warn(`[files] ${String(failures.length)} of the files or folders of a group of writes could not be made durable: ${String(failures[0])}`)
  return synced
}

/**
 * Windows answers a rename onto a file that another program holds open (antivirus, a backup, a sync client) with one of
 * these, and lets go within a moment; other systems replace it.
 */
const HELD_CODES: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY'])
/** The waits between tries, a second and a half in all: a synchronous caller holds its process for them. */
const HELD_WAITS_MS: readonly number[] = [50, 100, 200, 400, 800]

/** `operation`, tried again while Windows refuses it for a file another program holds; any other error is thrown at once. */
export function whileHeld<T> (operation: () => T, platform: NodeJS.Platform = process.platform): T {
  for (let tried = 0; ; tried += 1) {
    try {
      return operation()
    } catch (error) {
      const wait = heldWait(error, tried, platform)
      if (wait === undefined) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
    }
  }
}

export async function whileHeldAsync<T> (operation: () => Promise<T>, platform: NodeJS.Platform = process.platform): Promise<T> {
  for (let tried = 0; ; tried += 1) {
    try {
      return await operation()
    } catch (error) {
      const wait = heldWait(error, tried, platform)
      if (wait === undefined) throw error
      await new Promise((resolve) => { setTimeout(resolve, wait) })
    }
  }
}

function heldWait (error: unknown, tried: number, platform: NodeJS.Platform): number | undefined {
  return platform === 'win32' && HELD_CODES.has((error as NodeJS.ErrnoException).code ?? '') ? HELD_WAITS_MS[tried] : undefined
}

/**
 * Writes `text` to `path` atomically: a temp file in the SAME directory
 * (`renameSync` across filesystems is not atomic, and is sometimes refused
 * outright), fsynced before the rename so the bytes are actually on disk and
 * not just buffered when the rename lands, then renamed over `path`, then
 * the containing directory fsynced so the entry naming those bytes is
 * durable too (`fsyncDirectory` below).
 * POSIX `rename` replaces its target as one atomic operation -- there is no
 * window where a reader sees a partially-written file, only the old
 * complete one or the new complete one.
 *
 * A bare `writeFileSync(path, text)` has no such guarantee: a process that
 * dies mid-write can leave `path` truncated, and the old contents are gone
 * either way. A write that can only ever land whole, or not at all, is what
 * keeps a crash from destroying what was there before.
 *
 * `mode` is the permission bits the new file is created with, so a file that must not be world-readable never
 * is, not even for the moment before a later chmod.
 */
export function writeFileAtomic (path: string, text: string | Uint8Array, mode?: number): void {
  const deferred = openGroups.size > 0 && isDeferred(path)
  const tmp = tmpPathFor(path)
  try {
    const fd = openSync(tmp, 'w', mode)
    try {
      writeFileSync(fd, text)
      if (!deferred) fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    whileHeld(() => { renameSync(tmp, path) })
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      // Best effort: nothing to remove if the open itself failed, or a
      // concurrent attempt's cleanup already won.
    }
    throw error
  }
  if (!deferred) fsyncDirectory(dirname(path))
}

/**
 * `writeFileAtomic`'s async twin, for a store built on `node:fs/promises`.
 * Same shape, through one open file handle just as the sync version is
 * through one file descriptor: write the temp file, fsync it, rename it
 * over `path`, fsync the directory.
 */
export async function writeFileAtomicAsync (path: string, text: string | Uint8Array): Promise<void> {
  const tmp = tmpPathFor(path)
  try {
    const handle = await open(tmp, 'w')
    try {
      await handle.writeFile(text, typeof text === 'string' ? 'utf8' : undefined)
      await handle.sync()
    } catch (error) {
      // A close failure here would otherwise replace the error that actually matters -- the one from
      // writeFile/sync -- since a throw inside a finally block overrides one already in flight.
      await handle.close().catch(() => {})
      throw error
    }
    await handle.close()
    await whileHeldAsync(async () => { await rename(tmp, path) })
  } catch (error) {
    try {
      await unlink(tmp)
    } catch {
      // Best effort: nothing to remove if the open itself failed, or a
      // concurrent attempt's cleanup already won.
    }
    throw error
  }
  await fsyncDirectoryAsync(dirname(path))
}

/**
 * Flushes the DIRECTORY ENTRY the rename above just created. Syncing the
 * file's contents is only half of it: on ext4, XFS and others the entry
 * naming those contents is metadata with its own write-back, so a crash
 * between the rename and the next commit can leave the new file's bytes on
 * disk with nothing pointing at them.
 *
 * BEST EFFORT, deliberately. Windows has no equivalent -- opening a
 * directory as a file fails outright -- and some filesystems refuse fsync on
 * a directory handle. The rename itself has already succeeded by this point,
 * so the only thing lost is durability across a crash in the next few
 * seconds; failing the whole write over that would trade a real, common
 * outcome for a rare one.
 */
function fsyncDirectory (dir: string): void {
  let fd: number
  try {
    fd = openSync(dir, 'r')
  } catch {
    return
  }
  try {
    fsyncSync(fd)
  } catch {
    // See above: nothing to recover, the data is already renamed into place.
  } finally {
    closeSync(fd)
  }
}

/** `fsyncDirectory`'s async twin, same best-effort contract. */
async function fsyncDirectoryAsync (dir: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(dir, 'r')
  } catch {
    return
  }
  try {
    await handle.sync()
  } catch {
    // See fsyncDirectory: nothing to recover, the data is already renamed into place.
  } finally {
    await handle.close()
  }
}
