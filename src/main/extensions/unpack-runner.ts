// Materializes an extension's loaded copy on disk, from a `.zip`/unpacked-
// `.crx` archive OR an unpacked folder, under `<userData>/extensions/` --
// I/O (`-runner.ts`, src/main/README.md's suffix rule), called by
// install-runner.ts. checkZipEntryPath below is the pure half: every path
// decision an untrusted zip entry can influence, factored out so it is
// unit-testable without touching a real filesystem.

import AdmZip from 'adm-zip'
import { cpSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep as pathSep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { parseManifestJson } from './manifest-json.js'

/** Generous for any real extension, bounded so a zip bomb's entry count or
 * uncompressed size is refused before a single byte of it is written. */
export const MAX_UNPACK_ENTRIES = 10_000
export const MAX_UNPACK_BYTES = 1024 * 1024 * 1024
/** Total declared size over the archive's own length. Real extensions sit
 * near 5:1; a bomb's total is orders of magnitude over its download. */
export const MAX_UNPACK_RATIO = 100
/** Deflate cannot exceed about 1032:1 per entry, so a header claiming more
 * is lying about its size. */
export const MAX_ENTRY_RATIO = 1100
/** A manifest.json is read into memory to find the install target, before
 * the archive's other checks have run. */
export const MAX_MANIFEST_BYTES = 1024 * 1024

const METHOD_STORED = 0

const S_IFMT = 0xF000
const S_IFLNK = 0xA000

export type ZipEntryCheck =
  | { readonly ok: true }
  | { readonly ok: false, readonly reason: string }

/**
 * Pure. Is `entryName` safe to write under `targetDir`? Refuses an absolute
 * path (POSIX or a Windows drive letter -- this codebase runs on both), a
 * `..` path segment, an entry a manifest never has: a bare CVE-2018-1002204-
 * class zip-slip, though `adm-zip` 0.6.1 already carries its own fix
 * (`node_modules/adm-zip/util/utils.js`'s own header). This is Orivon's own
 * layer on top, in the shape `docs/development/code-guidelines.md` wants
 * for every path decision: inspectable and independently testable, not
 * trusted to a dependency alone. `unixMode` is the entry's Unix file mode
 * (`zipEntry.header.attr >>> 16` -- adm-zip stores the external file
 * attributes in the high 16 bits for a Unix-made archive); a symlink entry
 * is refused outright, since Orivon never wants one inside an extension's
 * loaded folder.
 */
export function checkZipEntryPath (targetDir: string, entryName: string, unixMode: number): ZipEntryCheck {
  if ((unixMode & S_IFMT) === S_IFLNK) return { ok: false, reason: `${entryName}: symlink entries are refused` }
  if (entryName.length === 0) return { ok: false, reason: 'empty entry name' }
  if (entryName.startsWith('/') || /^[a-zA-Z]:/.test(entryName)) {
    return { ok: false, reason: `${entryName}: absolute path` }
  }
  // A zip entry name is always forward-slash separated (APPNOTE.TXT
  // 4.4.17.1), regardless of the platform that reads it -- split on '/'
  // explicitly rather than node:path's platform-dependent segmenter.
  if (entryName.split('/').includes('..')) return { ok: false, reason: `${entryName}: ".." path segment` }

  const resolvedTarget = resolve(targetDir)
  const resolvedEntry = resolve(resolvedTarget, entryName)
  if (resolvedEntry !== resolvedTarget && !resolvedEntry.startsWith(resolvedTarget + pathSep)) {
    return { ok: false, reason: `${entryName}: resolves outside the target directory` }
  }
  return { ok: true }
}

export interface ArchiveEntrySize {
  readonly size: number
  readonly compressedSize: number
  /** The entry's compression method; 0 is stored. */
  readonly method?: number
  /** Where the entry's local header starts in the archive. */
  readonly offset?: number
}

/**
 * Pure. Are the sizes an archive declares plausible and bounded? Bounds: the
 * absolute total, the total against the archive's own length (catches many
 * entries sharing one deflate stream, whose per-entry ratios look honest),
 * each entry's own ratio (catches a header that lies), and the shape of the
 * archive itself: the extractor writes a stored entry's compressed bytes
 * whatever size its central header declares, and an entry's local header can
 * be named by several central entries. So the larger of the two sizes counts
 * toward the total, a stored entry must declare one size, and no two
 * entries with data may share a local header.
 */
export function checkArchiveSize (entries: ReadonlyArray<ArchiveEntrySize>, archiveLength: number): ZipEntryCheck {
  let total = 0
  const offsets = new Set<number>()
  for (const entry of entries) {
    total += Math.max(entry.size, entry.compressedSize)
    if (total > MAX_UNPACK_BYTES) {
      return { ok: false, reason: `archive's uncompressed size exceeds the ${String(MAX_UNPACK_BYTES)}-byte cap` }
    }
    if (entry.method === METHOD_STORED && entry.size !== entry.compressedSize) {
      return { ok: false, reason: 'a stored entry declares a size other than the bytes it holds' }
    }
    if (entry.compressedSize > 0 && entry.offset !== undefined) {
      if (offsets.has(entry.offset)) return { ok: false, reason: 'two entries share one local header' }
      offsets.add(entry.offset)
    }
    if (entry.size === 0) continue
    if (entry.compressedSize <= 0 || entry.size / entry.compressedSize > MAX_ENTRY_RATIO) {
      return { ok: false, reason: 'an entry declares a compression ratio no archive can reach' }
    }
  }
  if (total > MAX_UNPACK_RATIO * Math.max(archiveLength, 1)) {
    return { ok: false, reason: `archive's uncompressed size is over ${String(MAX_UNPACK_RATIO)} times its own length` }
  }
  return { ok: true }
}

export interface UnpackedZip {
  readonly path: string
}

/**
 * Extracts `zipBytes` into `targetDir`, which must not already exist.
 * Every entry is checked with checkZipEntryPath before anything is written
 * -- refusing entry 9,000 after entries 1-8,999 already landed on disk
 * would leave a half-written folder behind, so the whole archive is
 * validated first, then written to `<targetDir>.tmp-<random>` and renamed
 * into place, the same write-then-rename shape
 * `src/broker/adapters/atomic-write.ts`'s `writeFileAtomic` uses for
 * the identical reason: a reader (the extensions subsystem, on the next
 * boot) must only ever see the old state or the new one, never a partial
 * write caught mid-extraction by a crash.
 */
export function unpackZip (zipBytes: Buffer, targetDir: string): UnpackedZip {
  const zip = new AdmZip(zipBytes)
  const entries = zip.getEntries()
  if (entries.length > MAX_UNPACK_ENTRIES) {
    throw new Error(`archive has ${String(entries.length)} entries, over the ${String(MAX_UNPACK_ENTRIES)} cap`)
  }
  const sizeCheck = checkArchiveSize(
    entries.map((entry) => ({ size: entry.header.size, compressedSize: entry.header.compressedSize, method: entry.header.method, offset: entry.header.offset })),
    zipBytes.length
  )
  if (!sizeCheck.ok) throw new Error(sizeCheck.reason)
  for (const entry of entries) {
    const unixMode = entry.header.attr >>> 16
    const check = checkZipEntryPath(targetDir, entry.entryName, unixMode)
    if (!check.ok) throw new Error(`refused zip entry: ${check.reason}`)
  }

  mkdirSync(dirname(targetDir), { recursive: true })
  const tmpDir = `${targetDir}.tmp-${randomBytes(6).toString('hex')}`
  mkdirSync(tmpDir, { recursive: true })
  try {
    // Re-validated by adm-zip's own extraction too (util/utils.js's
    // sanitize/assertPathSafe) -- belt and suspenders, not redundant: that
    // check runs against the real filesystem (an existing symlink at the
    // target) and this one runs against the archive's own declared shape.
    zip.extractAllTo(tmpDir, true)
    renameSync(tmpDir, targetDir)
  } catch (error) {
    rmSync(tmpDir, { recursive: true, force: true })
    throw error
  }
  return { path: targetDir }
}

/** True when `raw` is a plain object, never an array or `null` --
 * `manifest.json`'s own top-level shape, whichever way it was read
 * (straight off disk, or out of an archive's own bytes below). */
export function readManifestObject (raw: unknown, context: string): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${context}: manifest.json is not an object`)
  }
  return raw as Record<string, unknown>
}

/** `manifest.json`'s bytes read straight out of a zip archive, without
 * extracting anything else to disk -- install-runner.ts's `.crx`/`.zip`
 * paths both need to read the manifest BEFORE they know the final
 * `<slot>/<version>/` target directory `unpackZip` writes to. */
export function peekManifest (archive: Buffer): Record<string, unknown> {
  const zip = new AdmZip(archive)
  const entry = zip.getEntry('manifest.json')
  if (entry === null) throw new Error('archive has no manifest.json')
  const { size, compressedSize } = entry.header
  if (size > MAX_MANIFEST_BYTES) throw new Error(`archive's manifest.json is over the ${String(MAX_MANIFEST_BYTES)}-byte cap`)
  if (size > 0 && (compressedSize <= 0 || size / compressedSize > MAX_ENTRY_RATIO)) {
    throw new Error("archive's manifest.json declares a compression ratio no archive can reach")
  }
  return readManifestObject(parseManifestJson(entry.getData().toString('utf8'), "archive's manifest.json"), 'archive')
}

