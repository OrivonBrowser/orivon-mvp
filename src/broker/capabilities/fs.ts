// orivon.fs's entry points -- readFile, writeFile, confineSync (ADR-0016),
// the extended set (mkdir, readdir, stat, rm,
// rename), and `open` (FileHandle, A184). Lifted out of ../index.ts under
// the same Rule 2 seam capabilities/net.ts and capabilities/id.ts already
// established -- README.md's own design notes name this as the next seam
// once fs's entry points grew past what one flat call justified.
//
// SAME DEPENDENCY SHAPE AS ../index.ts ITSELF -- the HandleTable and
// GrantLedger it already built, plus `canonical`, are passed in rather than
// redefined here. A pure move for readFile/writeFile/confineSync: every
// test that exercised them through createBroker keeps exercising the exact
// same functions, just imported from here instead of defined inline.
//
// CONFINEMENT IS PROVEN PER CALL, NOT ONCE, and that is this file's whole
// reason to exist as a single seam: every one of the methods below --
// including BOTH sides of rename, and `open` -- routes through
// `confineForOrigin`, the ONE call into policy/paths.ts's confinePath
// (code-guidelines.md Rule 3). A second confinement implementation,
// anywhere, is the bug this file exists to make impossible. `open` confines
// exactly once, at open time -- see its own doc for why that is sufficient
// even though the handle it returns outlives this call.

import { fail, isOrivonErrorLike } from '../errors.js'
import { mapIoError } from '../io-errors.js'
import { CONFINEMENT_ERROR_CODE, confinePath, fileNameOf } from '../policy/paths.js'
import { createFileHandleWrapper, TRUNCATING_FLAGS, VALID_OPEN_FLAGS } from './fs-handle-wrapper.js'
import { createFsEntries, READS_ROOT, SYNC_LIST_ENTRY_LIMIT } from './fs-entries.js'
import { bytesAt, fileSize, namesOneFile } from './quota-bytes.js'
import type { FsBooks } from './fs-books.js'
import type { ConfinedForOrigin } from './fs-entries.js'
import type { HandleTable } from '../handles/handles.js'
import type { FailableFileHandle, OperationScope } from '../handles/handle-contracts.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import type { Broker, BrokerFsSync, CreateBrokerOptions, OpenedFile, RawFileStat } from '../broker-contracts.js'
import type { Grant, OrivonError } from '../../contracts/index.js'

/**
 * The most files and directories a synchronous call walks. The walks (measuring the app's tree for its quota, sizing what
 * a recursive rm frees) block the main thread, and an app makes empty entries at no quota cost, so the walk is bounded by
 * entries, not bytes. Past it the call is refused and the asynchronous one, which does not block, does the work.
 */
export const SYNC_WALK_ENTRY_LIMIT = 4096

function tooLargeForSync (): OrivonError {
  return fail('limit', 'this folder holds too many entries for a synchronous call; use the asynchronous call')
}

export interface FsCapabilityOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  /** ./fs-books.ts, one for the broker. */
  readonly books: FsBooks
  /** Origin normalisation plus the malformed-origin 'internal' throw -- ../index.ts's own `canonical`, shared rather than redefined here. */
  readonly canonical: (origin: string) => string
}

/**
 * Builds every `Broker['fs']` member EXCEPT `userSelected` -- see this
 * file's header for why it takes the broker's own state rather than owning
 * any of it. `userSelected` is the one member ./user-selected.ts
 * builds instead (a different authorisation shape entirely); `../index.ts`
 * spreads both factories' results into one `fs` object.
 */
