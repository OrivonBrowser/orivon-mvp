// The `BrokerFs` adapter -- the real filesystem half of ./node-adapters.ts,
// split out under code-guidelines.md Rule 2 because the five extended
// operations (mkdir, readdir, stat, rm, rename) would push that file past 500
// lines. Concern-based, not line-count-based: ./node-adapters.ts's own
// header has always drawn this exact line ("dialTcp/dialOne/resolveHost
// need only node:net/node:dns; nodeFs needs only node:fs") -- this file is
// that other half, made real. A pure move for readFile/writeFile: every
// test that exercised them keeps exercising the same code, imported from
// here instead.

import {
  chmodSync, closeSync, constants, existsSync, fchmodSync, fstatSync, openSync, opendirSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync
} from 'node:fs'
import type { Dirent } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import {
  lstat,
  mkdir,
  open as fsOpen,
  readdir as fsReaddir,
  rename as fsRename,
  rm as fsRm,
  rmdir as fsRmdir,
  stat as fsStat,
  utimes as fsUtimes,
  chmod as fsChmod
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BrokerFs, BrokerFsSync, FileTimes, RawDirEntry } from '../broker-contracts.js'
import { modeOf } from './file-mode.js'
import { openFile } from './open-file.js'
import { openRegular, openRegularSync, openSized } from './open-regular.js'
export { modeOf }
import { createFolderWatcher } from './folder-watcher.js'
import { appDataRoot, originHash } from '../grants/origin-hash.js'
import { readDescriptorLimit } from './descriptor-limit.js'
import { fail } from '../errors.js'
import { LIMITS } from '../../contracts/index.js'

/** A file up to this size is read in one call, where it still has the size it had when it was opened. */
const SMALL_FILE = 64 * 1024

/**
 * The whole of a small file; undefined, with the handle's position where it was, for a larger one and for any answer of another
 * length than the file had: it grew, or the system (a network drive, for one) gave part of it, which must not pass for the whole.
 */
async function readSmall (handle: FileHandle, size: number): Promise<Buffer | undefined> {
  if (size > SMALL_FILE) return undefined
  // One byte more than it had says whether it grew.
  const buffer = Buffer.alloc(size + 1)
  const { bytesRead } = await handle.read({ buffer, position: 0, length: size + 1 })
  return bytesRead === size ? buffer.subarray(0, size) : undefined
}

function toRawEntry (entry: Dirent): RawDirEntry {
  return { name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory(), isLink: entry.isSymbolicLink() }
}

function readLink (path: string): string | undefined {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : undefined
  } catch {
    return undefined
  }
}

/** `rmdir` of what is not a directory answers ENOENT on Windows and ENOTDIR elsewhere: this is the one answer for all. */
function notADirectory (): NodeJS.ErrnoException {
  return Object.assign(new Error('not a directory'), { code: 'ENOTDIR' })
}

// `chmod` holds the path open between the look at what it is and the change, so that another call renaming in between
// cannot have a mode checked for a file applied to a folder. Windows cannot open a folder and has no modes to lose, so
// it takes the path twice. Non-blocking: opening a FIFO would otherwise wait for a writer.
const OPEN_FOR_MODE = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)

async function chmodChecked (path: string, mode: number, check: (directory: boolean) => void): Promise<void> {
  if (process.platform === 'win32') {
    check((await fsStat(path)).isDirectory())
    await fsChmod(path, mode)
    return
  }
  const handle = await fsOpen(path, OPEN_FOR_MODE)
  try {
    check((await handle.stat()).isDirectory())
    await handle.chmod(mode)
  } finally {
    await handle.close()
  }
}

function chmodCheckedSync (path: string, mode: number, check: (directory: boolean) => void): void {
  if (process.platform === 'win32') {
    check(statSync(path).isDirectory())
    chmodSync(path, mode)
    return
  }
  const fd = openSync(path, OPEN_FOR_MODE)
  try {
    check(fstatSync(fd).isDirectory())
    fchmodSync(fd, mode)
  } finally {
    closeSync(fd)
  }
}

