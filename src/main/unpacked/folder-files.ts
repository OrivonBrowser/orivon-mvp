// The files of a folder the person loaded as an unpacked integration, read into memory by canonical path, so the install serves them as a site
// (`../shipped-bundle/files-fetch.ts`) and what is installed is a copy taken at one moment, never the live folder. Nothing is followed or guessed:
// a link, a special file, a name no site could serve and a folder past the caps below are refused, in words that name the path.
import { constants } from 'node:fs'
import type { BigIntStats } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_ASSET_BYTES } from '../../broker/policy/bundle-hash.js'
import { MAX_BUNDLE_ENTRIES, canonicalAssetPath } from '../../broker/policy/canonical-path.js'

export type FolderFiles =
  /** Every file the folder holds that is not hidden, by canonical path (leading slash). */
  | { readonly files: ReadonlyMap<string, Uint8Array> }
  /** Why the folder is not loaded, in words for the person who chose it. */
  | { readonly refused: string }

/** The one hidden folder that is part of a site: the manifest lives in it. Anywhere else a name that starts with a dot is left out, as are `.git` and an editor's files. */
const WELL_KNOWN = '.well-known'

/** The most a folder's files may be together: they are held in memory at once, which a site's never are. */
export const MAX_FOLDER_BYTES = 512 * 1024 * 1024

/** Only to build an address from a name: it is never shown, never resolved and never leaves this file. */
const BASE = 'https://folder.invalid'

interface Found {
  readonly segments: readonly string[]
  readonly path: string
  /** What the walk saw, so the read takes that very file. */
  readonly seen: BigIntStats
}

const mebibytes = (bytes: number): string => `${String(bytes / 1024 / 1024)} MiB`
const shown = (segments: readonly string[]): string => segments.join('/')

/**
 * The canonical path of a file, as the address of a request for it would give it: derived from the name as a URL path, which is the only way a page can ask for it.
 * What would end a path or open a stream on one system or another is escaped, never dropped, and a name that still is not a path a site could serve gives null.
 */
function canonicalOf (segments: readonly string[]): string | null {
  const escaped = segments.map((segment) => segment.replace(/[%?#\\]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`))
  return canonicalAssetPath(`${BASE}/${escaped.join('/')}`)
}

function problemWith (segments: readonly string[], error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code
  return `${shown(segments)} could not be read${code === undefined ? '' : ` (${code})`}`
}

/** Lists the files below `dir` in name order, or the first refusal. Links and anything that is neither a file nor a folder are refused wherever they stand outside the hidden names. */
async function walk (dir: string, segments: readonly string[], found: Found[], total: { bytes: number }): Promise<string | undefined> {
  let names: string[]
  try {
    names = (await readdir(dir)).sort()
  } catch (error) {
    return segments.length === 0 ? 'the folder could not be read' : problemWith(segments, error)
  }
  for (const name of names) {
    if (name.startsWith('.') && !(segments.length === 0 && name === WELL_KNOWN)) continue
    const here = [...segments, name]
    const full = join(dir, name)
    let info: BigIntStats
    try {
      info = await lstat(full, { bigint: true })
    } catch (error) {
      return problemWith(here, error)
    }
    if (info.isSymbolicLink()) return `${shown(here)} is a symbolic link, and a link is never followed`
    if (info.isDirectory()) {
      const refused = await walk(full, here, found, total)
      if (refused !== undefined) return refused
      continue
    }
    if (!info.isFile()) return `${shown(here)} is neither a file nor a folder`
    if (found.length >= MAX_BUNDLE_ENTRIES) return `the folder holds more than ${String(MAX_BUNDLE_ENTRIES)} files`
    if (info.size > BigInt(MAX_ASSET_BYTES)) return `${shown(here)} is larger than ${mebibytes(MAX_ASSET_BYTES)}`
    total.bytes += Number(info.size)
    if (total.bytes > MAX_FOLDER_BYTES) return `the files of the folder are larger than ${mebibytes(MAX_FOLDER_BYTES)} together`
    found.push({ segments: here, path: full, seen: info })
  }
  return undefined
}

/**
 * The bytes of the file the walk saw at `path`, never more than it saw. Throws for any other file standing there now, reached by a link or not,
 * and for one whose size changed: another program may write to the folder while it is read.
 */
export async function readUnchanged (path: string, seen: BigIntStats): Promise<Uint8Array> {
  // Windows has neither flag, and gives a file another `dev` by path than by handle: the file id below still tells one file from another there.
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const now = await handle.stat({ bigint: true })
    if (!now.isFile() || now.ino !== seen.ino || (process.platform !== 'win32' && now.dev !== seen.dev) || now.size !== seen.size) throw new Error('the file changed while the folder was read')
    const bytes = new Uint8Array(Number(seen.size))
    let at = 0
    while (at < bytes.length) {
      const { bytesRead } = await handle.read(bytes, at, bytes.length - at, at)
      if (bytesRead === 0) throw new Error('the file changed while the folder was read')
      at += bytesRead
    }
    return bytes
  } finally {
    await handle.close()
  }
}

/** The files of the folder at `realPath` (already resolved by the caller, so a link above it is the caller's to have followed), or the reason it is refused. */
export async function readFolderFiles (realPath: string): Promise<FolderFiles> {
  try {
    const root = await lstat(realPath)
    if (root.isSymbolicLink()) return { refused: 'the folder is a symbolic link, and a link is never followed' }
    if (!root.isDirectory()) return { refused: 'that is not a folder' }
  } catch (error) {
    return { refused: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'the folder is not there' : 'the folder could not be read' }
  }
  const found: Found[] = []
  const refused = await walk(realPath, [], found, { bytes: 0 })
  if (refused !== undefined) return { refused }
  const files = new Map<string, Uint8Array>()
  for (const { segments, path, seen } of found) {
    const canonical = canonicalOf(segments)
    if (canonical === null) return { refused: `${shown(segments)} has a name no site could serve` }
    try {
      files.set(canonical, await readUnchanged(path, seen))
    } catch (error) {
      return { refused: problemWith(segments, error) }
    }
  }
  return { files }
}
