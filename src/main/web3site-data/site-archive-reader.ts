// Opening an archive a person chose to import and proving it sound before anything of the site is touched. The archive is
// untrusted: its manifest, every entry name and every size are checked here, and nothing in it is applied (a permission is put
// to the person again by import-site.ts). The format is specified in docs/architecture/site-export-format.md.
import AdmZip from 'adm-zip'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isCapabilityKind } from '../../broker/policy/request-grant.js'
import { MAX_MANIFEST_BYTES, checkArchiveSize, checkZipEntryPath } from '../extensions/unpack-runner.js'
import { INDEX_PATH, isStoragePath } from '../site-storage/site-storage-format.js'
import type { StorageInventory } from '../site-storage/site-storage-format.js'
import type { StorageSource } from '../site-storage/site-storage-runner.js'
import { nameProblem } from './import-folder.js'
import { FILES_PREFIX, MANIFEST_PATH, MAX_EXPORT_BYTES, MAX_EXPORT_ENTRIES, checkEntryName, entryKind, parseSiteExportManifest } from './site-archive.js'
import type { SiteExportManifest } from './site-archive.js'

/** The longest archive file read: the cap on its entries, and room for the headers and for entries that do not compress. */
const MAX_ARCHIVE_FILE_BYTES = MAX_EXPORT_BYTES + 16 * 1024 * 1024

export type ReadFailureReason = 'unreadable' | 'not-export' | 'newer' | 'other-origin' | 'name' | 'damaged'

export type ReadSiteArchive =
  | { readonly ok: true, readonly archive: SiteArchive }
  | { readonly ok: false, readonly reason: ReadFailureReason, /** The other site's address, a file name, or the words of the damage. */ readonly detail: string }

export interface SiteArchive {
  readonly manifest: SiteExportManifest
  /** What the archive holds that this reader does not know: members, permission lists, capabilities and folders. Never applied. */
  readonly notUnderstood: readonly string[]
  readonly files: ReadonlyArray<{ readonly relative: string, readonly size: number }>
  readonly fileBytes: number
  /** The inventory of the archive's browser storage when it holds one, else null. */
  readonly storage: StorageInventory | null
  /** Reads the storage files of the archive; present exactly when `storage` is. */
  readonly storageSource: StorageSource | undefined
  /** Writes every file under `target`, an empty folder, and returns the bytes written. */
  readonly writeFiles: (target: string) => Promise<number>
}

const damaged = (detail: string): ReadSiteArchive => ({ ok: false, reason: 'damaged', detail })

/** Words for a manifest the parser refused, sorted into the refusals a person is told apart. */
function manifestFailure (reason: string): ReadSiteArchive {
  if (/cannot read/.test(reason)) return { ok: false, reason: 'newer', detail: reason }
  if (/not an Orivon site export|names no format|not JSON/.test(reason)) return { ok: false, reason: 'not-export', detail: reason }
  return damaged(reason)
}

type IZipEntry = AdmZip.IZipEntry

const unixModeOf = (entry: IZipEntry): number => entry.header.attr >>> 16

/**
 * Opens `path` and checks it whole: the size of the file, the number of entries, the sizes they declare, every name, the manifest, the
 * origin it names against `origin`, and the browser storage it carries against the manifest. `options.knows` says whether a capability
 * name belongs to this build; one that does not is left out of the manifest and reported. `options.platform` is the system whose file
 * names the archive's must fit (this one by default).
 */
