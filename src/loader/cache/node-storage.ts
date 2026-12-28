// The real, node:fs-backed LoaderStorage (see storage.ts's interface).
//
// TWO ROOTS PER ORIGIN, sibling to nodeFs's own `files/` (node-adapters.ts):
// `code/` holds the pinned asset bytes (confined the same way nodeFs
// confines `fs` capability writes); the pin record is a single file OUTSIDE
// `code/`, never inside it -- ADR-0009's own consequence: the pin record
// must not itself become a hashed leaf.

import { createReadStream, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import type { BigIntStats } from 'node:fs'
import { access, mkdir, open, readdir, readFile, rm, rmdir, stat } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { decodePercentEscapes, foldForIdentity } from '../../broker/policy/canonical-path.js'
import { confinePath } from '../../broker/policy/paths.js'
import { parsePinRecord } from '../../broker/policy/pin.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import { ddocToJson } from '../ddoc-declaration.js'
import type { AssetStream, LoaderStorage, OpenedAsset } from './storage.js'
import { appRootDirectoryName } from './storage.js'
import { beginArea, clearArea, openStagedFile, replaceByLink, stageCopyOf, stagedFilePath, sweepAreas, writeAtomically as writeThroughStaging } from './node-staging.js'
import { listOriginsWithRecord, listRecords } from './list-records.js'
import { noteIfEarlierForm, whenPinFormatSettled } from './pin-format.js'
import { renameOver } from './rename-over.js'
import { diskRoom } from './disk-room.js'
import { makeRoom } from './make-room.js'
import { parsePending } from '../pending-consent.js'

function appRoot (appsDir: string, origin: string): string {
  return join(appsDir, appRootDirectoryName(origin))
}

function pinPath (appsDir: string, origin: string): string {
  return join(appRoot(appsDir, origin), 'pin.json')
}

function updateCheckPath (appsDir: string, origin: string): string {
  return join(appRoot(appsDir, origin), 'update-check.json')
}

function updateOfferPath (appsDir: string, origin: string): string {
  return join(appRoot(appsDir, origin), 'update-offer.json')
}

function pendingPath (appsDir: string, origin: string): string {
  return join(appRoot(appsDir, origin), 'pending.json')
}

function ddocPath (appsDir: string, origin: string): string {
  return join(appRoot(appsDir, origin), 'ddoc.json')
}

function fullCheckMarkPath (appsDir: string, origin: string): string {
  return join(appRoot(appsDir, origin), 'full-check.json')
}

/**
 * Refuses a directory Orivon did not create. `lstatSync`, NEVER `statSync`:
 * statSync follows a symlink and reports the target, so it answers "is there
 * a directory over there", not "is this entry itself a directory".
 *
 * A symlink is refused, never removed: deleting an attacker-controlled path
 * on an attacker-chosen schedule is its own hazard.
 */
function requireRealDirectory (path: string): void {
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (entry === undefined || entry.isDirectory()) return
  throw new Error(`app storage path exists but is not a directory Orivon created: ${path}`)
}

/**
 * CREATES the root, it does not merely name it -- confinePath's very first
 * act is realpath(root), and a root that has never been created denies
 * every path with 'root-unresolvable' before ever reaching the app's own
 * traversal checks. Mirrors nodeFs.rootFor's exact reasoning
 * (node-adapters.ts) for the identical reason: fs writeAsset's is only
 * reached after this exists.
 *
 * Both directories are checked BEFORE the mkdir, because mkdirSync with
 * `recursive: true` succeeds silently against an existing symlink to a
 * directory -- and confinePath cannot catch that one, since it confines
 * against realpath(root) and would simply confine to the symlink's target.
 * Every writeAsset and every pruneAssets call comes through here, so the
 * check re-runs on each rather than being done once at startup.
 */
function codeRoot (appsDir: string, origin: string): string {
  const appDirectory = appRoot(appsDir, origin)
  const root = join(appDirectory, 'code')
  requireRealDirectory(appDirectory)
  requireRealDirectory(root)
  mkdirSync(root, { recursive: true })
  return root
}

/**
 * The origin's staging folder, a sibling of `code/` -- never inside it, so a
 * staged or temporary file can never be mistaken for, or collide with, a
 * pinned asset. Same real-directory checks as `codeRoot`, same reason; it is
 * named, not created: node-staging.ts creates what it writes into.
 */
function stagingFolder (appsDir: string, origin: string): string {
  const appDirectory = appRoot(appsDir, origin)
  const folder = join(appDirectory, 'staging')
  requireRealDirectory(appDirectory)
  requireRealDirectory(folder)
  return folder
}

async function writeAtomically (appsDir: string, origin: string, target: string, content: Uint8Array): Promise<void> {
  await writeThroughStaging(stagingFolder(appsDir, origin), target, content)
}

/** A regular file's size and a chunked read of it, or undefined for anything else. */
async function fileStream (path: string): Promise<AssetStream | undefined> {
  try {
    const info = await stat(path)
    if (!info.isFile()) return undefined
    return { byteLength: info.size, chunks: createReadStream(path) }
  } catch {
    return undefined
  }
}

const READ_CHUNK_BYTES = 64 * 1024

async function * readRange (handle: FileHandle, start: number, end: number): AsyncGenerator<Uint8Array> {
  let position = start
  while (position <= end) {
    const buffer = new Uint8Array(Math.min(READ_CHUNK_BYTES, end - position + 1))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
    if (bytesRead === 0) throw new Error('the file ended before the range being read')
    position += bytesRead
    yield buffer.subarray(0, bytesRead)
  }
}

/**
 * Reads go through one open handle, so they see the file that was opened even
 * if an install renames a new one over it; `identity` comes from that same
 * handle, so it always describes the bytes read.
 */
export async function openFile (path: string): Promise<OpenedAsset | undefined> {
  let handle: FileHandle
  try {
    handle = await open(path, 'r')
  } catch {
    return undefined
  }
  let info: BigIntStats
  try {
    info = await handle.stat({ bigint: true })
  } catch {
    await handle.close().catch(() => {})
    return undefined
  }
  if (!info.isFile()) {
    await handle.close().catch(() => {})
    return undefined
  }
  let closed = false
  return {
    byteLength: Number(info.size),
    identity: `${String(info.size)}:${String(info.mtimeNs)}:${String(info.ino)}`,
    read: (start, end) => readRange(handle, start, end),
    close: async () => {
      if (closed) return
      closed = true
      await handle.close().catch(() => {})
    }
  }
}

/**
 * Turns a canonical, `/`-rooted, percent-encoded asset path into a real path
 * under `root`. Re-checks confinement even though the caller (fetch/bundle.ts,
 * via bundle-hash.ts's own rejection table) already validated it -- the same
 * defence-in-depth stance every other confined write in this codebase takes,
 * never trusting a guarantee made two call frames away.
 *
 * DECODE FIRST, THEN CONFINE -- ADR-0009's amendment #4 found the opposite
 * order lets `/%00.js` and `/..%2Fevil.js` pass a check on the encoded string
 * while decoding into something dangerous once it becomes a filename.
 */
export function resolveAssetPath (root: string, canonicalPath: string): string {
  const decoded = decodePercentEscapes(canonicalPath)
  if (decoded === null) throw new Error(`asset path has a malformed percent-escape: ${canonicalPath}`)
  const relative = decoded.startsWith('/') ? decoded.slice(1) : decoded
  const confined = confinePath(root, relative, realpathSync)
  if (!confined.ok) throw new Error(`asset path rejected by confinement (${confined.reason}): ${canonicalPath}`)
  return confined.resolved
}

/**
 * Every regular file under `root`, as an absolute real path -- a plain
 * manual recursion rather than `readdir`'s own `recursive` option, so this
 * does not depend on a Node version new enough to have it.
 */
async function walkFiles (root: string): Promise<string[]> {
  const out: string[] = []
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    // An unlistable subtree contributes no files rather than aborting the
    // walk. Throwing here would unwind through pruneAssets and abort
    // install() between the last writeAsset and writePin -- leaving a fully
    // written bundle with no pin record, which the next load() reads back as
    // never-pinned fresh TOFU with no reconsent check at all. A subtree left
    // unpruned is disk hygiene; that is not.
    console.error('[loader] pruneAssets: failed to list a directory, skipping that subtree', root, error)
    return out
  }
  for (const entry of entries) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) out.push(...await walkFiles(full))
    else if (entry.isFile()) out.push(full)
    // Dirent types come from lstat, so a symlink matches neither branch and
    // is never followed or deleted. Logged rather than passed over silently:
    // nothing here creates one, so its presence is worth knowing about.
    else if (entry.isSymbolicLink()) console.warn('[loader] pruneAssets: ignoring a symlink under the code root', full)
  }
  return out
}

