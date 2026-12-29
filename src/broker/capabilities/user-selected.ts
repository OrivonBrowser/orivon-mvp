// `orivon.fs.userSelected` -- the OS picker (files or, per d-0029, a single
// folder), the shape L5-userselected's brief calls out as "the picker,
// remembered and revocable." Lifted out to its own file the same way
// net/id/fs already are (README.md's design notes): a fourth capability
// concern, not a branch inside capabilities/fs.ts, because it is authorised
// by the user's dialog choice rather than a standing `fs` grant --
// `handles.ts`'s own "FileHandle" exception, structural, not a special
// case bolted onto the grant-checked methods around it.
//
// ONE CONFINEMENT IMPLEMENTATION, ROOTED DIFFERENTLY (this lane's own
// brief). Every path under a picked folder goes through the SAME
// `confinePath` (../policy/paths.js) capabilities/fs.ts's `confineForOrigin`
// uses -- only the root passed to it differs: the picked path, realpath'd
// once at acquisition, never the app's own files directory. A second
// confinement implementation is the bug capabilities/fs.ts's own header says
// it exists to make impossible; this file does not repeat that mistake for
// a different root.

import { homedir } from 'node:os'
import { join } from 'node:path'
import { fail } from '../errors.js'
import { mapIoError } from '../io-errors.js'
import { CONFINEMENT_ERROR_CODE, confinePath, fileNameOf } from '../policy/paths.js'
import { pickerBlockReason } from '../policy/picker-blocklist.js'
import type { PickerGuardRoots } from '../policy/picker-blocklist.js'
import { createFileHandleWrapper, TRUNCATING_FLAGS, VALID_OPEN_FLAGS } from './fs-handle-wrapper.js'
import { createFolderWatches } from './folder-watch.js'
import type { BrokerFolderWatch } from './folder-watch.js'
import { describeEntries, openPickedFile, pickedFile, rmdirFailure, withoutMode } from './fs-entries.js'
import { createFolderGate } from './folder-gate.js'
import { bytesAt, fileSize, namesOneFile, pickedQuota } from './quota-bytes.js'
import type { FsBooks } from './fs-books.js'
import type { HandleTable } from '../handles/handles.js'
import type { Authorisation, CloseReason, FailableDirectoryHandle, FailableFileHandle, HandleEntry } from '../handles/handle-contracts.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import type { PickedPathLedger } from '../grants/picked-path-ledger.js'
import type { BrokerFsMethods, OpenedFile } from '../fs-contracts.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'
import type { DirectoryEntry, Manifest } from '../../contracts/index.js'

/** The fixed list of system folders no pick may be or sit in, with the account's credential folders when `home` is known. The folder a person saves files into is held to the same list. */
export function pickSystemDirectories (home: string | undefined): readonly string[] {
  return [
    '/etc', '/usr', '/System', '/proc', '/sys', '/dev', '/boot', '/run',
    '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/var', '/private', '/Library',
    'C:\\Windows', 'C:\\Program Files', 'C:\\ProgramData', 'C:\\Program Files (x86)',
    ...(home === undefined ? [] : [join(home, '.ssh'), join(home, '.gnupg')])
  ]
}

/**
 * Builds the one predicate both this capability and `PickedPathLedger`'s own
 * hydration re-check answer to (Rule 3: a single guard, never two that could
 * drift apart) -- `../index.ts` calls this once and hands the result to
 * both. `home` and `systemDirectories` are fixed for the process's lifetime,
 * but `dataRoots` and `privateSessions` are recomputed on EVERY call the
 * returned function receives, not once here: a profile or private session
 * created after the broker started must be refused exactly like one that
 * already existed when this was built, and the only way to guarantee that is
 * to never cache the answer (the picker decision's "every profile and
 * private-session directory, not only the current userData").
 *
 * `deps.fs.dataRoot()` covers THIS session's own data root; real wiring
 * (`../transport/ipc-subsystem.ts`) supplies the default profile's own directory
 * through `deps.additionalProtectedRoots` and the private-session naming
 * rule through `deps.privateSessionGuard`. `homedir()` and the fixed system
 * list are plain `node:os`/`node:path` facts, not Electron, so this
 * capability stays "Tied to Electron? No" (README.md) exactly as it was
 * before this guard existed.
 */
