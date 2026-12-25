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
  chmodSync, closeSync, constants, createReadStream, createWriteStream, existsSync, fchmodSync, fstatSync, openSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync
} from 'node:fs'
import type { Dirent, WriteStream } from 'node:fs'
import {
  lstat,
  mkdir,
  open as fsOpen,
  readdir as fsReaddir,
  readFile as fsReadFile,
  rename as fsRename,
  rm as fsRm,
  rmdir as fsRmdir,
  stat as fsStat,
  utimes as fsUtimes,
  chmod as fsChmod,
  writeFile as fsWriteFile
} from 'node:fs/promises'
import { Readable, Writable } from 'node:stream'
import { dirname, join } from 'node:path'
import type { BrokerFs, BrokerFsSync, FileTimes, OpenedFile, RawDirEntry } from '../broker-contracts.js'
import type { CloseReason } from '../handles/handle-contracts.js'
import { createFolderWatcher } from './folder-watcher.js'
import { appDataRoot, originHash } from '../grants/origin-hash.js'
import { readDescriptorLimit } from './descriptor-limit.js'
import { fail } from '../errors.js'
import { LIMITS } from '../../contracts/index.js'

/**
 * `OpenedFile` over a real `fs.promises.FileHandle`. `readable`/`writable`
 * pass an explicit `start` to `createReadStream`/`createWriteStream` -- Node
 * falls back to the shared, kernel-tracked fd position once `start` is left
 * out, and that is exactly the implicit-cursor hazard `FileHandle`'s own
 * contract (src/contracts/handles.ts) exists to rule out even for these
 * bulk-stream paths. See node-fs-adapter-open.test.ts's "writable() with no
 * opts starts at 0" for the regression this guards.
 *
 * `destroy`'s teardown is CONDITIONAL ON THE CLOSE REASON, mirroring
 * node-adapters.ts's `destroySocket` (A84): 'closed'/'sessionEnded' let any
 * still-queued `writable()` stream drain before the fd is released;
 * 'revoked'/'aborted'/'failed' discard it. Unlike a TCP socket there is no
 * remote peer that can stall a drain forever -- a local Node WriteStream
 * drains to the OS's own write() syscall, bounded by disk I/O, never by
 * another party's willingness to read -- so this deliberately does NOT
 * reuse `destroySocket`'s CLOSE_DRAIN_TIMEOUT_MS; see README.md's design
 * notes for the full reasoning.
 */