/**
 * Removes `from` and then each of its parents up to (never including) `root`,
 * stopping at the first that is not empty. Called only with a directory this
 * prune just deleted a file from, so a directory a CONCURRENT install has
 * created and not yet written into is never touched -- nothing in the loader
 * removed a directory at all before pruning existed, and a sweep of every
 * empty directory under the root would turn that window into an ENOENT on a
 * write already in flight (docs/open-questions.md A62). The cost is that a
 * directory left empty by some earlier interrupted run is not swept up until
 * a prune deletes from it again.
 *
 * `root` itself always survives: codeRoot() created it and the next
 * writeAsset call for this origin expects it to still be there.
 *
 * ENOENT and ENOTEMPTY are silent: both mean something else changed this
 * directory in between, which is exactly the concurrency this tolerates
 * rather than reports. Anything else is logged and ends the climb.
 */
async function removeEmptyAncestors (root: string, from: string): Promise<void> {
  const prefix = root + sep
  let dir = from
  while (dir !== root && dir.startsWith(prefix)) {
    try {
      if ((await readdir(dir)).length !== 0) return
      await rmdir(dir)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTEMPTY') {
        console.error('[loader] pruneAssets: failed to remove an empty directory', dir, error)
      }
      return
    }
    dir = dirname(dir)
  }
}

