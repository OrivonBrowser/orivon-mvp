// A folder a caller keeps, read for an upload: the paths and sizes of its files, then their bytes, through the same bounds the scan before publishing
// used, so what is uploaded is what was scanned. Anything the archive could not hold, or the browser could not read whole, stops the upload with words
// and names no path: the upload is of the folder, or of nothing. How the folder a site keeps is reached is one seam, `ReadKeptFolder`, and nothing else
// here knows where the folder lives.

import { pathProblem } from '../../../protocols/swarm-node/site-tar.js'
import type { TarFile } from '../../../protocols/swarm-node/site-tar.js'
import { FILE_READ_CONCURRENCY, MAX_FILE_BYTES, MAX_SCAN_DEPTH, MAX_SCAN_FILES, MAX_SCAN_FOLDERS } from '../../../main/publish-scan/limits.js'
import type { PublishCall } from './ports.js'

/** What a read of the folder at a path answers: the entries of a folder (one that has more than were listed says so), or that it could not be read. */
export type KeptFolderAnswer =
  | { readonly ok: true, readonly kind: 'file' | 'folder', readonly entries: readonly { readonly name: string, readonly kind: 'file' | 'folder' | 'other', readonly size: number }[], readonly more: boolean }
  | { readonly ok: false }

export type KeptFileAnswer = { readonly ok: true, readonly bytes: Uint8Array } | { readonly ok: false }

/** How one folder is read: the folder at a path (the root is the empty path) and one file. Paths have no leading slash. */
export interface KeptSource {
  readonly folder: (path: string, signal: AbortSignal) => Promise<KeptFolderAnswer>
  readonly file: (path: string, signal: AbortSignal) => Promise<KeptFileAnswer>
}

/** The folder a site keeps at `address`, as `call.caller` keeps it: how to read it, or the words that say why it cannot be. Never a folder another site keeps. */
export type KeptFolder = { readonly ok: true, readonly source: KeptSource } | { readonly ok: false, readonly words: string }

/** The one seam through which the folder a site keeps is reached. */
export type ReadKeptFolder = (address: string, call: PublishCall) => Promise<KeptFolder>

export const NOT_KEPT_WORDS = 'The Swarm package cannot read the folder this site keeps yet, so nothing was uploaded.'

/** What reads the folder until something that can is handed in: every address is one this package cannot read, in words that say so. */
export const readNoKeptFolder: ReadKeptFolder = async () => ({ ok: false, words: NOT_KEPT_WORDS })

export interface KeptFile { readonly path: string, readonly size: number }

/** Why a folder cannot be uploaded, in fixed words the caller turns into sentences. */
export type KeptWhy = 'not-a-folder' | 'unreadable' | 'path' | 'file-size' | 'count' | 'changed' | 'cancelled'
export type Listed = { readonly ok: true, readonly files: readonly KeptFile[] } | { readonly ok: false, readonly why: KeptWhy }
export type ReadAll = { readonly ok: true, readonly files: readonly TarFile[] } | { readonly ok: false, readonly why: KeptWhy }

/** A name the host can be asked for: no control character, backslash, query or fragment mark, slash or dot segment. */
const ASKABLE = /^[^\x00-\x1f\x7f\\?#/]+$/
const askable = (name: string): boolean => name !== '.' && name !== '..' && ASKABLE.test(name)

export const KEPT_WORDS: Readonly<Record<KeptWhy, string>> = {
  'not-a-folder': 'This content id is a single file. Publishing to Swarm takes a folder with an index.html.',
  unreadable: 'Part of this folder could not be read from this computer, so nothing was uploaded.',
  path: 'This folder holds a file whose name cannot go into an upload, so nothing was uploaded.',
  'file-size': 'This folder holds a file larger than the 4 MB Orivon reads at once for an upload, so nothing was uploaded.',
  count: 'This folder is larger than one upload takes: more files, folders or levels than Orivon reads, so nothing was uploaded.',
  changed: 'A file of this folder was not what it was listed to be, so nothing was uploaded.',
  cancelled: 'The call ended before the folder was read.'
}

/** Every file of the folder, at its path with its size, in path order. */
export async function listKept (source: KeptSource, signal: AbortSignal): Promise<Listed> {
  const files: KeptFile[] = []
  let folders = 0
  const walk = async (path: string, depth: number): Promise<KeptWhy | undefined> => {
    if (signal.aborted) return 'cancelled'
    if (depth > MAX_SCAN_DEPTH || folders >= MAX_SCAN_FOLDERS) return 'count'
    folders += 1
    const answer = await source.folder(path, signal)
    if (signal.aborted) return 'cancelled'
    if (!answer.ok) return 'unreadable'
    if (answer.kind === 'file') return depth === 0 ? 'not-a-folder' : 'unreadable'
    if (answer.more) return 'count'
    const below: string[] = []
    for (const entry of [...answer.entries].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const full = path === '' ? entry.name : `${path}/${entry.name}`
      if (entry.kind === 'other') return 'unreadable'
      if (!askable(entry.name) || pathProblem(full) !== undefined) return 'path'
      if (entry.kind === 'folder') { below.push(full); continue }
      if (entry.size > MAX_FILE_BYTES) return 'file-size'
      if (files.length >= MAX_SCAN_FILES) return 'count'
      files.push({ path: full, size: entry.size })
    }
    for (const next of below) {
      const why = await walk(next, depth + 1)
      if (why !== undefined) return why
    }
    return undefined
  }
  const why = await walk('', 0)
  if (why !== undefined) return { ok: false, why }
  return { ok: true, files: files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0) }
}

/** The bytes of `files`, each checked to be the size it was listed with. */
export async function readKept (source: KeptSource, files: readonly KeptFile[], signal: AbortSignal): Promise<ReadAll> {
  const read: TarFile[] = new Array<TarFile>(files.length)
  let next = 0
  let stopped: KeptWhy | undefined
  const lane = async (): Promise<void> => {
    while (next < files.length && stopped === undefined) {
      const at = next++
      const wanted = files[at] as KeptFile
      if (signal.aborted) { stopped ??= 'cancelled'; return }
      const answer = await source.file(wanted.path, signal)
      if (signal.aborted) { stopped ??= 'cancelled'; return }
      if (!answer.ok) { stopped ??= 'unreadable'; return }
      if (answer.bytes.length !== wanted.size) { stopped ??= 'changed'; return }
      read[at] = { path: wanted.path, bytes: answer.bytes }
    }
  }
  await Promise.all(Array.from({ length: Math.min(FILE_READ_CONCURRENCY, files.length) }, lane))
  return stopped === undefined ? { ok: true, files: read } : { ok: false, why: stopped }
}