/** A date as `utimes` takes it. Node reads a negative number as "now", so an earlier date than 1970 already on a file goes as a `Date`. */
function timeValue (ms: number): number | Date {
  return ms < 0 ? new Date(ms) : ms / 1000
}

/** Both dates `utimes` needs, what `times` leaves out read from the file. */
function bothTimes (times: FileTimes, now: { atimeMs: number, mtimeMs: number }): [number | Date, number | Date] {
  return [timeValue(times.atimeMs ?? now.atimeMs), timeValue(times.mtimeMs ?? now.mtimeMs)]
}

/**
 * A one-time move off the ONE-TIME LAYOUT `rootFor` used to build:
 * `<userData>/apps/<hash>/files`, sibling to the LOADER's own state in that
 * same `apps/<hash>` directory (`../../loader/cache/node-storage.ts`'s
 * `code/`, `staging/`, `pin.json`). An app's own data and the loader's
 * pinned-code bookkeeping sharing one root meant a folder pick landing
 * inside `apps/<hash>/files` sat right beside `pin.json` -- the separate
 * root T13b actually asks for. `../grants/origin-hash.js`'s `appDataRoot`
 * is the new, sibling location.
 *
 * Runs at most once per origin, the first time `rootFor` is asked for it
 * this process -- `nodeFs`'s own `migratedOrigins` set below is what makes
 * that true, since `rootFor` is reached from `confineForOrigin` on every
 * `fs` call including the synchronous `readFileSync` path, and re-running
 * this on each one would mean a stat and, on conflict, a repeated log line
 * for the lifetime of the process. NEVER LOSES DATA: the old directory
 * moves only when the new one does not exist yet; if a previous run
 * already created (or partly created) the new one, the old directory is
 * left exactly where it is and this logs rather than picks a side -- a
 * silent merge could shadow a real file with a stale one from either side.
 */
function migrateFilesRoot (userDataPath: string, origin: string): void {
  const oldRoot = join(userDataPath, 'apps', originHash(origin), 'files')
  const newRoot = join(appDataRoot(userDataPath, origin), 'files')
  if (!existsSync(oldRoot)) return
  if (existsSync(newRoot)) {
    console.error('[broker] app data migration: both the old and new files roots exist for one app; keeping the new root and leaving the old one in place', oldRoot, newRoot)
    return
  }
  mkdirSync(dirname(newRoot), { recursive: true })
  renameSync(oldRoot, newRoot)
}

/**
 * `BrokerFs` over the real filesystem. `rootFor` is `../grants/origin-hash.js`'s
 * `appDataRoot(origin)`: a root SEPARATE from the loader's own
 * `apps/<hash>` state -- `migrateFilesRoot` above moves what an earlier
 * version of this adapter wrote under the old, shared layout. Per
 * ADR-0003 and security-model.md T13b, directory names must never be the
 * literal origin string, or `https://Example.com` and `https://example.com`
 * collide on a case-insensitive filesystem. `../grants/origin-hash.js`'s own
 * header explains why this construction is shared with `partitionFor`
 * rather than inlined here.
 *
 * Takes `userDataPath` as a plain string rather than reaching for Electron's
 * `app` itself, so this adapter -- like `../node-adapters.js`'s
 * `dialTcp`/`resolveHost`, which need no Electron at all -- stays testable
 * against a real temp directory without needing Electron either.
 */