const LOCALE_MESSAGES = /^_locales\/[^/]+\/messages\.json$/

/** Every language's `messages.json` in the archive, each as message name (lower case) to text; one that is too big or does not parse is left out. */
export function peekLocaleCatalogs (archive: Buffer): ReadonlyArray<ReadonlyMap<string, string>> {
  const catalogs: Array<ReadonlyMap<string, string>> = []
  for (const entry of new AdmZip(archive).getEntries()) {
    const { size, compressedSize } = entry.header
    if (!LOCALE_MESSAGES.test(entry.entryName) || size > MAX_MANIFEST_BYTES || size / Math.max(compressedSize, 1) > MAX_ENTRY_RATIO) continue
    try {
      const parsed = readManifestObject(parseManifestJson(entry.getData().toString('utf8'), entry.entryName), entry.entryName)
      catalogs.push(new Map(Object.entries(parsed).flatMap(([key, value]) => {
        const message = (value as { message?: unknown } | null)?.message
        return typeof message === 'string' ? [[key.toLowerCase(), message] as const] : []
      })))
    } catch {
      continue
    }
  }
  return catalogs
}

/** A manifest value that is a reference into the extension's own message catalogue (`__MSG_extName__`), which only its pages resolve. */
export const isMessageReference = (value: string): boolean => /^__MSG_[A-Za-z0-9_@]+__$/.test(value)

