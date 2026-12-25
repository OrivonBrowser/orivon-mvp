// `orivon.fs`'s own vocabulary -- pure type declarations, split out of
// ./broker-contracts.ts (code-guidelines.md Rule 2) once `open`'s types
// pushed that file past 500 lines. Concern-based, matching that file's own
// precedent (net's types stayed there; the split here is by SUBSYSTEM, the
// same test capabilities/net.ts's own move out of ./index.ts applied one
// layer up). Re-exported from broker-contracts.ts, so no import site
// elsewhere needed to change.

import type { DestroyResource, FailableDirectoryHandle, FailableFileHandle } from './handles/handle-contracts.js'
import type { DirectoryEntry, OrivonError } from '../contracts/index.js'

/** What `fs.stat` reports. Mirrors `contracts/handles.ts`'s `FileStat` exactly -- one shape, not redeclared. */
export interface RawFileStat {
  size: number
  isFile: boolean
  isDirectory: boolean
  mtimeMs: number
  /** Permission bits, 0o777 at most; absent on what the user picked. */
  mode?: number
}

/** One entry as the system's own listing names it. `isLink` is a symbolic link (a junction on Windows), whose kind the listing does not say. */
export interface RawDirEntry extends DirectoryEntry {
  isLink: boolean
}

/** `orivon.fs.utimes`'s dates, milliseconds since 1970; one left out is left as it is. */
export interface FileTimes {
  readonly atimeMs?: number
  readonly mtimeMs?: number
}

/**
 * What `orivon.fs.open` needs from a real open file descriptor, minus the
 * handle-table bookkeeping (`id`/`closed`/`close()`) `createBroker` supplies
 * once it is registered -- `DialedSocket`'s fs counterpart.
 *
 * `readable`/`writable` are ALREADY REAL WHATWG streams by the time this
 * shape is satisfied (`./adapters/node-fs-adapter.js`, `Readable.toWeb`/
 * `Writable.toWeb` over the same fd, matching `node-adapters.ts`'s own
 * `dialOne` -- see that file's header for why building the real stream at
 * the adapter layer, before any transport wiring exists, is the pattern
 * this follows rather than a new one).
 */
export interface OpenedFile {
  /** Opened to append: `write` and `writable` put their bytes at the end of the file, whatever position they are given. */
  readonly appends?: boolean
  /** Short read at EOF -- returns exactly `bytesRead` bytes, never padded. */
  read(opts: { position: number, length: number }): Promise<Uint8Array>
  /** Returns bytes written. */
  write(opts: { position: number, data: Uint8Array }): Promise<number>
  readable(opts?: { start?: number, end?: number }): ReadableStream<Uint8Array>
  writable(opts?: { start?: number }): WritableStream<Uint8Array>
  stat(): Promise<RawFileStat>
  truncate(length: number): Promise<void>
  sync(): Promise<void>
  /** Which file this is and what it holds, once no name leads to it any more: the disk keeps it until it is closed. */
  unlinked?(): { id: string, size: number } | undefined
  /** Matches HandleTable's DestroyResource exactly -- `acquire()` uses it directly as the handle's destroy callback. */
  readonly destroy: DestroyResource
}

/**
 * What `orivon.fs` needs from the real filesystem. `policy/paths.ts` stays
 * pure; this is the one seam where confinement's decision touches disk.
 *
 * Every method below receives an ALREADY-CONFINED absolute path (or two, for
 * `rename`) -- `./capabilities/fs.ts` is the only caller, and it never hands
 * this interface anything that has not already passed `confinePath`. This
 * layer's job is raw I/O, nothing else.
 */