export async function readSiteArchive (path: string, origin: string, options: { readonly knows?: (capability: string) => boolean, readonly platform?: NodeJS.Platform } = {}): Promise<ReadSiteArchive> {
  const knows = options.knows ?? isCapabilityKind
  let length: number
  try {
    length = (await stat(path)).size
  } catch {
    return { ok: false, reason: 'unreadable', detail: 'the file cannot be read' }
  }
  if (length > MAX_ARCHIVE_FILE_BYTES) return damaged('the file is larger than any export')
  let zip: AdmZip
  let entries: IZipEntry[]
  try {
    zip = new AdmZip(path)
    entries = zip.getEntries()
  } catch (error) {
    // The zip library refuses two entries of one name while it reads.
    if (error instanceof Error && error.message.includes('Duplicate entry')) return damaged('an entry appears twice')
    return { ok: false, reason: 'not-export', detail: 'the file is not a zip' }
  }
  if (entries.length > MAX_EXPORT_ENTRIES) return damaged(`it holds more than ${String(MAX_EXPORT_ENTRIES)} entries`)
  const size = checkArchiveSize(entries.map((entry) => ({ size: entry.header.size, compressedSize: entry.header.compressedSize, method: entry.header.method, offset: entry.header.offset })), length)
  if (!size.ok) return damaged(size.reason)

  const seen = new Set<string>()
  const files: Array<{ relative: string, size: number, entry: IZipEntry }> = []
  const storageEntries = new Map<string, IZipEntry>()
  const unknownFolders = new Set<string>()
  let manifestEntry: IZipEntry | undefined
  for (const entry of entries) {
    const name = entry.isDirectory ? entry.entryName.replace(/\/$/, '') : entry.entryName
    const shape = checkEntryName(name)
    if (!shape.ok) return damaged(`${name.slice(0, 80)}: ${shape.reason}`)
    // Entry names are checked against a stand-in folder by the same function that unpacks an extension: one implementation of this idea.
    const safe = checkZipEntryPath('/orivon-import-check', name, unixModeOf(entry))
    if (!safe.ok) return damaged(safe.reason.slice(0, 120))
    if (seen.has(name)) return damaged(`${name.slice(0, 80)} appears twice`)
    seen.add(name)
    if (entry.isDirectory) continue
    const kind = entryKind(name)
    if (kind === 'manifest') manifestEntry = entry
    else if (kind === 'files') {
      const relative = name.slice(FILES_PREFIX.length)
      if (relative === '') return damaged('an entry names no file')
      const bad = relative.split('/').find((segment) => nameProblem(segment, options.platform))
      if (bad !== undefined) return { ok: false, reason: 'name', detail: relative.slice(0, 120) }
      files.push({ relative, size: entry.header.size, entry })
    } else if (kind === 'storage') {
      if (isStoragePath(name)) storageEntries.set(name, entry)
    } else unknownFolders.add(name.split('/')[0] ?? name)
  }

  if (manifestEntry === undefined) return { ok: false, reason: 'not-export', detail: 'it holds no orivon-export.json' }
  if (manifestEntry.header.size > MAX_MANIFEST_BYTES) return damaged('its manifest is too large')
  let manifestText: string
  try {
    const data = manifestEntry.getData()
    if (data.length !== manifestEntry.header.size) return damaged('its manifest is not the size it declares')
    manifestText = data.toString('utf8')
  } catch {
    return damaged('its manifest cannot be read')
  }
  const parsed = parseSiteExportManifest(manifestText, knows)
  if (!parsed.ok) return manifestFailure(parsed.reason)
  const { manifest } = parsed
  if (manifest.origin !== origin) return { ok: false, reason: 'other-origin', detail: manifest.origin }
  if (manifest.files.count !== files.length) return damaged(`the manifest counts ${String(manifest.files.count)} files and the archive holds ${String(files.length)}`)

  const inventory = 'leftOut' in manifest.storage ? null : manifest.storage
  if (inventory !== null && !storageEntries.has(INDEX_PATH)) return damaged('the manifest lists browser storage the archive does not hold')

  const notUnderstood = [...parsed.notUnderstood, ...[...unknownFolders].sort().map((folder) => `folder.${folder.slice(0, 40)}`)]
  const fileBytes = files.reduce((sum, file) => sum + file.size, 0)

  const storageSource: StorageSource | undefined = inventory === null
    ? undefined
    : {
        read: async (storagePath, maxBytes) => {
          if (!isStoragePath(storagePath)) return undefined
          const entry = storageEntries.get(storagePath)
          if (entry === undefined) return undefined
          if (entry.header.size > maxBytes) throw new Error(`${storagePath} is larger than ${String(maxBytes)} bytes`)
          const data = entry.getData()
          if (data.length !== entry.header.size) throw new Error(`${storagePath} is not the size it declares`)
          return await Promise.resolve(data.toString('utf8'))
        }
      }

  return {
    ok: true,
    archive: {
      manifest,
      notUnderstood,
      files: files.map(({ relative, size: bytes }) => ({ relative, size: bytes })),
      fileBytes,
      storage: inventory,
      storageSource,
      writeFiles: async (target) => {
        let written = 0
        for (const file of files) {
          const inside = checkZipEntryPath(target, file.relative, 0)
          if (!inside.ok) throw new Error(inside.reason)
          const data = file.entry.getData()
          if (data.length !== file.size) throw new Error(`${file.relative} is not the size it declares`)
          written += data.length
          if (written > MAX_EXPORT_BYTES) throw new Error('the files are more than an export holds')
          const to = join(target, ...file.relative.split('/'))
          await mkdir(dirname(to), { recursive: true })
          await writeFile(to, data, { flag: 'wx' })
        }
        return written
      }
    }
  }
}