export function createPickGuardCheck (deps: CreateBrokerOptions): (path: string) => string | null {
  let home: string | undefined
  try {
    home = homedir()
  } catch {
    // No HOME in the environment (a stripped-down container, a sandboxed
    // test runner) -- the home-folder check below simply does not apply.
    home = undefined
  }
  const systemDirectories = pickSystemDirectories(home)
  return (path) => {
    const dataRoots = [deps.fs.dataRoot?.(), ...(deps.additionalProtectedRoots?.() ?? [])]
      .filter((root): root is string => root !== undefined)
    const privateSessions = deps.privateSessionGuard?.()
    const guard: PickerGuardRoots = privateSessions === undefined
      ? { dataRoots, home, systemDirectories }
      : { dataRoots, home, systemDirectories, privateSessions }
    return pickerBlockReason(path, guard, deps.fs.realpathSync)
  }
}

export interface UserSelectedCapabilityOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  /** ./fs-books.ts, the one ./fs.ts has. */
  readonly books: FsBooks
  /** The registered manifest, or the one a restored app was hydrated with. */
  readonly manifestFor: (origin: string) => Manifest | undefined
  readonly pickedPaths: PickedPathLedger
  readonly canonical: (origin: string) => string
  /** `createPickGuardCheck(deps)` -- `../index.ts`'s own instance, shared rather than rebuilt here. */
  readonly pickGuardCheck: (path: string) => string | null
  /** `../grant-events.js`'s emitter -- a pick is exactly as much a change to
   * what `origin` holds as a grant is (the Settings Apps list shows both),
   * so a new one fires the same signal a grant/revoke does. */
  readonly notifyGrantsChanged: (origin: string) => void
}