export interface BrokerFs {
  /** This process's limit of open descriptors (./adapters/descriptor-limit.ts); absent, a small one is assumed. */
  readonly descriptorLimit?: number | undefined
  /**
   * The absolute directory `origin`'s files are confined to. Computed by the
   * INJECTED implementation, not here: security-model.md T13b makes it
   * `sha256(canonical origin)` under the app data directory, and that
   * directory lives outside anything this pure-orchestration layer knows --
   * there is no `electron`, and no user-data path, in createBroker's fixed
   * dependency shape. AI recommendation, not an owner decision: nothing in
   * the corpus specifies which side of this seam computes the root.
   */
  rootFor(origin: string): string
  /** `confinePath`'s `realpath` parameter (policy/paths.ts). Synchronous, matching node:fs's `realpathSync`. */
  realpathSync(path: string): string
  /** What a symbolic link at `path` says, `undefined` for anything else. `confinePath`'s own, too. */
  readLink?(path: string): string | undefined
  /** Absent: `DirectoryHandle.watch` is refused. */
  readonly watcher?: FolderWatcher
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, data: Uint8Array): Promise<void>
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>
  readdir(path: string): Promise<readonly string[]>
  stat(path: string): Promise<RawFileStat>
  /** `readdir` with each entry's kind, from the one listing. */
  readdirKinds(path: string): Promise<readonly RawDirEntry[]>
  /** An empty directory only. Anything else there, a link among them, fails ENOTDIR on every system; one with entries fails ENOTEMPTY. */
  rmdir(path: string): Promise<void>
  utimes(path: string, times: FileTimes): Promise<void>
  /** `check` is told what `path` is and throws to refuse; it and the change are made on one look-up of the path. */
  chmod(path: string, mode: number, check: (directory: boolean) => void): Promise<void>
  /** `force` is never exposed above this layer -- a missing path surfaces ENOENT, mapped to `notFound`, the same as every other fs call. */
  rm(path: string, opts?: { recursive?: boolean }): Promise<void>
  rename(from: string, to: string): Promise<void>
  /**
   * Opens `path` (already confined) with the given Node-shaped flags string
   * ('r', 'w', 'a', 'r+', ...) and returns a live descriptor -- `Dial`'s
   * counterpart for `orivon.fs.open`, minus the handle-table bookkeeping
   * `createBroker` supplies once it is registered. No `signal` parameter,
   * unlike `Dial`: opening a local file is a fast syscall with nothing
   * resembling `Dial`'s DNS-plus-handshake latency, matching `readFile`/
   * `writeFile` above, which take no signal either.
   */
  open(path: string, flags: string): Promise<OpenedFile>
  /**
   * The bytes the regular files at or under `path` occupy (0 if it does not
   * exist), symlinks never followed. Measures an origin's quota usage at
   * first use and what a recursive `rm` frees. Optional: without it the
   * count starts from zero each session and a directory's removal frees
   * nothing, which only ever over-counts.
   */
  diskUsage?(path: string): Promise<number>
  /**
   * What is the same for two paths exactly when they name one file, as two spellings do where the system reads letter
   * case as one. `undefined` for nothing there, or where the system has no such number.
   */
  fileId?(path: string): string | undefined
  /**
   * The top-level directory every origin's `rootFor` is computed under --
   * `node-fs-adapter.ts`'s `nodeFs` builds it from the real app data
   * directory. `./capabilities/user-selected.ts`'s picker guard refuses a
   * pick that overlaps it, the same way it refuses every OTHER profile and
   * private-session directory: a folder pick must never reach into
   * Orivon's own state. Optional so a test double that never exercises the
   * picker is not forced to invent one -- an origin lookup with none
   * configured just skips that one check.
   */
  dataRoot?(): string
  /**
   * The same raw I/O, blocking, for the page's synchronous `fs` calls
   * (ADR-0016): one method per async twin above, same already-confined
   * paths, same raw Node errors for the caller to map. Optional so a test
   * double that never serves a page's synchronous call is not forced to
   * invent one; without it every synchronous call fails `unavailable`.
   */
  sync?: BrokerFsSync
}

/** `BrokerFs`'s blocking twins -- see its `sync` member. */
/** A system watch on one folder. */
export interface SystemWatch { close(): void }

export interface SystemWatchRequest {
  /** The folder to watch: absolute, with no link on the way to it. */
  readonly folder: string
  readonly recursive: boolean
  /** One `take` for each system watch made, one `give` for each let go; `take` false means there is none left. */
  readonly budget: { take(): boolean, give(): void }
  /** `path` is inside `folder`, with `/` between names; `'.'` is the folder itself. */
  readonly onChange: (kind: 'entry' | 'content' | 'missed', path: string) => void
  /** The watch closed itself: the folder went away, or folders made in it passed the budget. */
  readonly onEnd: (reason: 'gone' | 'limit') => void
}

export interface FolderWatcher {
  /** How many system watches the whole browser may hold. */
  supply(): number
  watch(request: SystemWatchRequest): Promise<SystemWatch>
}