export function nodeFs (userDataPath: string): BrokerFs {
  // Which origins `migrateFilesRoot` has already run for, this process --
  // see that function's own doc for why running it again on every call
  // would be wrong, not just wasteful.
  const migratedOrigins = new Set<string>()
  return {
    descriptorLimit: readDescriptorLimit(),
    // CREATES the root, it does not merely name it. confinePath's very first
    // act is realpath(root), and its own doc calls a root that will not
    // resolve "a broker bug, not an app's" -- so a root that has never been
    // created denies every path the app ever asks for, silently and always
    // (it fails closed, the same as a real traversal attempt, which is why
    // nothing catches it by symptom). Nothing else in the tree creates it:
    // writeFile's own mkdir runs on the confined path, only reached after
    // confinement has already refused.
    //
    // recursive: true makes this a no-op once the directory exists. It is a
    // blocking syscall on the broker's thread, in a function that already
    // hands confinePath a synchronous realpath (A28) -- whoever makes
    // realpath async should take this with it.
    rootFor: (origin) => {
      if (!migratedOrigins.has(origin)) {
        migrateFilesRoot(userDataPath, origin)
        migratedOrigins.add(origin)
      }
      const root = join(appDataRoot(userDataPath, origin), 'files')
      mkdirSync(root, { recursive: true })
      return root
    },
    dataRoot: () => userDataPath,
    realpathSync,
    readLink,
    watcher: createFolderWatcher(),
    // NEITHER readFile NOR writeFile CATCHES. capabilities/fs.ts's `mapIoError`
    // is the one place an errno becomes an OrivonError; a catch here that
    // produced one instead would BYPASS that mapping, forwarding the
    // confined absolute path -- and through it the OS account name and the
    // sha256 confinement root (T13b) -- to the app verbatim as an 'internal'
    // error rather than 'denied': the exact permission-probe oracle
    // errors.ts's uniformity rule exists to close. One implementation of
    // this idea (code-guidelines.md Rule 3), and every method below follows
    // the same no-catch rule for the same reason.
    readFile: async (path) => {
      const { handle, size } = await openSized(path, 'r')
      let buffer: Buffer
      try {
        // Asked before reading: an app sizes its own file as it likes, sparsely and at no cost.
        if (size > LIMITS.wholeFileReadBytes) throw fail('limit', 'the file is too large to read whole; read it in pieces')
        buffer = await readSmall(handle, size) ?? await handle.readFile()
      } finally {
        await handle.close()
      }
      // A COPY, not a zero-copy view over `buffer.buffer`. A Node Buffer is
      // a Uint8Array, but it can be a window into Node's shared allocation
      // pool (an 8KB slab holding unrelated data), and structured clone --
      // the path this value takes to the renderer -- serialises an
      // ArrayBufferView by serialising its WHOLE backing ArrayBuffer. See
      // README.md, Design notes, for why this is worth the memcpy even
      // though nothing observable leaks today.
      return new Uint8Array(buffer)
    },
    writeFile: async (path, data) => {
      // Most files are written into a folder that is there: it is made only once the open says it is not.
      const handle = await openRegular(path, 'w').catch(async (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        await mkdir(dirname(path), { recursive: true })
        return await openRegular(path, 'w')
      })
      try {
        await handle.writeFile(data)
      } finally {
        await handle.close()
      }
    },
    mkdir: async (path, opts) => { await mkdir(path, { recursive: opts?.recursive ?? false }) },
    // Names only, never full paths -- capability-api.ts's `readdir`.
    readdir: async (path) => await fsReaddir(path),
    readdirKinds: async (path) => (await fsReaddir(path, { withFileTypes: true })).map(toRawEntry),
    rmdir: async (path) => {
      if (!(await lstat(path)).isDirectory()) throw notADirectory()
      await fsRmdir(path)
    },
    utimes: async (path, times) => { await fsUtimes(path, ...bothTimes(times, await fsStat(path))) },
    chmod: chmodChecked,
    stat: async (path) => {
      const s = await fsStat(path)
      return { size: s.size, isFile: s.isFile(), isDirectory: s.isDirectory(), mtimeMs: s.mtimeMs, mode: modeOf(s) }
    },
    // NO `force`: ../broker-contracts.js's `BrokerFs` doc records that a
    // missing path surfaces ENOENT like every other fs call, rather than
    // silently succeeding -- `force` would swallow that distinction here,
    // underneath the mapping that turns ENOENT into 'notFound'.
    rm: async (path, opts) => { await fsRm(path, { recursive: opts?.recursive ?? false }) },
    // Does NOT create the destination's parent directory, unlike writeFile
    // above -- `mkdir` is now its own capability method, and a caller that
    // wants that convenience can call it explicitly rather than have rename
    // silently create directory structure on its behalf.
    rename: async (from, to) => { await fsRename(from, to) },
    open: openFile,
    diskUsage,
    fileId,
    sync: nodeFsSync
  }
}