/** Builds the `userSelected` member of `Broker['fs']` -- see this file's header for why it is its own capability rather than a branch inside capabilities/fs.ts. */
export function createUserSelectedCapability (
  { deps, handleTable, ledger, manifestFor, books: { turns, openFiles }, pickedPaths, canonical, pickGuardCheck, notifyGrantsChanged }: UserSelectedCapabilityOptions
): Pick<BrokerFsMethods, 'userSelected'> {
  // A picked folder's bytes count against the SAME per-origin quota an app's own files directory does: writing
  // through a folder the person gave is not a way around a declared storage limit.
  const quota = pickedQuota(ledger)
  const { toFailableFileHandle } = createFileHandleWrapper({ handleTable, ledger: quota, turns })

  /** What a removal gives back, less what open files keep on the disk. */
  const releaseRemoved = (key: string, freed: number): void => {
    if (freed > 0) quota.releaseFsBytes(key, Math.max(0, freed - openFiles.keptBytes(key, quota)))
  }
  // One open picker per origin. A page cannot pop a second OS dialog while
  // its first is still pending -- unbounded concurrent pickers is a real
  // flood (hundreds from one origin, each racing the real dialog).
  // Deleted in EVERY exit path below (`finally`), so this never grows into
  // an unbounded map of its own: an origin with no picker open right now
  // has no entry here at all.
  const pending = new Set<string>()
  const watches = createFolderWatches(deps.fs.watcher, deps.now)
  // One gate for every origin's picks: two of them may be the same folder, or one inside the other.
  const gate = createFolderGate()

  /**
   * The picked folder is the one at the path picked. A link put there since, at it or above it, would become the
   * root everything is confined to, so a root that now resolves elsewhere is refused. One that is gone is left for
   * the call itself to report.
   */
  function heldRoot (root: string): string {
    let now: string | undefined
    try {
      now = deps.fs.realpathSync(root)
    } catch {
      // A link that leads nowhere says so here; anything else is gone.
      now = deps.fs.readLink?.(root)
    }
    if (now !== undefined && now !== root) throw fail(CONFINEMENT_ERROR_CODE, 'the picked folder is no longer where it was picked')
    return root
  }

  /** `confineForOrigin`'s own root-parametrised twin -- same `confinePath` call, a picked folder in place of `deps.fs.rootFor(origin)`. */
  function confineToRoot (root: string, path: string, options?: { allowRoot?: boolean }): string {
    heldRoot(root)
    const confined = confinePath(root, path, deps.fs.realpathSync, { ...options, noStreams: true, readLink: deps.fs.readLink })
    if (!confined.ok) throw fail(CONFINEMENT_ERROR_CODE, 'the path is outside the picked folder')
    return confined.resolved
  }

  /**
   * Every operation against a picked handle re-checks ownership via `{on:'handle'}` (T11c) -- `fs-handle-wrapper.ts`'s
   * `runFileIo`, applied here for DirectoryHandle's own RPC-shaped methods rather than a positional file. `io` checks
   * its path and acts on it inside the folder gate, so that no rename comes between the two; `renames` for one that
   * does rename.
   */
  async function runDirIo<T> (key: string, handleId: string, root: string, io: () => Promise<T>, renames = false): Promise<T> {
    return await handleTable.run(key, { on: 'handle', handleId }, async (signal) => {
      const withdrawn = (): void => { if (signal.aborted) throw fail('revoked', 'the pick authorising this operation was revoked') }
      let result: T
      try {
        result = await gate(root, renames, async () => {
          withdrawn()
          return await io()
        })
      } catch (error) {
        throw mapIoError(error, 'fs')
      }
      withdrawn()
      return result
    })
  }

  /**
   * `root` is ALREADY the realpath'd, canonical form of the picked folder,
   * computed once, at acquisition; every call holds it to that (`heldRoot`).
   */
  function toFailableDirectoryHandle (key: string, entry: HandleEntry, root: string, watching: Set<BrokerFolderWatch>): FailableDirectoryHandle {
    /** `readdir`/`stat` alone may omit `path`, or give '.', to mean the root itself -- `handles.ts`'s own doc on `DirectoryHandle`. */
    function resolveOptional (path: string | undefined): string {
      return path === undefined ? heldRoot(root) : confineToRoot(root, path, { allowRoot: true })
    }

    async function readdir (path: string | undefined, opts: { kinds: true }): Promise<readonly DirectoryEntry[]>
    async function readdir (path?: string): Promise<readonly string[]>
    async function readdir (path?: string, opts?: { kinds: true }): Promise<readonly DirectoryEntry[] | readonly string[]> {
      return await runDirIo<readonly DirectoryEntry[] | readonly string[]>(key, entry.id, root, async () => {
        const resolved = resolveOptional(path)
        if (opts?.kinds !== true) return await deps.fs.readdir(resolved)
        return await describeEntries(await deps.fs.readdirKinds(resolved), { root, path: path ?? '.', realpath: deps.fs.realpathSync, readLink: deps.fs.readLink }, async (target) => await deps.fs.stat(target))
      })
    }

    return {
      id: entry.id,
      closed: entry.closed,
      close: async (): Promise<void> => { await handleTable.release(key, entry.id) },
      fail: (code, platformCode) => { handleTable.fail(key, entry.id, code, platformCode) },
      onUnlink: (listener) => { handleTable.onUnlink(key, entry.id, listener) },
      readdir,
      watch: async (opts) => {
        return await handleTable.run(key, { on: 'handle', handleId: entry.id }, async (signal) => {
          if (signal.aborted) throw fail('revoked', 'the pick authorising this operation was revoked')
          const watch = await gate(root, false, async () => await watches.open(key, resolveOptional(opts?.path), opts?.recursive === true))
          // The folder's handle may have gone while the folders below were being read.
          if (signal.aborted) {
            watch.close()
            throw fail('revoked', 'the pick authorising this operation was revoked')
          }
          watching.add(watch)
          watch.onForgotten(() => { watching.delete(watch) })
          return watch
        })
      },
      rmdir: async (path) => await runDirIo(key, entry.id, root, async () => {
        const resolved = confineToRoot(root, path)
        try {
          await deps.fs.rmdir(resolved)
        } catch (error) {
          throw rmdirFailure(error)
        }
      }),
      stat: async (path) => await runDirIo(key, entry.id, root, async () => withoutMode(await deps.fs.stat(resolveOptional(path)))),
      mkdir: async (path, opts) => await runDirIo(key, entry.id, root, async () => { await deps.fs.mkdir(confineToRoot(root, path), opts) }),
      rm: async (path, opts) => await runDirIo(key, entry.id, root, async () => await turns.freeing(key, async () => {
        const resolved = confineToRoot(root, path)
        const freed = await bytesAt(deps.fs, resolved)
        await deps.fs.rm(resolved, opts)
        releaseRemoved(key, freed)
      })),
      // BOTH sides confined independently -- capabilities/fs.ts's own `rename`
      // doc explains why a check on `from` alone would turn this into an
      // arbitrary-write primitive; the same argument applies to a picked
      // root exactly as it does to the app's own files directory.
      rename: async (from, to) => await runDirIo(key, entry.id, root, async () => await turns.freeing(key, async () => {
        const source = confineToRoot(root, from)
        const destination = confineToRoot(root, to)
        const replaced = namesOneFile(deps.fs, source, destination) ? 0 : await fileSize(deps.fs, destination)
        await deps.fs.rename(source, destination)
        releaseRemoved(key, replaced)
      }), true),
      readFile: async (path) => await runDirIo(key, entry.id, root, async () => await deps.fs.readFile(confineToRoot(root, path))),
      // Charges growth alone, as `orivon.fs.writeFile` does.
      writeFile: async (path, data) => await runDirIo(key, entry.id, root, async () => await turns.freeing(key, async () => {
        const resolved = confineToRoot(root, path)
        const growth = data.length - await fileSize(deps.fs, resolved)
        if (growth > 0 && !quota.reserveFsBytes(key, growth)) {
          throw fail('limit', "this write would exceed the app's declared storage quota")
        }
        try {
          await deps.fs.writeFile(resolved, data)
        } catch (error) {
          if (growth > 0) quota.releaseFsBytes(key, growth) // nothing landed
          throw error
        }
        if (growth < 0) quota.releaseFsBytes(key, -growth)
      })),
      open: async (path, flags) => {
        if (!VALID_OPEN_FLAGS.has(flags)) throw fail('invalid', `unrecognised fs.open flags: ${flags}`)
        return await handleTable.run(key, { on: 'handle', handleId: entry.id }, async (signal) => {
          if (signal.aborted) throw fail('revoked', 'the pick authorising this operation was revoked')
          const { resolved, opened } = await gate(root, false, async () => {
            const resolved = confineToRoot(root, path)
            const openIt = async (): Promise<OpenedFile> => {
              const emptied = TRUNCATING_FLAGS.has(flags) ? await fileSize(deps.fs, resolved) : 0
              let file: OpenedFile
              try {
                file = pickedFile(await deps.fs.open(resolved, flags))
              } catch (error) {
                throw mapIoError(error, 'fs')
              }
              quota.releaseFsBytes(key, emptied)
              return file
            }
            return { resolved, opened: TRUNCATING_FLAGS.has(flags) ? await turns.freeing(key, openIt) : await openIt() }
          })
          if (signal.aborted) {
            await opened.destroy('revoked')
            throw fail('revoked', 'the pick authorising this operation was revoked')
          }
          const { destroy, unlinked, ...fields } = opened
          // SAME `pickId` as the directory itself -- not a derived handle
          // (`acquireDerived` is a tcpSocket-only mechanism, handles.ts's
          // own guard), a second row under the identical Authorisation. This
          // is what makes revoking the FOLDER pick also close a file opened
          // from inside it: both live in the same `byPickedPath` bucket.
          const fileEntry = handleTable.acquire({ origin: key, kind: 'file', authorisedBy: entry.authorisedBy, destroy: openFiles.track(key, opened) })
          return toFailableFileHandle(key, fileEntry, fields, fileNameOf(resolved))
        })
      }
    }
  }

  async function pickDirectory (key: string, appName: string | undefined): Promise<FailableDirectoryHandle | null> {
    let result: Awaited<ReturnType<CreateBrokerOptions['pickPath']>>
    try {
      result = await deps.pickPath({ directory: true, multiple: false, appName, origin: key })
    } catch (error) {
      throw fail('internal', 'the OS picker could not be shown', undefined, error instanceof Error ? error.message : undefined)
    }
    // Cancelling the dialog is never a rejected promise -- capability-api.ts
    // is explicit that declining a picker is not a failure. `null` matches
    // the folder shape's true cardinality (at most one, never a list).
    if (result.canceled || result.paths.length === 0) return null

    let root: string
    try {
      root = deps.fs.realpathSync(result.paths[0] as string)
    } catch (error) {
      throw mapIoError(error, 'fs')
    }

    // A folder that IS, contains, or lies inside Orivon's own data, a
    // filesystem root, the home folder, or a system directory is refused
    // -- the picker says why (to the person, via the optional notification
    // below; never to the app, which sees only a plain cancellation,
    // exactly as if the person had clicked Cancel).
    const reason = pickGuardCheck(root)
    if (reason !== null) {
      deps.notifyPickRefused?.({ origin: key, appName, reason })
      return null
    }

    const pick = pickedPaths.record(key, 'directory', root, deps.now(), appName)
    notifyGrantsChanged(key)
    const authorisedBy: Authorisation = { by: 'userSelected', pickId: pick.id }
    const watching = new Set<BrokerFolderWatch>()
    // Run once however the folder's handle ends: closed, the pick taken back, or the session over.
    const destroy = (reason: CloseReason): void => { for (const watch of watching) watch.finish(reason === 'revoked' ? 'revoked' : undefined) }
    const entry = handleTable.acquire({ origin: key, kind: 'file', authorisedBy, destroy })
    return toFailableDirectoryHandle(key, entry, root, watching)
  }

  async function pickFiles (key: string, multiple: boolean, appName: string | undefined): Promise<readonly FailableFileHandle[]> {
    let result: Awaited<ReturnType<CreateBrokerOptions['pickPath']>>
    try {
      result = await deps.pickPath({ directory: false, multiple, appName, origin: key })
    } catch (error) {
      throw fail('internal', 'the OS picker could not be shown', undefined, error instanceof Error ? error.message : undefined)
    }
    // Cancelling the file picker resolves an empty array, never a rejection
    // -- the file shape's own cancel convention (capability-api.ts).
    if (result.canceled) return []

    // Realpath'd and guard-checked BEFORE anything opens -- one refused
    // file (say `~/.ssh/id_rsa` among a multi-select) refuses the WHOLE
    // pick, resolving as a plain cancellation, rather than silently
    // handing back a partial array missing only the dangerous entry.
    const realPaths: string[] = []
    for (const path of result.paths) {
      try {
        realPaths.push(deps.fs.realpathSync(path))
      } catch (error) {
        throw mapIoError(error, 'fs')
      }
    }
    for (const realPath of realPaths) {
      const reason = pickGuardCheck(realPath)
      if (reason !== null) {
        deps.notifyPickRefused?.({ origin: key, appName, reason })
        return []
      }
    }

    // Every file opens before any pick is recorded: all or nothing, so a selection that fails leaves no entry behind.
    const files: Array<{ readonly realPath: string, readonly name: string, readonly opened: OpenedFile }> = []
    try {
      for (const [index, realPath] of realPaths.entries()) {
        files.push({ realPath, name: fileNameOf(result.paths[index] ?? realPath), opened: await openPickedFile(deps.fs.open, realPath) })
      }
    } catch (error) {
      for (const { opened } of files) await opened.destroy('aborted')
      throw mapIoError(error, 'fs')
    }

    return files.map(({ realPath, name, opened }) => {
      const pick = pickedPaths.record(key, 'file', realPath, deps.now(), appName)
      notifyGrantsChanged(key)
      const { destroy, ...fields } = opened
      const entry = handleTable.acquire({ origin: key, kind: 'file', authorisedBy: { by: 'userSelected', pickId: pick.id }, destroy })
      return toFailableFileHandle(key, entry, fields, name)
    })
  }

  // Overloaded the same way BrokerFsMethods/capability-api.ts declare it
  // (A167 item 2) -- two call signatures plus one implementation signature
  // that is never itself part of the public overload set, so a caller
  // passing `{ directory: true }` sees `DirectoryHandle | null` with no
  // union or cast at the call site.
  async function userSelected (origin: string, opts: { directory: true }): Promise<FailableDirectoryHandle | null>
  async function userSelected (origin: string, opts?: { directory?: false, multiple?: boolean }): Promise<readonly FailableFileHandle[]>
  async function userSelected (origin: string, opts?: { directory?: boolean, multiple?: boolean }): Promise<FailableDirectoryHandle | null | readonly FailableFileHandle[]> {
    const key = canonical(origin)
    // A page already mid-picker gets 'denied' for a second call, never a
    // second OS dialog -- see `pending`'s own doc above.
    if (pending.has(key)) throw fail('denied', 'a picker is already open for this origin')
    pending.add(key)
    try {
      const appName = manifestFor(key)?.name
      if (opts?.directory === true) return await pickDirectory(key, appName)
      return await pickFiles(key, opts?.multiple === true, appName)
    } finally {
      pending.delete(key)
    }
  }

  return { userSelected }
}
