// Reads a site's files folder and writes an archive: the real file system around site-archive.ts. The whole archive is
// built in memory, so every byte is counted against the cap before it is read.
import AdmZip from 'adm-zip'
import { lstat, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { MAX_EXPORT_FILES, checkWrittenEntry, fileEntryName } from './site-archive.js'

export interface ArchiveEntry {
  readonly name: string
  readonly data: Buffer
}

export interface ReadFiles {
  readonly entries: readonly ArchiveEntry[]
  readonly bytes: number
  /** Files whose name an archive cannot carry, left out. */
  readonly skipped: number
}

export type ReadFilesResult = { readonly ok: true } & ReadFiles | { readonly ok: false, readonly reason: 'too-large' }

interface Found {
  readonly path: string
  readonly relative: string
  readonly size: number
}

/**
 * The regular files under `root`, found without following a link: a symbolic link, a device, a pipe and a socket are left
 * out. Stops as soon as the files found would pass `maxBytes` or `MAX_EXPORT_FILES`. `exclude` is a path never listed.
 */
async function listFiles (root: string, maxBytes: number, exclude: string | undefined): Promise<Found[] | 'too-large'> {
  const found: Found[] = []
  let bytes = 0
  const walk = async (directory: string, prefix: string): Promise<boolean> => {
    let names: string[]
    try {
      names = (await readdir(directory)).sort()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
      throw error
    }
    for (const name of names) {
      const path = join(directory, name)
      if (path === exclude) continue
      const stats = await lstat(path).catch(() => undefined)
      if (stats === undefined) continue
      const relative = `${prefix}${name}`
      if (stats.isDirectory()) {
        if (!await walk(path, `${relative}/`)) return false
      } else if (stats.isFile()) {
        bytes += stats.size
        if (bytes > maxBytes || found.length >= MAX_EXPORT_FILES) return false
        found.push({ path, relative, size: stats.size })
      }
    }
    return true
  }
  return await walk(root, '') ? found : 'too-large'
}

/** Reads every regular file under `root` into memory, within `maxBytes`. A folder that is not there holds no files. */
export async function readSiteFiles (root: string, maxBytes: number, exclude?: string): Promise<ReadFilesResult> {
  const found = await listFiles(root, maxBytes, exclude)
  if (found === 'too-large') return { ok: false, reason: 'too-large' }
  const entries: ArchiveEntry[] = []
  let bytes = 0
  let skipped = 0
  for (const file of found) {
    const name = fileEntryName(file.relative)
    if (!checkWrittenEntry(name).ok) { skipped += 1; continue }
    const data = await readFile(file.path).catch((error: NodeJS.ErrnoException) => {
      // A file that went between the walk and the read is not in the folder any more.
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (data === undefined) continue
    // A file that grew since the walk is counted as it is now.
    bytes += data.length
    if (bytes > maxBytes) return { ok: false, reason: 'too-large' }
    entries.push({ name, data })
  }
  return { ok: true, entries, bytes, skipped }
}

/** Writes the archive of `entries` to `target`, readable by its owner alone as it can hold sign-ins: to a hidden file beside it first, renamed over `target` once whole. */
export async function writeArchive (target: string, entries: readonly ArchiveEntry[]): Promise<void> {
  const zip = new AdmZip()
  for (const entry of entries) zip.addFile(entry.name, entry.data)
  const bytes = await zip.toBufferPromise()
  const partial = join(dirname(target), `.${basename(target)}.partial`)
  try {
    // A file left from before keeps its mode, so it goes first.
    await rm(partial, { force: true })
    await writeFile(partial, bytes, { mode: 0o600, flag: 'wx' })
    await rename(partial, target)
  } catch (error) {
    await rm(partial, { force: true })
    throw error
  }
}