/** A small JSON record beside `pin.json`: written atomically, or deleted when `value` is undefined. */
async function writeOrRemove (appsDir: string, origin: string, path: string, value: object | undefined): Promise<void> {
  if (value !== undefined) {
    await writeAtomically(appsDir, origin, path, new TextEncoder().encode(JSON.stringify(value)))
    return
  }
  requireRealDirectory(appRoot(appsDir, origin))
  await rm(path, { force: true })
}

export function nodeLoaderStorageIn (appsDir: string): LoaderStorage {
  return {
    readPin: async (origin) => {
      let text: string
      try {
        text = await readFile(pinPath(appsDir, origin), 'utf8')
      } catch (error) {
        // ENOENT alone means "never pinned" -- LoaderStorage.readPin's own
        // doc contract, and the only case index.ts's load() may treat as
        // fresh TOFU. Any OTHER read failure (permissions, a directory where
        // a file was expected, a mid-write crash leaving a 0-byte file some
        // filesystems still let open() succeed on) must NOT collapse into
        // that same undefined -- this origin WAS pinned before, so `{}` is
        // returned instead: not a valid PinRecord shape (parsePinRecord
        // rejects it for lacking `schema`), so it is forced through
        // parsePinRecord's null path and index.ts's own pinnedHash = ''
        // fallback rather than skipping that check entirely.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        return {}
      }
      try {
        const parsed = JSON.parse(text) as unknown
        noteIfEarlierForm('pin', pinPath(appsDir, origin), parsed)
        return parsed
      } catch {
        // Corrupt/truncated JSON: same reasoning as the non-ENOENT read
        // failure above -- a file that exists but does not parse is not
        // "never pinned" either.
        return {}
      }
    },
    writePin: async (origin: string, record: PinRecord) => {
      await whenPinFormatSettled(appsDir)
      await writeAtomically(appsDir, origin, pinPath(appsDir, origin), new TextEncoder().encode(JSON.stringify(record)))
    },
    readUpdateCheck: async (origin) => {
      try {
        return JSON.parse(await readFile(updateCheckPath(appsDir, origin), 'utf8')) as unknown
      } catch {
        return undefined
      }
    },
    writeUpdateCheck: async (origin, record) => {
      await writeOrRemove(appsDir, origin, updateCheckPath(appsDir, origin), record)
    },
    readUpdateOffer: async (origin) => {
      try {
        return JSON.parse(await readFile(updateOfferPath(appsDir, origin), 'utf8')) as unknown
      } catch {
        return undefined
      }
    },
    writeUpdateOffer: async (origin, record) => {
      await writeOrRemove(appsDir, origin, updateOfferPath(appsDir, origin), record)
    },
    readDdoc: async (origin) => {
      try {
        return JSON.parse(await readFile(ddocPath(appsDir, origin), 'utf8')) as unknown
      } catch {
        return undefined
      }
    },
    writeDdoc: async (origin, declaration) => {
      await writeOrRemove(appsDir, origin, ddocPath(appsDir, origin), declaration === undefined ? undefined : ddocToJson(declaration))
    },
    readFullCheckMark: async (origin) => {
      try {
        await access(fullCheckMarkPath(appsDir, origin))
        return true
      } catch {
        return false
      }
    },
    writeFullCheckMark: async (origin, marked) => {
      await writeOrRemove(appsDir, origin, fullCheckMarkPath(appsDir, origin), marked ? {} : undefined)
    },
    writeAsset: async (origin, path, content) => {
      const root = codeRoot(appsDir, origin)
      const resolved = resolveAssetPath(root, path)
      await makeRoom(root, resolved)
      await writeAtomically(appsDir, origin, resolved, content)
    },
    room: async () => await diskRoom(appsDir),
    beginStaging: async (origin) => await beginArea(stagingFolder(appsDir, origin)),
    openStaged: async (origin, area) => await openStagedFile(stagingFolder(appsDir, origin), area),
    discardStaged: async (origin, id) => { await rm(stagedFilePath(stagingFolder(appsDir, origin), id), { force: true }) },
    readStaged: async (origin, id) => {
      try {
        return await fileStream(stagedFilePath(stagingFolder(appsDir, origin), id))
      } catch {
        return undefined
      }
    },
    commitStaged: async (origin, id, path) => {
      const root = codeRoot(appsDir, origin)
      const resolved = resolveAssetPath(root, path)
      await makeRoom(root, resolved)
      await mkdir(dirname(resolved), { recursive: true })
      await renameOver(stagedFilePath(stagingFolder(appsDir, origin), id), resolved)
    },
    stageCopy: async (origin, area, from) => await stageCopyOf(stagingFolder(appsDir, origin), area, from),
    linkAsset: async (origin, path, from, identity) => {
      const resolved = resolveAssetPath(codeRoot(appsDir, origin), path)
      return await replaceByLink(stagingFolder(appsDir, origin), resolved, from, async () => {
        const current = await openFile(resolved)
        await current?.close()
        return current?.identity === identity
      })
    },
    clearStaging: async (origin, area) => { await clearArea(stagingFolder(appsDir, origin), area) },
    sweepStaging: async (origin) => { await sweepAreas(stagingFolder(appsDir, origin)) },
    readAssetStream: async (origin, path) => {
      try {
        return await fileStream(resolveAssetPath(codeRoot(appsDir, origin), path))
      } catch {
        return undefined
      }
    },
    openAsset: async (origin, path) => {
      try {
        return await openFile(resolveAssetPath(codeRoot(appsDir, origin), path))
      } catch {
        return undefined
      }
    },
    pruneAssets: async (origin, keep) => {
      const root = codeRoot(appsDir, origin)
      // foldForIdentity on BOTH sides, so a spelling difference the
      // filesystem does not distinguish cannot read as "delete this". Its
      // case fold is deliberately more permissive than a case-sensitive
      // filesystem is: erring towards "these are the same file" leaves a
      // stale file behind, while erring the other way deletes a live one.
      const keepPaths = new Set(keep.map((canonicalPath) => foldForIdentity(resolveAssetPath(root, canonicalPath))))
      const emptied = new Set<string>()
      let removed = 0
      for (const filePath of await walkFiles(root)) {
        if (keepPaths.has(foldForIdentity(filePath))) continue
        try {
          // force: true treats an already-gone file (ENOENT) as success --
          // walkFiles and this delete are not atomic (docs/open-questions.md
          // A62), so something else removing the file in between is a race,
          // not an error.
          await rm(filePath, { force: true })
          removed += 1
          emptied.add(dirname(filePath))
        } catch (error) {
          // A genuine failure here (EPERM, a directory where a file was
          // expected) is disk hygiene, not a security gap: install() (this
          // file's own header) still calls writePin right after pruneAssets
          // returns, and letting one stray file abort that would leave a
          // fully-written bundle with no pin record at all -- worse than the
          // file this leaves behind.
          console.error('[loader] pruneAssets: failed to delete a superseded asset', filePath, error)
        }
      }
      // Order does not matter: each climb re-reads every directory it visits,
      // so a parent skipped as non-empty is reached again from below once its
      // last subdirectory goes.
      for (const dir of emptied) await removeEmptyAncestors(root, dir)
      return removed
    },
    readAsset: async (origin, path) => {
      let resolved: string
      try {
        resolved = resolveAssetPath(codeRoot(appsDir, origin), path)
      } catch {
        // A path confinement/decode failure here means `path` cannot be a
        // real file under this origin's code root at all -- not "missing",
        // structurally impossible. Same fail-closed answer either way.
        return undefined
      }
      try {
        return new Uint8Array(await readFile(resolved))
      } catch {
        // ENOENT (never written, or removed since) and any other read
        // failure (permissions, a directory where a file was expected)
        // collapse to the same undefined -- see this method's own doc on
        // storage.ts for why no caller needs to tell them apart.
        return undefined
      }
    },
    listPinnedOrigins: async () => await listOriginsWithRecord(appsDir, 'pin.json', (parsed) => parsePinRecord(parsed)?.origin),
    // What `readPin` notes of a pin in the earlier form, noted here too: the restore reads its pins through this list and no other way.
    listPinned: async () => await listRecords(appsDir, 'pin.json', (parsed, path) => {
      const pin = parsePinRecord(parsed)
      if (pin !== null) noteIfEarlierForm('pin', path, parsed)
      return pin ?? undefined
    }, (pin) => pin.origin),
    readPending: async (origin) => {
      try {
        const parsed = JSON.parse(await readFile(pendingPath(appsDir, origin), 'utf8')) as unknown
        noteIfEarlierForm('pending', pendingPath(appsDir, origin), parsed)
        return parsed
      } catch {
        return undefined
      }
    },
    writePending: async (origin, record) => {
      await whenPinFormatSettled(appsDir)
      await writeOrRemove(appsDir, origin, pendingPath(appsDir, origin), record)
    },
    listPendingOrigins: async () => await listOriginsWithRecord(appsDir, 'pending.json', (parsed) => parsePending(parsed)?.read.canonicalOrigin)
  }
}

/** The folder a profile's apps are pinned in: one folder for each. */
export function appsDirectoryOf (userDataPath: string): string {
  return join(userDataPath, 'apps')
}

/** The storage of the apps a profile pins: one folder for each, below the profile's `apps/`. */
export function nodeLoaderStorage (userDataPath: string): LoaderStorage {
  return nodeLoaderStorageIn(appsDirectoryOf(userDataPath))
}
