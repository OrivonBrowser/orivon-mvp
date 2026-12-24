// `orivon.fs`: an app's own files, and what the user picks for it.

import type { DirectoryEntry, DirectoryHandle, FileHandle, FileStat } from './handles.js'

/**
 * Rooted at the app's files directory. `..` traversal is rejected, resolved
 * and confined IN THE BROKER, never trusted from the renderer. Outside access
 * exists only through userSelected.
 *
 * The app's CODE CACHE is read-only to the app (ADR-0003): an app that could
 * rewrite its own code would escape the manifest its grants were issued
 * against.
 *
 * BYTE-ORIENTED, SETTLED (owner decision, 2026-09-09, `open-questions.md`
 * A12). No encoding option anywhere on this interface -- text decoding is
 * `orivon-node-shim`'s job, one layer up, alongside the file cursor it
 * already owns (`handle-contracts.md`'s FileHandle section). This confirms the
 * reading these signatures already carried; nothing here changed shape to
 * reach this status, only the PROVISIONAL marker it used to carry is gone.
 */
export interface OrivonFs {
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, data: Uint8Array): Promise<void>
  /**
   * Synchronous read (ADR-0016). The caller genuinely blocks until this
   * returns: on the page, over the runtime's synchronous renderer-to-main
   * channel; in a Worker of a cross-origin isolated app, in `Atomics.wait`
   * over shared memory. Both present this exact signature, so no app can
   * tell which one answered it.
   *
   * The one exception design rule 2 grants (see this file's header comment)
   * and it is narrow on purpose: permitted because `readFileSync`-shaped
   * calls are how a ported Node dependency reads its own configuration
   * before anything else runs, usually from code the porting developer does
   * not control, and an async-only `fs` did not make that call slow -- it
   * made it absent, throwing the app before it ever renders.
   *
   * Same confinement and the same closed error set as `readFile`, but
   * THROWN rather than rejected -- a synchronous call has no Promise to
   * reject. On the page a chatty caller freezes the renderer for the
   * duration of every call; that cost is the app's own and is visible, not a
   * reason to widen this exception to any other `fs` method here.
   */
  readFileSync(path: string): Uint8Array
  /**
   * An app holds `LIMITS.undeclaredResources.openFiles` of these at once, or what its `resources` grant says
   * (`manifest.js`'s `ResourcesCapability`). Every open file is also one of the system's file descriptors in the
   * browser, so all sites share what the system gives: once that is used up, a site already holding
   * `LIMITS.guaranteedFileHandles` gets no more. Both reject 'limit' with `platformCode` 'EMFILE', which tells
   * them from a full quota.
   */
  open(path: string, flags: string): Promise<FileHandle>
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>
  /**
   * The names in a folder, and with `kinds: true` what each one is, from one call where `stat` per name would cost one
   * each (`DirectoryEntry` says how a browser without the option shows).
   *
   * '.' (and any relative spelling of it) names the app's own files folder itself, to list and to `stat`, and for
   * nothing else: no call creates, writes, renames or removes it. A browser without this rejects 'denied'.
   */
  readdir(path: string, opts: { kinds: true }): Promise<readonly DirectoryEntry[]>
  readdir(path: string): Promise<readonly string[]>
  stat(path: string): Promise<FileStat>
  rm(path: string, opts?: { recursive?: boolean }): Promise<void>
  /**
   * Removes a folder only if it is empty, in one step. A folder with something in it rejects 'exists' with
   * `platformCode` 'ENOTEMPTY'; anything that is not a folder (a file, or a link) rejects 'invalid' with 'ENOTDIR';
   * nothing there rejects 'notFound'; the app's own files folder itself, and a link that leads outside, reject
   * 'denied'. `undefined` on a browser without it.
   */
  rmdir(path: string): Promise<void>
  /**
   * Sets the dates of a file or folder of the app's own files, in milliseconds since 1970: what `atimeMs` or
   * `mtimeMs` leaves out stays as it is (to the microsecond). At least one is given. Each is a finite number from 0 to
   * `LIMITS.maxFileTimeMs`, or the call rejects 'invalid' and changes nothing. A link that stays inside is followed,
   * one that leads outside rejects 'denied'.
   *
   * `stat` then answers the `mtimeMs` set, to within the precision the disk keeps (two seconds on some removable
   * disks); it does not report the access date. A later write sets the modification date to the time of the write,
   * and the system may move the access date whenever the file is read. `undefined` on a browser without it.
   */
  utimes(path: string, times: { readonly atimeMs?: number, readonly mtimeMs?: number }): Promise<void>
  /**
   * Sets the permission bits of a file or folder of the app's own files; `stat` answers them as `mode`. `mode` is up
   * to 0o777 and leaves the owner able to read and write (and search a folder), so the browser can keep reading and
   * removing what the app stores; anything else, the special bits included, rejects 'invalid'. The files folder, and a
   * link that leads outside, reject 'denied'. On Windows nothing changes. `undefined` on a browser without it.
   */
  chmod(path: string, mode: number): Promise<void>
  rename(from: string, to: string): Promise<void>
  /**
   * The OS picker -- files, or (`directory: true`) a single folder. The
   * app declares which it needs; native chrome shows the matching dialog.
   * The user's choice IS the consent for either shape -- no separate
   * grant.
   *
   * FOLDERS ARE NOT FILES, by design, not oversight (d-0029): a picked
   * folder becomes a `DirectoryHandle` (./handles.js), never a `FileHandle`
   * wearing a directory's clothes -- see that interface's own doc comment
   * for what operations it offers and how its confinement works, and
   * `FileHandle`'s own doc comment for what persists across a restart and
   * how to revoke it (both handles share the same D-0007 answer).
   *
   * OVERLOADED ON THE LITERAL `directory` VALUE, so the return type is
   * honest for both shapes with no union and no cast at the call site:
   * pass `directory: true` and the result is already typed
   * `DirectoryHandle | null`. `multiple` applies only to the file shape -- a
   * native folder picker offers one folder per pick, so pairing it with
   * `directory: true` would be an option that silently does nothing,
   * which is the same "no implicit capability" spirit design rule 5 states
   * for grants, applied here to an option rather than a permission.
   *
   * A picked folder resolves `DirectoryHandle | null` -- null on
   * cancellation, matching the true cardinality (at most one folder, never
   * a list of them) rather than forcing an empty array the way the file
   * shape below does. Cancelling the file picker resolves an empty array;
   * declining either dialog is never a rejected promise, because declining
   * a picker is not a failure.
   *
   * A USER ACTIVATION IS REQUIRED, as the web's own pickers require one: a
   * click or key press in the calling page a moment before. Called without
   * one, this rejects 'denied' and shows no dialog, so a page cannot raise an
   * OS dialog on its own. SOME FOLDERS ARE REFUSED: the browser's own data
   * directory, any folder inside it or containing it, a filesystem root, and
   * the home folder itself. The picker says why, and the call resolves as a
   * cancellation (null, or an empty array), since the person chose nothing
   * the app may have.
   */
  userSelected(opts: { directory: true }): Promise<DirectoryHandle | null>
  userSelected(opts?: { directory?: false, multiple?: boolean }): Promise<readonly FileHandle[]>
}