/**
 * The words a message reference stands for, read from `_locales/<default_locale>/messages.json` of `archive` under the caps
 * `peekManifest` applies; the reference itself when the catalogue cannot give them. Nothing else of the archive is read.
 */
export function peekMessage (archive: Buffer, rawManifest: Record<string, unknown>, reference: string): string {
  if (!isMessageReference(reference)) return reference
  const locale = rawManifest['default_locale']
  if (typeof locale !== 'string' || !/^[A-Za-z0-9_-]+$/.test(locale)) return reference
  try {
    const entry = new AdmZip(archive).getEntry(`_locales/${locale}/messages.json`)
    if (entry === null) return reference
    const { size, compressedSize } = entry.header
    if (size > MAX_MANIFEST_BYTES || (size > 0 && (compressedSize <= 0 || size / compressedSize > MAX_ENTRY_RATIO))) return reference
    const catalogue: unknown = JSON.parse(entry.getData().toString('utf8'))
    if (typeof catalogue !== 'object' || catalogue === null) return reference
    const wanted = reference.slice('__MSG_'.length, -2).toLowerCase()
    for (const [key, value] of Object.entries(catalogue)) {
      if (key.toLowerCase() !== wanted || typeof value !== 'object' || value === null) continue
      const message: unknown = (value as Record<string, unknown>)['message']
      if (typeof message === 'string' && message.trim() !== '') return message
    }
  } catch {
    return reference
  }
  return reference
}

export function writeManifestOver (dir: string, manifestJson: string): void {
  writeFileSync(join(dir, 'manifest.json'), manifestJson)
}

/**
 * Refuses `dir` (recursively) if any entry is a symlink, or is neither a
 * regular file nor a directory -- `cpSync`'s own `recursive` copy follows a
 * symlink wherever it points, including outside `dir` entirely, and
 * Electron's `loadExtension` follows one just as happily once the copy
 * lands under `chrome-extension://<id>/`; unlike this file's own
 * `checkZipEntryPath`, which only ever sees the archive's own declared
 * entries, this walks the real filesystem, so a symlink planted by
 * something else that ran before this install started is refused too.
 * Every entry is checked before anything is copied, matching
 * `checkZipEntryPath`'s own error shape.
 */
function assertNoSymlinks (dir: string): void {
  for (const name of readdirSync(dir)) {
    const entryPath = join(dir, name)
    const stat = lstatSync(entryPath)
    if (stat.isSymbolicLink()) throw new Error(`refused unpacked entry: ${entryPath}: symlink entries are refused`)
    if (stat.isDirectory()) {
      assertNoSymlinks(entryPath)
    } else if (!stat.isFile()) {
      throw new Error(`refused unpacked entry: ${entryPath}: not a regular file or directory`)
    }
  }
}

/** Writes `sourceDir`'s contents to `targetDir`, tmp-directory-then-rename
 * like `unpackZip` above: a copy that dies partway must never leave
 * `targetDir` half-written for the next boot to load. `manifestJson`
 * replaces whatever `manifest.json` the source folder had.
 * `assertNoSymlinks` runs before any byte is copied, the same validate-
 * everything-first-then-write order `unpackZip` uses. */
export function writeFolderCopy (sourceDir: string, targetDir: string, manifestJson: string): void {
  assertNoSymlinks(sourceDir)
  mkdirSync(dirname(targetDir), { recursive: true })
  const tmpDir = `${targetDir}.tmp-${randomBytes(6).toString('hex')}`
  try {
    cpSync(sourceDir, tmpDir, { recursive: true })
    assertNoSymlinks(tmpDir) // the source can change between the check above and the copy
    writeManifestOver(tmpDir, manifestJson)
    renameSync(tmpDir, targetDir)
  } catch (error) {
    rmSync(tmpDir, { recursive: true, force: true })
    throw error
  }
}