export interface BrokerFsSync {
  writeFile(path: string, data: Uint8Array): void
  mkdir(path: string, opts?: { recursive?: boolean }): void
  readdir(path: string): readonly string[]
  stat(path: string): RawFileStat
  readdirKinds(path: string): readonly RawDirEntry[]
  rmdir(path: string): void
  utimes(path: string, times: FileTimes): void
  chmod(path: string, mode: number, check: (directory: boolean) => void): void
  rm(path: string, opts?: { recursive?: boolean }): void
  rename(from: string, to: string): void
  /**
   * `BrokerFs.diskUsage`, blocking: the bytes the regular files at or under `path` occupy, symlinks never followed, 0 for
   * nothing there. With `maxEntries`, the walk stops at that many files and directories and answers `null`: the caller
   * refuses rather than let one call block the main thread for as long as the app's own tree is large.
   */
  diskUsage(path: string, maxEntries?: number): number | null
  /** Whether the folder at `path` holds more than `max` entries, reading no more of it than that takes. */
  holdsMoreThan?(path: string, max: number): boolean
}

/**
 * `Broker['fs']` -- the app-facing surface `../broker-contracts.js`'s
 * `Broker` interface exposes, factored out here alongside the types it is
 * built from rather than left inline once `open` joined it.
 */
export interface BrokerFsMethods {
  readFile(origin: string, path: string): Promise<Uint8Array>
  writeFile(origin: string, path: string, data: Uint8Array): Promise<void>
  /**
   * ADR-0016's synchronous entry point: the SAME grant check and path
   * confinement `readFile`/`writeFile` use (`./capabilities/fs.ts`'s
   * `confineForOrigin`), exposed synchronously for `orivon.fs.
   * readFileSync`'s main-process handler (`./transport/sync-fs.ts`),
   * which cannot await a Promise on this path. Returns the confined
   * absolute path; throws an OrivonError ('denied') on refusal. Does NOT
   * run under the per-origin in-flight budget `readFile`/`writeFile` do
   * -- see `./capabilities/fs.ts`'s own doc on `confineSync` for why that
   * budget is `async`-shaped and this call, by ADR-0016's own design, is
   * not.
   */
  confineSync(origin: string, path: string): string
  /**
   * The page's synchronous path-based calls (ADR-0016): each one confines
   * like its async namesake, charges and refunds the SAME per-origin
   * storage quota, and runs blocking on the main thread -- outside the
   * in-flight budget, for `confineSync`'s reason. They throw OrivonErrors
   * for a refusal (`denied`, `limit`, `unavailable`) and RAW Node errors
   * from the disk, which the caller (`./transport/sync-fs.ts`) maps.
   * `readFile` is not here: the size-capped read stays in
   * `./transport/sync-fs-policy.ts` over `confineSync`.
   */
  readonly sync: BrokerFsSyncMethods
  /**
   * Confined the same way `readFile`/`writeFile` are (`./capabilities/fs.ts`'s
   * `confineForOrigin`) and run under the same per-origin in-flight budget
   * (`runFsIo`). `recursive: true` matches `node:fs/promises.mkdir`'s own
   * flag; omitted or `false`, a missing parent yields `notFound` (mapped
   * ENOENT), the same failure shape every other fs call already produces.
   */
  mkdir(origin: string, path: string, opts?: { recursive?: boolean }): Promise<void>
  /** Confined and budgeted like `readFile`. Entry NAMES only, never full paths -- matching `contracts/capability-api.ts`'s `Promise<readonly string[]>`. */
  readdir(origin: string, path: string): Promise<readonly string[]>
  /** `readdir` saying what each entry is (`contracts/handles.ts`'s `DirectoryEntry`). */
  readdirKinds(origin: string, path: string): Promise<readonly DirectoryEntry[]>
  /** An empty folder only; the failures are `contracts/capability-api.ts`'s own. */
  rmdir(origin: string, path: string): Promise<void>
  /** The app's own files only; refuses a date outside `LIMITS.maxFileTimeMs` as 'invalid'. */
  utimes(origin: string, path: string, times: FileTimes): Promise<void>
  chmod(origin: string, path: string, mode: number): Promise<void>
  /** Confined and budgeted like `readFile`. Mirrors `contracts/handles.ts`'s `FileStat` shape exactly. */
  stat(origin: string, path: string): Promise<RawFileStat>
  /**
   * Confined and budgeted like `writeFile`, and gives the bytes it removed
   * back to the quota. `recursive: true` matches `node:fs/promises.rm`;
   * `force` is never exposed -- a missing path yields `notFound`, same as
   * every other fs call.
   */
  rm(origin: string, path: string, opts?: { recursive?: boolean }): Promise<void>
  /**
   * BOTH `from` AND `to` are independently confined before anything on
   * disk moves -- see `./capabilities/fs.ts`'s own doc for why a check on
   * `from` alone would turn this into an arbitrary-write primitive. Runs
   * under `from`'s in-flight budget slot (the same grant authorises both
   * paths, so either would do).
   */
  rename(origin: string, from: string, to: string): Promise<void>
  /**
   * Confined once, at open, exactly like every other `fs` method --
   * `./capabilities/fs.ts`'s own header explains why a positional `read`/
   * `write` against the handle this returns needs no SECOND confinement
   * check: both go through the real OS file descriptor this call opens,
   * never through the path again, so there is nothing left to re-resolve.
   * Runs under the same per-origin in-flight budget `readFile`/`writeFile`
   * do while OPENING; each operation against the handle it returns runs
   * under its own handle-scoped budget instead (`./capabilities/fs.ts`'s
   * `runFileIo`), the same distinction `net.connect` (acquisition) draws
   * against reads/writes on the socket it returns.
   */
  open(origin: string, path: string, flags: string): Promise<FailableFileHandle>
  /**
   * The error an operation on `handleId` fails with once `origin` no longer
   * holds it live: 'closed' (platformCode EBADF) if it was closed or died,
   * 'revoked' if its grant, pick or session was withdrawn, and the uniform
   * 'denied' for an id this origin never held. Never throws; the transport,
   * whose own lookup of a file or folder handle came up empty, throws it.
   */
  handleGone(origin: string, handleId: string): OrivonError
  /**
   * `orivon.fs.userSelected` -- the OS picker, checked against nothing:
   * capability-api.ts is explicit that the user's choice at the dialog IS
   * the authorisation, no `fs` grant involved. Overloaded on `directory` the
   * same way the contract itself is (A167 item 2), so the broker's own
   * return type stays honest for both shapes with no union or cast at this
   * call site either.
   *
   * `null` for a cancelled folder pick, `[]` for a cancelled file pick --
   * NEVER a rejection (see that method's own contract doc); ./user-
   * selected-capability.ts is where that branch lives.
   */
  userSelected(origin: string, opts: { directory: true }): Promise<FailableDirectoryHandle | null>
  userSelected(origin: string, opts?: { directory?: false, multiple?: boolean }): Promise<readonly FailableFileHandle[]>
}