function fileId (path: string): string | undefined {
  try {
    const s = lstatSync(path, { bigint: true })
    return s.ino === 0n ? undefined : `${String(s.dev)}:${String(s.ino)}`
  } catch {
    return undefined
  }
}

/**
 * The bytes the regular files at or under `path` hold, 0 if it does not
 * exist. lstat, never stat: a symlink is counted as itself and never
 * followed, so nothing outside the tree is measured.
 */
async function diskUsage (path: string): Promise<number> {
  let info
  try {
    info = await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw error
  }
  if (info.isFile()) return info.size
  if (!info.isDirectory()) return 0
  let total = 0
  for (const name of await fsReaddir(path)) total += await diskUsage(join(path, name))
  return total
}

/**
 * `BrokerFs`'s blocking twins, one per async method above and with the same
 * rules: no catch (the caller maps the raw error), no `force` on `rm`, a
 * `writeFile` that creates its parent directories, a `rename` that does not.
 */
const nodeFsSync: BrokerFsSync = {
  writeFile: (path, data) => {
    mkdirSync(dirname(path), { recursive: true })
    const fd = openRegularSync(path, 'w')
    try {
      writeFileSync(fd, data)
    } finally {
      closeSync(fd)
    }
  },
  mkdir: (path, opts) => { mkdirSync(path, { recursive: opts?.recursive ?? false }) },
  readdir: (path) => readdirSync(path),
  readdirKinds: (path) => readdirSync(path, { withFileTypes: true }).map(toRawEntry),
  rmdir: (path) => {
    if (!lstatSync(path).isDirectory()) throw notADirectory()
    rmdirSync(path)
  },
  utimes: (path, times) => { utimesSync(path, ...bothTimes(times, statSync(path))) },
  chmod: chmodCheckedSync,
  stat: (path) => {
    const s = statSync(path)
    return { size: s.size, isFile: s.isFile(), isDirectory: s.isDirectory(), mtimeMs: s.mtimeMs, mode: modeOf(s) }
  },
  rm: (path, opts) => { rmSync(path, { recursive: opts?.recursive ?? false }) },
  rename: (from, to) => { renameSync(from, to) },
  diskUsage: (path, maxEntries) => diskUsageSync(path, { left: maxEntries ?? Infinity }),
  holdsMoreThan: (path, max) => {
    const folder = opendirSync(path)
    try {
      for (let count = 0; folder.readSync() !== null; count += 1) if (count === max) return true
      return false
    } finally {
      folder.closeSync()
    }
  }
}

/** `diskUsage`, blocking: lstat, never stat, so a symlink is counted as itself and never followed. `budget.left` entries remain; `null` once the tree needs more. */
function diskUsageSync (path: string, budget: { left: number }): number | null {
  if (--budget.left < 0) return null
  let info
  try {
    info = lstatSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw error
  }
  if (info.isFile()) return info.size
  if (!info.isDirectory()) return 0
  const names = readdirSync(path)
  if (names.length > budget.left) return null
  let total = 0
  for (const name of names) {
    const part = diskUsageSync(join(path, name), budget)
    if (part === null) return null
    total += part
  }
  return total
}
