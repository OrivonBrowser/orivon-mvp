// Reading a folder a person chose to import as a site's files: what is in it, within limits, and copying it. A link, a device,
// a pipe or a socket is never followed or copied. Pure node:fs; the dialog, the question and the swap are elsewhere.
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** The most entries (files and folders) an import reads. */
export const MAX_IMPORT_ENTRIES = 50_000

/** The most bytes of files an import reads. */
export const MAX_IMPORT_BYTES = 1024 * 1024 * 1024

export interface ImportFile {
  /** The path inside the chosen folder, with forward slashes. */
  readonly relative: string
  readonly size: number
}

export interface ImportLimits {
  readonly entries: number
  readonly bytes: number
}

export interface ImportFolder {
  readonly files: readonly ImportFile[]
  /** The folders to make, parents before children, empty ones included. */
  readonly folders: readonly string[]
  readonly bytes: number
}

export type ImportWalk =
  | { readonly ok: true, readonly folder: ImportFolder }
  | { readonly ok: false, readonly reason: 'link' | 'special' | 'name', readonly name: string }
  | { readonly ok: false, readonly reason: 'too-many' | 'too-large' | 'unreadable' }

// The superscript digits are device names too (Microsoft's naming rules), as are the console handles.
const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(\..*)?$/i
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/
const WINDOWS_FORBIDDEN = /[<>:"|?*\\]/

/** Whether `name` (one path segment) is one the host cannot hold or a site could not name through `orivon.fs`. */
export function nameProblem (name: string, platform: NodeJS.Platform = process.platform): boolean {
  if (name === '' || name === '.' || name === '..' || CONTROL.test(name) || name.includes('/')) return true
  if (platform !== 'win32') return false
  return WINDOWS_FORBIDDEN.test(name) || WINDOWS_RESERVED.test(name) || /[. ]$/.test(name)
}

/**
 * Lists the regular files and folders under `root` without following a link. The first thing that cannot be imported stops
 * the walk: a link (symbolic, or a junction), a device, a pipe or a socket, a name the host cannot hold, or more than the limits.
 */
export async function walkImportFolder (root: string, options: { readonly limits?: ImportLimits, readonly platform?: NodeJS.Platform } = {}): Promise<ImportWalk> {
  const limits = options.limits ?? { entries: MAX_IMPORT_ENTRIES, bytes: MAX_IMPORT_BYTES }
  const files: ImportFile[] = []
  const folders: string[] = []
  let bytes = 0
  let failure: ImportWalk | undefined
  const stop = (result: ImportWalk): false => { failure = result; return false }

  const walk = async (directory: string, prefix: string): Promise<boolean> => {
    let names: string[]
    try {
      names = (await readdir(directory)).sort()
    } catch {
      return stop({ ok: false, reason: 'unreadable' })
    }
    for (const name of names) {
      const relative = `${prefix}${name}`
      if (nameProblem(name, options.platform)) return stop({ ok: false, reason: 'name', name: relative })
      const path = join(directory, name)
      const stats = await lstat(path).catch(() => undefined)
      if (stats === undefined) return stop({ ok: false, reason: 'unreadable' })
      if (stats.isSymbolicLink()) return stop({ ok: false, reason: 'link', name: relative })
      if (!stats.isDirectory() && !stats.isFile()) return stop({ ok: false, reason: 'special', name: relative })
      if (files.length + folders.length >= limits.entries) return stop({ ok: false, reason: 'too-many' })
      if (stats.isDirectory()) {
        folders.push(relative)
        if (!await walk(path, `${relative}/`)) return false
      } else {
        bytes += stats.size
        if (bytes > limits.bytes) return stop({ ok: false, reason: 'too-large' })
        files.push({ relative, size: stats.size })
      }
    }
    return true
  }

  if (!await walk(root, '')) return failure ?? { ok: false, reason: 'unreadable' }
  return { ok: true, folder: { files, folders, bytes } }
}

/**
 * Copies what `walkImportFolder` listed from `root` into the empty folder `target`. Every file is looked at again just before
 * it is copied: one that became a link since the walk stops the copy. Returns the bytes copied.
 */
export async function copyImportFolder (root: string, folder: ImportFolder, target: string): Promise<number> {
  for (const relative of folder.folders) await mkdir(join(target, ...relative.split('/')), { recursive: true })
  let bytes = 0
  for (const file of folder.files) {
    const from = join(root, ...file.relative.split('/'))
    const stats = await lstat(from)
    if (!stats.isFile()) throw new Error(`${file.relative} is no longer a plain file`)
    const to = join(target, ...file.relative.split('/'))
    await mkdir(dirname(to), { recursive: true })
    await copyFile(from, to, constants.COPYFILE_EXCL)
    bytes += stats.size
  }
  return bytes
}