/** `BrokerFsMethods['sync']`: one blocking method per async twin, keyed by origin like them. */
export interface BrokerFsSyncMethods {
  writeFile(origin: string, path: string, data: Uint8Array): void
  mkdir(origin: string, path: string, opts?: { recursive?: boolean }): void
  readdir(origin: string, path: string): readonly string[]
  stat(origin: string, path: string): RawFileStat
  readdirKinds(origin: string, path: string): readonly DirectoryEntry[]
  rmdir(origin: string, path: string): void
  utimes(origin: string, path: string, times: FileTimes): void
  chmod(origin: string, path: string, mode: number): void
  rm(origin: string, path: string, opts?: { recursive?: boolean }): void
  rename(origin: string, from: string, to: string): void
}

/**
 * Opens the real OS picker -- `orivon.fs.userSelected`'s own dependency,
 * ./broker-contracts.ts's `Dial`/`Bind`/`Listen` pattern applied to a
 * native dialog instead of a socket. `directory: true` asks for the
 * folder-picker chrome; `multiple` is meaningless (and MUST be ignored)
 * when `directory` is true, mirroring `capability-api.ts`'s own
 * `userSelected` overload split -- there is no
 * signal to pass it through as, so the injected implementation decides at
 * this boundary, not one layer up.
 *
 * NO `signal` PARAMETER, unlike `Dial`/`Bind`/`Listen` -- there is no grant
 * in flight for this to race (capability-api.ts: the picker choice IS the
 * authorisation, minted fresh the moment it resolves), so nothing can
 * revoke an acquisition that has not happened yet.
 *
 * `appName` is the origin's declared `manifest.name` (`GrantLedger.
 * manifestFor`), `undefined` if none was registered; the dialog may show it
 * (d-0032, `transport/ipc.ts`'s `describePickerDialog`). `origin` is the
 * canonical origin asking, which the dialog always names, since `appName`
 * is only the manifest's own claim.
 */
export type PickPath = (opts: { directory: boolean, multiple: boolean, appName: string | undefined, origin: string }) => Promise<PickPathResult>

/**
 * `canceled: true` for a dismissed dialog -- capability-api.ts is explicit
 * that declining a picker is never a rejected promise, so this is a plain
 * value the caller branches on, not an error `PickPath` throws. `paths` are
 * real host OS paths, exactly what a native `dialog.showOpenDialog` hands
 * back; `userSelected` in ./capabilities/user-selected.ts is what turns them
 * into confined, revocable handles.
 */
export type PickPathResult =
  | { readonly canceled: true }
  | { readonly canceled: false, readonly paths: readonly string[] }