export function createFsCapability ({ deps, handleTable, ledger, books: { turns, openFiles }, canonical }: FsCapabilityOptions): Omit<Broker['fs'], 'userSelected'> & { forgetUsage: (key: string) => void } {
  /**
   * The `fs` capability check plus path confinement, shared by every method
   * below (Rule 3 -- these were byte-for-byte the same logic before this
   * was pulled out for readFile/writeFile, and every method added since
   * reuses it rather than growing a second copy).
   *
   * `fs` carries no patterns (manifest.ts's FsCapability), so the
   * capability check here is presence-only: does this origin hold ANY live
   * `fs` grant. Returns the `Grant` itself, not only the confined path --
   * the caller needs its id to scope the actual I/O under `handleTable.run`.
   *
   * Synchronous, and stays that way: `confinePath`'s `realpath` parameter is
   * `policy/paths.ts`'s, declared synchronous (filed as A28 -- an origin on
   * a slow filesystem can still block other origins' pending calls through
   * this exact function; making `realpath` async is the fix, not this one).
   */
  function confineForOrigin (key: string, path: string, options?: { allowRoot?: boolean }): ConfinedForOrigin {
    const grant = ledger.currentGrant(key, 'fs')
    if (grant === undefined) throw fail('denied', 'fs is not granted to this origin')
    const root = deps.fs.rootFor(key)
    const confined = confinePath(root, path, deps.fs.realpathSync, { ...options, readLink: deps.fs.readLink })
    if (!confined.ok) throw fail(CONFINEMENT_ERROR_CODE, "the path is outside this app's files directory")
    return { root, resolved: confined.resolved, grant }
  }

  /**
   * Every `fs` I/O call runs under the SAME per-origin in-flight budget
   * `net.connect` uses (T11b). `signal.aborted` is checked on both sides of
   * the raw call: before, in case the grant/handle was already gone by the
   * time a slot freed up; after, because revoking mid-call must not let the
   * app receive confirmation for an operation performed after its
   * authorisation was withdrawn. Shared by `runFsIo` and `runFileIo` below
   * (Rule 3): both wrap one raw call in the identical revocation-aware,
   * error-mapped shape and differ only in what `scope` attributes it to.
   */
  async function runIo<T> (key: string, scope: OperationScope, io: () => Promise<T>): Promise<T> {
    return await handleTable.run(key, scope, async (signal) => {
      if (signal.aborted) throw fail('revoked', 'the grant authorising this fs operation was withdrawn')
      let result: T
      try {
        result = await io()
      } catch (error) {
        throw mapIoError(error, 'fs')
      }
      if (signal.aborted) throw fail('revoked', 'the grant authorising this fs operation was withdrawn')
      return result
    })
  }

  /**
   * Scoped to the GRANT -- the right attribution for a call with no handle
   * of its own yet (readFile/writeFile/mkdir/.../open's own acquisition).
   * Before readFile/writeFile were routed through this, `fs` called
   * `deps.fs.*` directly and was subject to no in-flight cap at all -- every
   * method added since shares this same fix rather than reopening the gap.
   */
  async function runFsIo<T> (key: string, grant: Grant, io: () => Promise<T>): Promise<T> {
    return await runIo(key, { on: 'grant', grantId: grant.id }, io)
  }

  // `{on:'handle'}` scoping, quota-checked writable() and the whole
  // FailableFileHandle shape are ./fs-handle-wrapper.ts now -- shared with
  // ./user-selected.ts, which needs the identical wrapping for a
  // picked file (Rule 3). `open` below is this file's only caller.
  const { toFailableFileHandle } = createFileHandleWrapper({ handleTable, ledger, turns })

  // The quota counts what the origin's files occupy, measured once per
  // session before anything charges or frees bytes (README.md's Design
  // notes). A failed measurement is retried next call, and until one succeeds
  // a declared quota allows no growth.
  const measured = new Map<string, Promise<void>>()
  // Origins whose usage is already in the ledger -- by the async measurement or the synchronous one below, whichever
  // came first, so the second never charges the same bytes again.
  const measuredDone = new Set<string>()
  async function ensureMeasured (key: string): Promise<void> {
    if (measuredDone.has(key)) return
    let pending = measured.get(key)
    if (pending === undefined) {
      pending = (async () => {
        const usage = await deps.fs.diskUsage?.(deps.fs.rootFor(key)) ?? 0
        if (measuredDone.has(key)) return
        measuredDone.add(key)
        ledger.chargeFsBytes(key, usage)
      })().catch(() => {
        measured.delete(key)
        if (!measuredDone.has(key)) ledger.chargeFsBytes(key, undefined)
      })
      measured.set(key, pending)
    }
    await pending
  }

  /** For an origin whose count was dropped (../forget-origin.ts): what it still holds is measured again. */
  function forgetUsage (key: string): void {
    measured.delete(key)
    measuredDone.delete(key)
  }

  /**
   * ADR-0016's synchronous entry point: `orivon.fs.readFileSync` needs the
   * SAME grant check and path confinement `readFile`/`writeFile` use, over
   * `ipcRenderer.sendSync` rather than the async control channel -- see
   * `../transport/sync-fs.ts`'s own header for the caller and why it cannot
   * simply call `readFile` above instead (a synchronous IPC reply has no
   * way to await one). Reuses `confineForOrigin` itself, so a traversal or
   * symlink escape is refused by the exact same check on both paths, never
   * a second implementation of it.
   *
   * DELIBERATELY OUTSIDE `runFsIo`'s per-origin in-flight budget
   * (`handleTable.run`, above) -- that budget is `async`-shaped by
   * construction (`work: (signal) => Promise<T>`), and a synchronous IPC
   * reply cannot await a slot becoming free without turning ADR-0016's
   * "the renderer genuinely blocks" into "the renderer blocks on a queue it
   * cannot see the position of". Filed rather than fixed here -- see
   * open-questions.md.
   */
  function confineSync (origin: string, path: string): string {
    const key = canonical(origin)
    return confineForOrigin(key, path).resolved
  }

  /** The blocking twins' base: the `sync` adapter, or `unavailable` where the injected filesystem has none. */
  function syncIo (): BrokerFsSync {
    if (deps.fs.sync === undefined) throw fail('unavailable', 'synchronous file calls are not available here')
    return deps.fs.sync
  }

  /** `ensureMeasured`, blocking: the first synchronous charge or refund walks the origin's files itself rather than skip the quota, within `SYNC_WALK_ENTRY_LIMIT`. A failed walk is retried next call, and refuses growth under a quota meanwhile. */
  function ensureMeasuredSync (key: string): void {
    if (measuredDone.has(key)) return
    let usage: number | null
    try {
      usage = syncIo().diskUsage(deps.fs.rootFor(key), SYNC_WALK_ENTRY_LIMIT)
    } catch (error) {
      if (isOrivonErrorLike(error)) throw error
      ledger.chargeFsBytes(key, undefined)
      return
    }
    if (usage === null) {
      // An app that only has the synchronous calls cannot switch to the async one: measure in the background so a retry passes.
      void ensureMeasured(key) // orivon:floating-ok -- ensureMeasured catches its own failure
      throw tooLargeForSync()
    }
    measuredDone.add(key)
    measured.set(key, Promise.resolve())
    ledger.chargeFsBytes(key, usage)
  }

  /** `fileSize`, blocking. */
  function fileSizeSync (path: string): number {
    try {
      const info = syncIo().stat(path)
      return info.isFile ? info.size : 0
    } catch {
      return 0
    }
  }

  /** What a removal gives back, less what open files keep on the disk. */
  function releaseRemoved (key: string, freed: number): void {
    if (freed > 0) ledger.releaseFsBytes(key, Math.max(0, freed - openFiles.keptBytes(key, ledger)))
  }

  /** `bytesAt`, blocking. A tree that cannot be walked was not counted, so no blocking removal takes it on. */
  function bytesAtSync (path: string, recursive: boolean): number {
    let usage: number | null
    try {
      usage = syncIo().diskUsage(path, SYNC_WALK_ENTRY_LIMIT)
    } catch {
      if (recursive) throw tooLargeForSync()
      return 0
    }
    if (usage === null) throw tooLargeForSync()
    return usage
  }

  /** `writeFile`'s blocking twin: the same growth-only charge against the same ledger, the same refund when nothing landed or the file shrank. */
  function writeFileSync (origin: string, path: string, data: Uint8Array): void {
    const key = canonical(origin)
    const { resolved } = confineForOrigin(key, path)
    const io = syncIo()
    ensureMeasuredSync(key)
    const growth = data.length - fileSizeSync(resolved)
    if (growth > 0 && !ledger.reserveFsBytes(key, growth)) {
      throw fail('limit', "this write would exceed the app's declared storage quota")
    }
    try {
      io.writeFile(resolved, data)
    } catch (error) {
      if (growth > 0) ledger.releaseFsBytes(key, growth)
      throw error
    }
    if (growth < 0 && !turns.freeingNow(key)) ledger.releaseFsBytes(key, -growth)
  }

  function mkdirSync (origin: string, path: string, opts?: { recursive?: boolean }): void {
    syncIo().mkdir(confineForOrigin(canonical(origin), path).resolved, opts)
  }

  function readdirSync (origin: string, path: string): readonly string[] {
    const { resolved } = confineForOrigin(canonical(origin), path, READS_ROOT)
    const io = syncIo()
    if (io.holdsMoreThan?.(resolved, SYNC_LIST_ENTRY_LIMIT) === true) throw tooLargeForSync()
    return io.readdir(resolved)
  }

  function statSync (origin: string, path: string): RawFileStat {
    return syncIo().stat(confineForOrigin(canonical(origin), path, READS_ROOT).resolved)
  }

  /** `rm`'s blocking twin: what it removed goes back to the quota, measured just before. */
  function rmSync (origin: string, path: string, opts?: { recursive?: boolean }): void {
    const key = canonical(origin)
    const { resolved } = confineForOrigin(key, path)
    const io = syncIo()
    ensureMeasuredSync(key)
    const freed = bytesAtSync(resolved, opts?.recursive === true)
    io.rm(resolved, opts)
    if (!turns.freeingNow(key)) releaseRemoved(key, freed)
  }

  /** `rename`'s blocking twin: both sides confined independently, and a file the rename replaces gives its bytes back. */
  function renameSync (origin: string, from: string, to: string): void {
    const key = canonical(origin)
    const source = confineForOrigin(key, from)
    const destination = confineForOrigin(key, to)
    const io = syncIo()
    ensureMeasuredSync(key)
    const replaced = namesOneFile(deps.fs, source.resolved, destination.resolved) ? 0 : fileSizeSync(destination.resolved)
    io.rename(source.resolved, destination.resolved)
    if (!turns.freeingNow(key)) releaseRemoved(key, replaced)
  }

  async function readFile (origin: string, path: string): Promise<Uint8Array> {
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path)
    return await runFsIo(key, grant, async () => await deps.fs.readFile(resolved))
  }

  /**
   * manifest.ts's FsCapability.quotaBytes: "ENFORCED, not advisory". Charges
   * only the file's GROWTH (an overwrite that shrinks it gives the
   * difference back), because the quota counts what the files occupy.
   * `ledger.reserveFsBytes` checks AND reserves in one synchronous step
   * after the size is read, so concurrent callers cannot all pass on the
   * same count. It may shrink the file, so it takes a `freeing` turn
   * (./fs-books.ts). Undeclared quota means unlimited.
   * deps.fs.writeFile takes no AbortSignal, so once called it lands whatever
   * a revoke says, and its charge stays.
   */
  async function writeFile (origin: string, path: string, data: Uint8Array): Promise<void> {
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path)
    await runFsIo(key, grant, async () => await turns.freeing(key, async () => {
      await ensureMeasured(key)
      const growth = data.length - await fileSize(deps.fs, resolved)
      if (growth > 0 && !ledger.reserveFsBytes(key, growth)) {
        throw fail('limit', "this write would exceed the app's declared storage quota")
      }
      try {
        await deps.fs.writeFile(resolved, data)
      } catch (error) {
        if (growth > 0) ledger.releaseFsBytes(key, growth) // nothing landed -- unmapped, runFsIo maps it
        throw error
      }
      if (growth < 0) ledger.releaseFsBytes(key, -growth)
    }))
  }

  /**
   * Reserves no quota, unlike `writeFile` -- `quotaBytes` tracks bytes
   * WRITTEN (`writeFile`'s own doc above), and an empty directory has none.
   */
  async function mkdir (origin: string, path: string, opts?: { recursive?: boolean }): Promise<void> {
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path)
    await runFsIo(key, grant, async () => { await deps.fs.mkdir(resolved, opts) })
  }

  async function readdir (origin: string, path: string): Promise<readonly string[]> {
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path, READS_ROOT)
    return await runFsIo(key, grant, async () => await deps.fs.readdir(resolved))
  }

  async function stat (origin: string, path: string): Promise<RawFileStat> {
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path, READS_ROOT)
    return await runFsIo(key, grant, async () => await deps.fs.stat(resolved))
  }

  /**
   * Gives what it removed back to the quota, measured just before removing
   * it. `force` is never exposed above `BrokerFs.rm` (see that interface's
   * own doc): a missing path surfaces `notFound`, exactly like every other
   * fs call.
   */
  async function rm (origin: string, path: string, opts?: { recursive?: boolean }): Promise<void> {
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path)
    await runFsIo(key, grant, async () => await turns.freeing(key, async () => {
      await ensureMeasured(key)
      const freed = await bytesAt(deps.fs, resolved)
      await deps.fs.rm(resolved, opts)
      releaseRemoved(key, freed)
    }))
  }

  /**
   * BOTH `from` AND `to` are confined independently, through the exact same
   * `confineForOrigin` call `readFile`/`writeFile` already use -- THIS IS
   * THE WHOLE POINT of this method's shape. A confinement check on `from`
   * alone, with `to` handed to `deps.fs.rename` unchecked, would turn
   * `orivon.fs.rename` into an arbitrary-write primitive: a `to` of
   * `../../../../home/user/.bashrc` moves a file the app legitimately owns
   * to a path outside its root entirely, and nothing about `from` being
   * safe stops that. See fs-capability-extended.test.ts's "rename confines
   * the destination, not only the source" for the regression this guards
   * against.
   */
  async function rename (origin: string, from: string, to: string): Promise<void> {
    const key = canonical(origin)
    const source = confineForOrigin(key, from)
    const destination = confineForOrigin(key, to)
    await runFsIo(key, source.grant, async () => await turns.freeing(key, async () => {
      await ensureMeasured(key)
      // A file the rename replaces is gone, so its bytes come back: the
      // write-a-temp-file-then-rename-it save pattern stays at one copy.
      const replaced = namesOneFile(deps.fs, source.resolved, destination.resolved) ? 0 : await fileSize(deps.fs, destination.resolved)
      await deps.fs.rename(source.resolved, destination.resolved)
      releaseRemoved(key, replaced)
    }))
  }

  /**
   * `orivon.fs.open` -- confines and checks the grant exactly ONCE, here,
   * the same as every method above. WHETHER THAT IS SUFFICIENT for a handle
   * that outlives this call was the open question this lane's brief named,
   * and the answer is yes: every operation against the returned handle
   * (`read`/`write`/`stat`/`truncate`/`sync`/`readable`/`writable`) goes
   * through the real OS file descriptor `deps.fs.open` returns, never
   * through the path again -- there is nothing left to re-resolve, so a
   * symlink swapped in after this call cannot retarget an already-open fd
   * the way it could a second path-based call. This mirrors `net.connect`:
   * the policy check runs once, at acquisition, and everything after runs
   * against the handle, re-checking only OWNERSHIP (T11c) via `runFileIo`'s
   * `{on:'handle'}` scope -- never the grant a second time.
   *
   * Acquisition itself follows `connect`'s own shape exactly (README.md's
   * design notes on `capabilities/net.ts`): check `signal.aborted` before the
   * raw open, dial it, check again after in case the grant was withdrawn
   * while it was in flight, and destroy a just-opened-but-now-unwanted file
   * with 'revoked' rather than let `acquire`'s own silent 'failed' cleanup
   * paper over a real, live descriptor.
   */
  async function open (origin: string, path: string, flags: string): Promise<FailableFileHandle> {
    if (!VALID_OPEN_FLAGS.has(flags)) throw fail('invalid', `unrecognised fs.open flags: ${flags}`)
    const key = canonical(origin)
    const { resolved, grant } = confineForOrigin(key, path)

    return await handleTable.run(key, { on: 'grant', grantId: grant.id }, async (signal) => {
      await ensureMeasured(key) // before this handle's writes can charge anything
      const openIt = async (): Promise<OpenedFile> => {
        const emptied = TRUNCATING_FLAGS.has(flags) ? await fileSize(deps.fs, resolved) : 0
        if (signal.aborted) throw fail('revoked', 'the grant authorising this fs operation was withdrawn')
        let file: OpenedFile
        try {
          file = await deps.fs.open(resolved, flags)
        } catch (error) {
          throw mapIoError(error, 'fs')
        }
        ledger.releaseFsBytes(key, emptied)
        return file
      }
      const opened = TRUNCATING_FLAGS.has(flags) ? await turns.freeing(key, openIt) : await openIt()
      if (signal.aborted) {
        await opened.destroy('revoked')
        throw fail('revoked', 'the grant authorising this fs operation was withdrawn')
      }

      const { destroy, unlinked, ...fields } = opened
      const entry = handleTable.acquire({
        origin: key,
        kind: 'file',
        authorisedBy: { by: 'grant', grantId: grant.id },
        destroy: openFiles.track(key, opened)
      })

      return toFailableFileHandle(key, entry, fields, fileNameOf(resolved))
    })
  }

  /** `HandleTable.lookup` already tells an ended handle from one never held; a live one here is some other kind of handle, which is not the caller's to use as a file. */
  function handleGone (origin: string, handleId: string): OrivonError {
    try {
      handleTable.lookup(canonical(origin), handleId)
    } catch (error) {
      if (isOrivonErrorLike(error)) return error
    }
    return fail('denied', 'no such file handle for this origin', handleId)
  }

  const entries = createFsEntries({ deps, canonical, confineForOrigin, runFsIo, syncIo, tooLargeForSync })
  const { readdirKinds, rmdir, utimes, chmod } = entries
  const sync = { writeFile: writeFileSync, mkdir: mkdirSync, readdir: readdirSync, stat: statSync, rm: rmSync, rename: renameSync, ...entries.sync }
  return { readFile, writeFile, confineSync, sync, mkdir, readdir, readdirKinds, stat, rmdir, utimes, chmod, rm, rename, open, handleGone, forgetUsage }
}
