// Finds a declared program on this computer and judges it before it is started: it must be a native executable (by its first bytes, never its
// name), it must be the person's or root's with nobody else able to change it or the folders above it (where the system reports owners:
// README.md says what Windows leaves unchecked). Each refusal is a fixed code; none names a path.
import { accessSync, closeSync, constants, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { dirname, posix, sep, win32 } from 'node:path'
import { HEADER_BYTES, NATIVE_FORMAT, formatOf } from './executable-format.js'

export type ProgramRefusalCode = 'not-found' | 'not-native' | 'not-runnable' | 'not-yours' | 'writable-by-others' | 'web-folder' | 'refused-here'

export interface FoundProgram {
  /** The place it was found, the link and not the file it leads to: what is judged again at each start. */
  readonly link: string
  /** The file the link leads to now. */
  readonly real: string
}

export type FindResult = { readonly ok: true, readonly program: FoundProgram } | { readonly ok: false, readonly code: ProgramRefusalCode }

export interface FinderDeps {
  readonly platform: NodeJS.Platform
  readonly env: NodeJS.ProcessEnv
  readonly home: string
  /** The user the program is to belong to besides root; this process's own user when not given. A test seam: nothing outside a test gives it. */
  readonly uid?: number
  /** The ids that stand for root; `[0]` when not given. A test seam: a test run in a user namespace sees root's files as owned by an id that namespace does not map. */
  readonly rootUids?: readonly number[]
  /** The folders a website can put a file into (Orivon's own data, the downloads folder): nothing inside one is ever started. */
  readonly webFolders?: readonly string[]
}

/** A folder as a declaration writes it: `~/` is the person's home folder. */
export function expandHome (folder: string, home: string, platform: NodeJS.Platform): string {
  if (!folder.startsWith('~/')) return folder
  return (platform === 'win32' ? win32 : posix).join(home, folder.slice(2))
}

/** A Windows folder on a named drive. */
const ON_A_DRIVE = /^[A-Za-z]:[\\/]/
/** A Windows network share; the person's own search path may name one. */
const A_SHARE = /^[\\/]{2}[^\\/?.]/

/** Whether a link on this computer leads to a file on another one. */
export function leadsToShare (link: string, real: string): boolean {
  return real.startsWith('\\\\') && !link.startsWith('\\\\')
}

/**
 * The places a declared `file` is looked for, best first: the declaration's own folders, then every folder of the search path. On Windows a
 * declared folder is under the person's home or on a named drive: a Unix folder would be read on the root of the current drive, where any
 * account can make it, and a share would run another computer's file. A search-path entry with no drive is dropped for the first reason.
 */
export function placesOf (file: string, places: readonly string[], deps: Pick<FinderDeps, 'platform' | 'env' | 'home'>): string[] {
  const windows = deps.platform === 'win32'
  const path = windows ? win32 : posix
  const name = windows && !file.toLowerCase().endsWith('.exe') ? `${file}.exe` : file
  const searched = (windows ? deps.env['Path'] ?? deps.env['PATH'] : deps.env['PATH']) ?? ''
  const declared = windows ? places.filter((folder) => folder.startsWith('~/') || ON_A_DRIVE.test(folder)) : places
  const fromPath = searched.split(windows ? ';' : ':')
  const folders = [...declared.map((folder) => expandHome(folder, deps.home, deps.platform)), ...(windows ? fromPath.filter((folder) => ON_A_DRIVE.test(folder) || A_SHARE.test(folder)) : fromPath)]
  return folders.filter((folder) => folder !== '' && path.isAbsolute(folder)).map((folder) => path.join(folder, name))
}

export interface FileFacts {
  readonly uid: number
  readonly mode: number
}

const GROUP_OR_OTHER_WRITE = 0o022
const OTHER_WRITE = 0o002
const STICKY = 0o1000

/**
 * Why others could change a program, or undefined when only `owners` (the person and root) can. The file must be theirs and not writable by its
 * group or anyone; each folder above it must be theirs and may be writable by its group (the administrators' folders of a package manager are) but
 * not by anyone, unless it is sticky, where a user cannot replace what another owns. Whose it is is said first.
 */
export function changeableByOthers (file: FileFacts, folders: readonly FileFacts[], owners: readonly number[]): 'not-yours' | 'writable-by-others' | undefined {
  const theirs = (facts: FileFacts): boolean => owners.includes(facts.uid)
  if (!theirs(file) || !folders.every(theirs)) return 'not-yours'
  if ((file.mode & GROUP_OR_OTHER_WRITE) !== 0) return 'writable-by-others'
  if (folders.some((folder) => (folder.mode & OTHER_WRITE) !== 0 && (folder.mode & STICKY) === 0)) return 'writable-by-others'
  return undefined
}

/** The facts about every folder from the one that holds `file` up to the root of the file system. */
function foldersAbove (file: string): FileFacts[] {
  const facts: FileFacts[] = []
  for (let folder = dirname(file); ; folder = dirname(folder)) {
    const { uid, mode } = statSync(folder)
    facts.push({ uid, mode })
    if (dirname(folder) === folder) return facts
  }
}

function headOf (path: string): Uint8Array | undefined {
  let fd: number | undefined
  try {
    fd = openSync(path, 'r')
    const head = Buffer.alloc(HEADER_BYTES)
    return head.subarray(0, readSync(fd, head, 0, HEADER_BYTES, 0))
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** The path as the system itself spells it, or as written when it cannot say. On Windows this spells out a short name (`DOWNLO~1`), which `realpathSync` keeps. */
function spelledOut (path: string): string {
  try { return realpathSync.native(path) } catch { return path }
}

/** Whether `file` is inside one of `folders`. macOS and Windows usually keep one file under either letter case. */
export function isInside (file: string, folders: readonly string[], platform: NodeJS.Platform, spell: (path: string) => string = spelledOut): boolean {
  const fold = platform === 'linux' ? (path: string): string => path : (path: string): string => path.toLowerCase()
  const real = fold(spell(file))
  return folders.some((folder) => {
    const above = spell(folder)
    return real.startsWith(fold(above.endsWith(sep) ? above : above + sep))
  })
}

type Inspection = { readonly ok: true, readonly real: string } | { readonly ok: false, readonly code: ProgramRefusalCode }

/**
 * What a file is, after every link is followed: a regular file whose first bytes are this system's native format, that only the person (or root)
 * may change, in folders that only they may change (`changeableByOthers`). Windows reports no owner and no access list to Node, so the file is
 * judged by its header there.
 */
function inspect (path: string, platform: NodeJS.Platform, owners: readonly number[] | undefined, webFolders: readonly string[]): Inspection {
  let real: string
  let file: FileFacts
  try {
    real = realpathSync(path)
    const stat = statSync(real)
    if (!stat.isFile()) return { ok: false, code: 'not-native' }
    file = { uid: stat.uid, mode: stat.mode }
  } catch {
    return { ok: false, code: 'not-found' }
  }
  if (platform === 'win32' && leadsToShare(path, real)) return { ok: false, code: 'not-runnable' }
  if (isInside(real, webFolders, platform)) return { ok: false, code: 'web-folder' }
  const head = headOf(real)
  if (head === undefined) return { ok: false, code: 'not-runnable' }
  const format = formatOf(head)
  if (format === undefined || format !== NATIVE_FORMAT[platform]) return { ok: false, code: 'not-native' }
  if (platform !== 'win32') {
    if (owners === undefined) return { ok: false, code: 'not-runnable' }
    try {
      const others = changeableByOthers(file, foldersAbove(real), owners)
      if (others !== undefined) return { ok: false, code: others }
      accessSync(real, constants.X_OK)
    } catch {
      return { ok: false, code: 'not-runnable' }
    }
  }
  return { ok: true, real }
}

/** The order a refusal is reported in when no place passed: the furthest a place got. */
const FURTHEST: readonly ProgramRefusalCode[] = ['web-folder', 'not-yours', 'writable-by-others', 'not-runnable', 'not-native', 'not-found']

/** The first place whose program passes every check, or the refusal of the place that got furthest. Read from the disk at every call: nothing is kept. */
export function findProgram (file: string, places: readonly string[], deps: FinderDeps): FindResult {
  const person = deps.uid ?? process.getuid?.()
  const owners = person === undefined ? undefined : [person, ...(deps.rootUids ?? [0])]
  let worst: ProgramRefusalCode = 'not-found'
  for (const link of placesOf(file, places, deps)) {
    const checked = inspect(link, deps.platform, owners, deps.webFolders ?? [])
    if (checked.ok) return { ok: true, program: { link, real: checked.real } }
    if (FURTHEST.indexOf(checked.code) < FURTHEST.indexOf(worst)) worst = checked.code
  }
  return { ok: false, code: worst }
}