function openFile (path: string, flags: string): Promise<OpenedFile> {
  return fsOpen(path, flags).then((handle) => {
    const fd = handle.fd
    // A handle opened to append names no position in any write, so the system puts each at the end, also with two
    // handles writing at once. Naming one is not enough: under O_APPEND macOS writes at the position, over what is
    // in the file, where Linux and Windows append.
    const appends = flags.startsWith('a')
    const liveWriteStreams = new Set<WriteStream>()

    return {
      appends,
      read: async ({ position, length }) => {
        // Clamped to what the file can actually return, before allocating:
        // `FileHandle.read`'s own contract (contracts/handles.ts) already
        // promises a short read at EOF, so asking for fewer bytes than
        // `length` here changes nothing about what a caller may rely on --
        // it only stops a `length` far past the file's own size (a plain
        // number, no bytes of its own sent over IPC) from making the BROKER
        // allocate a buffer the file could never fill. A concurrent write
        // growing the file after this stat is a short read exactly as
        // permitted; one shrinking it is `handle.read`'s own EOF case.
        const { size } = await handle.stat()
        const clamped = Math.max(0, Math.min(length, size - position, LIMITS.fileReadBytes))
        const buffer = Buffer.alloc(clamped)
        const { bytesRead } = await handle.read({ buffer, position, length: clamped })
        // Same copy discipline as readFile above -- see that method's own
        // comment. `subarray` is a view; wrapping it in `new Uint8Array(...)`
        // is what actually copies it into its own backing buffer.
        return new Uint8Array(buffer.subarray(0, bytesRead))
      },
      write: async ({ position, data }) => {
        const { bytesWritten } = await handle.write(data, 0, data.length, appends ? null : position)
        return bytesWritten
      },
      readable: (opts) => {
        const start = opts?.start ?? 0
        // contracts/handles.ts's own doc: "[start, end)" -- EXCLUSIVE of end.
        // Node's own `end` option on createReadStream is INCLUSIVE, so it is
        // translated here rather than passed through; an empty range (end
        // at or before start) is answered directly, since Node has no clean
        // way to ask a ReadStream for zero bytes.
        if (opts?.end !== undefined && opts.end <= start) {
          return new ReadableStream<Uint8Array>({ start (controller) { controller.close() } })
        }
        const nodeStream = createReadStream(path, { fd, start, end: opts?.end === undefined ? undefined : opts.end - 1, autoClose: false })
        // Same reasoning as writable()'s own 'error' listener just below --
        // a reader.cancel() (or this handle's own destroy()) can destroy the
        // raw stream abruptly, and a zero-listener 'error' event is fatal to
        // the whole process, not merely to this read.
        nodeStream.on('error', () => {})
        return Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>
      },
      writable: (opts) => {
        const nodeStream = createWriteStream(path, { fd, start: appends ? undefined : opts?.start ?? 0, autoClose: false })
        // REQUIRED, not decoration: `destroy()` below calls `stream.destroy()`
        // directly on the RAW stream for an abrupt reason, bypassing
        // `Writable.toWeb`'s own graceful-close bookkeeping -- its internal
        // `end-of-stream` listener then raises ERR_STREAM_PREMATURE_CLOSE as
        // a real 'error' event on THIS stream. An EventEmitter with zero
        // 'error' listeners throws, which on this path crashes the whole
        // Electron main process. The WHATWG side still reports the failure
        // correctly through its own writer promise regardless -- this
        // listener only stops the raw duplicate from being fatal.
        nodeStream.on('error', () => {})
        liveWriteStreams.add(nodeStream)
        nodeStream.once('close', () => { liveWriteStreams.delete(nodeStream) })
        const web = Writable.toWeb(nodeStream) as WritableStream<Uint8Array>
        // TWO SEPARATE escapes from the same premature close, both found
        // running the full suite, neither covered by the raw stream's own
        // 'error' listener above because both live on DIFFERENT promises
        // that Writable.toWeb creates internally:
        //   1. `writer.closed`/`writer.ready` settle when the wrapped
        //      stream errors -- unhandled if the caller never observes them.
        //   2. Each individual `writer.write(chunk)` call has its OWN
        //      promise, tied to that one queued write, which is what
        //      abrupt teardown actually needs to interrupt (a graceful
        //      `writer.abort()` waits for an in-flight write instead of
        //      cutting it off -- confirmed directly: it lets the whole
        //      chunk land, which is wrong for 'revoked'/'aborted'). So the
        //      write MUST be interrupted via the raw stream's `destroy()`
        //      below, which leaves this exact promise to reject on its own.
        // getWriter() is wrapped, not called here, because acquiring the
        // writer eagerly and holding it would lock the stream before the
        // caller ever gets a chance to -- this only observes whichever
        // writer the caller ends up creating, attaching a silent handler
        // alongside (never instead of) whatever the caller itself attaches,
        // so a caller that DOES check write()'s result still sees it.
        const getWriter = web.getWriter.bind(web)
        web.getWriter = () => {
          const writer = getWriter()
          writer.closed.catch(() => {})
          writer.ready.catch(() => {})
          const write = writer.write.bind(writer)
          writer.write = (chunk) => {
            const result = write(chunk)
            result.catch(() => {})
            return result
          }
          return writer
        }
        return web
      },
      stat: async () => {
        const s = await handle.stat()
        return { size: s.size, isFile: s.isFile(), isDirectory: s.isDirectory(), mtimeMs: s.mtimeMs, mode: modeOf(s) }
      },
      truncate: async (length) => { await handle.truncate(length) },
      sync: async () => { await handle.sync() },
      destroy: async (reason: CloseReason) => {
        const flush = reason === 'closed' || reason === 'sessionEnded'
        const pending = Array.from(liveWriteStreams)
        liveWriteStreams.clear()
        await Promise.all(pending.map(async (stream) => {
          await new Promise<void>((resolve) => {
            if (flush) stream.end(() => { resolve() })
            else { stream.destroy(); resolve() }
          })
        }))
        try {
          await handle.close()
        } catch (error) {
          // Expected, not exceptional, whenever a stream was just torn down
          // above: destroying/ending it closes this SAME shared fd even
          // though it was opened with `autoClose: false` (confirmed
          // directly, not assumed -- that option only suppresses the
          // auto-close-on-finish convenience, not the close a stream's own
          // teardown forces regardless), so this handle.close() is closing
          // an fd that is already gone. Any OTHER close failure still
          // propagates.
          if (!(error != null && typeof error === 'object' && 'code' in error && error.code === 'EBADF')) throw error
        }
      }
    }
  })
}

/**
 * The permission bits of `stats`. Windows has none and answers a folder without the search bits, a mode
 * `orivon.fs.chmod` refuses: with them, a program that copies a folder's mode can set what it read.
 */
export function modeOf (stats: { readonly mode: number, readonly isDirectory: () => boolean }, platform: NodeJS.Platform = process.platform): number {
  return (platform === 'win32' && stats.isDirectory() ? stats.mode | 0o111 : stats.mode) & 0o777
}

function toRawEntry (entry: Dirent): RawDirEntry {
  return { name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory(), isLink: entry.isSymbolicLink() }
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
      // Asked before reading: an app sizes its own file as it likes, sparsely and at no cost.
      if ((await fsStat(path)).size > LIMITS.wholeFileReadBytes) throw fail('limit', 'the file is too large to read whole; read it in pieces')
      const buffer = await fsReadFile(path)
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
      await mkdir(dirname(path), { recursive: true })
      await fsWriteFile(path, data)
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
    sync: nodeFsSync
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
    writeFileSync(path, data)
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
  diskUsage: (path, maxEntries) => diskUsageSync(path, { left: maxEntries ?? Infinity })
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
