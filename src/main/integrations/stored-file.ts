// A JSON file of the integrations stores, read as untrusted text: the person can edit it, a crash can cut it, a later
// build can have written a newer version of it. A file that is there but cannot be used is copied beside itself, so
// whatever the person could mend is not lost when the store writes the file again.
import { accessSync, closeSync, constants, copyFileSync, existsSync, fsyncSync, openSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { noteProblem } from '../diagnostics/problem-hook.js'

export type Log = (message: string) => void

/** A problem a store notes for a report: fixed words that name no path, a code, and what else is known, which reaches the log only. */
export interface StoreProblem {
  readonly summary: string
  readonly code: string
  readonly detail: string
}

/** Where the stores keep their files, below the profile folder, and what the files are called. */
export const INTEGRATIONS_DIR = 'integrations'
export const BUILTINS_FILE = 'builtins.json'
export const INSTALLED_FILE = 'installed.json'
export const GRANTS_FILE = 'grants.json'
/** The newest revocation list fetched, and when the fetch last got an answer. */
export const REVOCATIONS_FILE = 'revocations.json'
export const REVOCATIONS_CHECKED_FILE = 'revocations-checked.json'
/** The first public key each installed Account answered, which the wallet keeps in its own folder of the profile (`../wallet/account-key-pins.ts`) and a private session is given a copy of. */
export const WALLET_DIR = 'wallet'
export const ACCOUNT_KEYS_FILE = 'account-keys.json'

/** A file larger than this is neither read nor set aside: nothing the stores keep comes near it. */
export const MAX_FILE_BYTES = 8 * 1024 * 1024
/** How many copies of unusable files may stand beside a file; past it nothing is copied and the store must not write over the file. */
const MAX_COPIES = 64

/**
 * The files this run found unusable and could not copy, or could not read at all, and that a store of them must therefore leave as they are. Once a file is here it
 * stays: a later read that finds the file fine does not make the run's earlier answers about it any less true, and no store starts empty over it.
 */
const blocked = new Set<string>()

/** Whether `path` was found unusable in this run with no copy kept: nothing may be written to it. A store that does not take `readStoredFile`'s `kept` into account asks this before it writes. */
export const isStoredFileBlocked = (path: string): boolean => blocked.has(path)

/** Every file of this run that is blocked, for a report. */
export const blockedStoredFiles = (): readonly string[] => [...blocked]

/** Records that `path` cannot be copied or read, and tells the problems path of a report once. */
function block (path: string): void {
  if (blocked.has(path)) return
  blocked.add(path)
  noteProblem({
    area: 'integration',
    summary: 'A file Orivon keeps in your profile could not be read or copied, so no copy of it was kept. Restart Orivon to try again. If this stays, move the file out of your profile folder.',
    code: 'stored-file-blocked',
    detail: basename(path)
  })
}

export type StoredFile =
  | { readonly kind: 'absent' }
  /** There, but not a file of this version. `kept` says whether a copy was made beside it; without one the store must not write over it. */
  | { readonly kind: 'unreadable', readonly kept: boolean }
  /** `text` is the file as it was read, for a store that must write back what it could not understand byte for byte. */
  | { readonly kind: 'read', readonly file: Readonly<Record<string, unknown>>, readonly text: string }

export function isRecord (value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The file at `path` as an object whose `version` is `version`. With `list`, the member of that name must hold a list: a file that does not is
 * not usable, whatever else it says. Never throws.
 */
export function readStoredFile (path: string, version: number, log: Log, options: { readonly setAside?: boolean, readonly list?: string } = {}): StoredFile {
  const keep = options.setAside !== false
  let text: string
  try {
    if (statSync(path).size > MAX_FILE_BYTES) {
      log(`[integrations] ${path} is too large to read`)
      if (keep) block(path)
      return { kind: 'unreadable', kept: false }
    }
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'absent' }
    log(`[integrations] ${path} could not be read: ${String(error)}`)
    if (keep) block(path)
    return { kind: 'unreadable', kept: false }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    const why = `is not usable: ${parseFailure(error)}`
    return keep ? setAside(path, why, log) : unkept(path, why, log)
  }
  if (!isRecord(parsed) || parsed.version !== version) return keep ? setAside(path, 'is not a file of a version this build reads', log) : unkept(path, 'is not a file of a version this build reads', log)
  if (options.list !== undefined && !Array.isArray(parsed[options.list])) return keep ? setAside(path, `holds no list of ${options.list}`, log) : unkept(path, `holds no list of ${options.list}`, log)
  return { kind: 'read', file: parsed, text }
}

/** What a failed parse says of a file: that it is not JSON, and where. The message of the error quotes the text around the failure, which can be a label or an id. */
function parseFailure (error: unknown): string {
  const at = /position (\d+)/.exec(error instanceof Error ? error.message : '')?.[1]
  return `${error instanceof Error ? error.name : 'not JSON'}${at === undefined ? '' : ` at position ${at}`}`
}

const copyName = (path: string, n: number): string => n === 0 ? `${path}.corrupt` : `${path}.corrupt-${String(n)}`

/** The copies `readStoredFile` made beside `path` of files it could not use, newest first. Only the names it writes are looked for. */
export function corruptCopiesOf (path: string): string[] {
  const found: Array<{ readonly copy: string, readonly at: number, readonly n: number }> = []
  for (let n = 0; n < MAX_COPIES; n += 1) {
    const copy = copyName(path, n)
    if (!existsSync(copy)) continue
    try {
      found.push({ copy, at: statSync(copy).mtimeMs, n })
    } catch {
      // A copy that cannot be looked at is not listed.
    }
  }
  return found.sort((a, b) => b.at - a.at || b.n - a.n).map(({ copy }) => copy)
}

/** Whether the file at `copy` is a file holding exactly `bytes`. A folder, a file that cannot be read and a file of another size are not, and a file of another size is not read. */
function holdsBytes (copy: string, bytes: Buffer): boolean {
  try {
    const info = statSync(copy)
    return info.isFile() && info.size === bytes.length && bytes.equals(readFileSync(copy))
  } catch {
    return false
  }
}

/** Writes the bytes of the file at `path` to disk, so a crash right after cannot leave a copy that is cut or empty. Best effort on a platform that refuses. */
function fsyncFile (path: string): void {
  let fd: number
  try {
    fd = openSync(path, 'r+')
  } catch {
    return
  }
  try {
    fsyncSync(fd)
  } catch {
    // A copy that cannot be flushed is still there and whole; nothing can be done about it.
  } finally {
    closeSync(fd)
  }
}

/**
 * Writes the entries of the folder at `dir` to disk, so a rename in it survives a crash right after. Best effort: Windows cannot open a folder, and
 * some filesystems refuse, and the rename has already happened.
 */
export function fsyncFolder (dir: string): void {
  let fd: number
  try {
    fd = openSync(dir, 'r')
  } catch {
    return
  }
  try {
    fsyncSync(fd)
  } catch {
    // Nothing to undo: the entry is renamed, and only its durability across a crash in the next moments is lost.
  } finally {
    closeSync(fd)
  }
}

/** Why no copy of a file can be made beside it. */
export type NoCopyCause = 'too-large' | 'unreadable' | 'copies-used-up' | 'not-written'

/**
 * Why a copy of the file at `path` cannot be made beside it, without making or reading one; undefined when one can. A file past the size read, a name that is
 * not a file or cannot be read, and a folder whose names for copies are all taken by copies of other bytes. A copy that is there and of the same size is not looked
 * into: the press that needs it checks the bytes.
 */
export function noCopyCause (path: string): NoCopyCause | undefined {
  let size: number
  try {
    const info = statSync(path)
    if (!info.isFile()) return 'unreadable'
    if (info.size > MAX_FILE_BYTES) return 'too-large'
    accessSync(path, constants.R_OK)
    size = info.size
  } catch {
    return 'unreadable'
  }
  const folder = dirname(path)
  let names: string[]
  try {
    names = readdirSync(folder).filter((name) => name.startsWith(`${basename(path)}.corrupt`))
  } catch {
    return 'unreadable'
  }
  if (names.length < MAX_COPIES) return undefined
  return names.some((name) => { try { return statSync(join(folder, name)).size === size } catch { return false } }) ? undefined : 'copies-used-up'
}

/**
 * Keeps a copy of the file at `path` beside it under the names `readStoredFile` gives its copies (`<name>.corrupt`, then `<name>.corrupt-<n>`), so `corruptCopiesOf`
 * finds it; a copy of the same bytes that stands there is the copy. Returns the name of the copy, written to disk. Throws when none can be made.
 */
export function copyOfUnusable (path: string): string {
  return copyBeside(path, `${basename(path)}.corrupt`, '')
}

/**
 * Copies the file to `<name>.corrupt`, or to the first `<name>.corrupt-<n>` that is free: a copy made earlier is never overwritten, a copy of the same bytes is not
 * made twice, and a name that a folder or a file that cannot be read stands at is passed over. Throws when none can be made.
 */
function copyAside (path: string): void {
  const bytes = readFileSync(path)
  for (let n = 0; n < MAX_COPIES; n += 1) {
    const copy = copyName(path, n)
    try {
      copyFileSync(path, copy, constants.COPYFILE_EXCL)
      fsyncFile(copy)
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (holdsBytes(copy, bytes)) return
    }
  }
  throw new Error('the copies beside it are used up')
}

/**
 * Keeps a copy of the file at `path` beside it, named `prefix` and `stamp`, and leaves the file where it is. A file beside it that holds the same bytes is the copy
 * (an earlier start made it), a name that other bytes stand at gets a number, and a copy that cannot be made throws. Returns the name of the copy.
 */
export function copyBeside (path: string, prefix: string, stamp: string): string {
  if (statSync(path).size > MAX_FILE_BYTES) throw new Error('the file is too large to copy')
  const bytes = readFileSync(path)
  const folder = dirname(path)
  const have = readdirSync(folder).filter((name) => name.startsWith(prefix))
  const same = have.find((name) => holdsBytes(join(folder, name), bytes))
  if (same !== undefined) return same
  if (have.length >= MAX_COPIES) throw new Error('the copies beside it are used up')
  for (let n = 0; n < MAX_COPIES; n += 1) {
    const name = n === 0 ? `${prefix}${stamp}` : `${prefix}${stamp}-${String(n)}`
    try {
      copyFileSync(path, join(folder, name), constants.COPYFILE_EXCL)
      fsyncFile(join(folder, name))
      return name
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('the copies beside it are used up')
}

function setAside (path: string, why: string, log: Log): StoredFile {
  try {
    copyAside(path)
    log(`[integrations] ${path} ${why}; a copy is kept beside it`)
    return { kind: 'unreadable', kept: true }
  } catch (error) {
    log(`[integrations] ${path} ${why}, and no copy could be kept: ${String(error)}`)
    block(path)
    return { kind: 'unreadable', kept: false }
  }
}

function unkept (path: string, why: string, log: Log): StoredFile {
  log(`[integrations] ${path} ${why}`)
  return { kind: 'unreadable', kept: false }
}
