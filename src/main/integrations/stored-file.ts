// A JSON file of the integrations stores, read as untrusted text: the person can edit it, a crash can cut it, a later
// build can have written a newer version of it. A file that is there but cannot be used is copied beside itself, so
// whatever the person could mend is not lost when the store writes the file again.
import { closeSync, existsSync, fsyncSync, lstatSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
/**
 * What a private window is given in place of a profile's file of keys that could not be copied to it: text that no version reads as keys, so the pins there load blocked.
 * With no file at all the window would learn the first key each Account answers and believe it, which is what the profile's file exists to prevent.
 */
export const ACCOUNT_KEYS_NOT_COPIED = '{"version":0}\n'

/** A file larger than this is neither read nor set aside: nothing the stores keep comes near it. */
export const MAX_FILE_BYTES = 8 * 1024 * 1024
/** How many copies of unusable files may stand beside a file; past it nothing is copied and the store must not write over the file. */
const MAX_COPIES = 64

/**
 * Why a file could not be used as a whole: its bytes are not JSON (`not-json`), they are JSON of a version or a shape this build does not read (`form`), the file could not be
 * read (`unread`), or it is larger than any store's file (`too-large`).
 */
export type Unusable = 'not-json' | 'form' | 'unread' | 'too-large'

/**
 * The files this run found unusable and could not copy, or could not read at all, and that a store of them must therefore leave as they are. Once a file is here it
 * stays: a later read that finds the file fine does not make the run's earlier answers about it any less true, and no store starts empty over it.
 */
const blocked = new Set<string>()

/** Whether `path` was found unusable in this run with no copy kept: nothing may be written to it. A store that does not take `readStoredFile`'s `kept` into account asks this before it writes. */
export const isStoredFileBlocked = (path: string): boolean => blocked.has(path)

/** Every file of this run that is blocked, for a report. */
export const blockedStoredFiles = (): readonly string[] => [...blocked]

/** Records that `path` cannot be copied or read, and tells the problems path of a report once, unless the store tells it in its own words (`ownNote`). */
function block (path: string, ownNote: boolean): void {
  if (blocked.has(path)) return
  blocked.add(path)
  if (ownNote) return
  noteProblem({
    area: 'integration',
    summary: 'A file Orivon keeps in your profile could not be read or copied, so no copy of it was kept. Restart Orivon to try again. If this stays, move the file out of your profile folder.',
    code: 'stored-file-blocked',
    detail: basename(path)
  })
}

export type StoredFile =
  | { readonly kind: 'absent' }
  /** There, but not usable. `kept` says whether a copy was made beside it and read back; without one the store must not write over it. See `startsEmpty` for what a copy allows. */
  | { readonly kind: 'unreadable', readonly kept: boolean, readonly cause: Unusable }
  /** `text` is the file as it was read, for a store that must write back what it could not understand byte for byte. */
  | { readonly kind: 'read', readonly file: Readonly<Record<string, unknown>>, readonly text: string }

/** The text of a file without the byte order mark an editor on Windows puts first: `JSON.parse` refuses it, and a file it starts is a file of this build all the same. */
export const withoutBom = (text: string): string => text.charCodeAt(0) === 0xfeff ? text.slice(1) : text

/**
 * Whether a store may start empty over an unusable file, and write the file anew: only bytes that are not JSON at all, and only once their copy is written and read back.
 * A version or a shape this build does not know, a read error and a file past the size stay as they are: the store answers on the side of doubt and writes nothing over the
 * file, copy or no copy, because what a later build reads from it is not this build's to erase. A store of keys or consent does not even start over bytes that are not JSON.
 */
export const startsEmpty = (read: StoredFile): boolean => read.kind === 'unreadable' && read.kept && read.cause === 'not-json'

/** Whether a store must leave the file as it is, and answer from doubt: it is unusable and `startsEmpty` does not hold. */
export const mustLeave = (read: StoredFile): boolean => read.kind === 'unreadable' && !startsEmpty(read)

export function isRecord (value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The file at `path` as an object whose `version` is `version` (a file that carries none is read with `undefined`). With `list` or `object`, the
 * member of that name must hold a list or an object: a file that does not is not usable, whatever else it says. A file this run could neither read nor copy is
 * blocked (`isStoredFileBlocked`) and noted for a report, unless the store tells a report itself (`ownNote`). Never throws.
 */
export function readStoredFile (path: string, version: number | undefined, log: Log, options: { readonly setAside?: boolean, readonly list?: string, readonly object?: string, readonly ownNote?: boolean } = {}): StoredFile {
  const keep = options.setAside !== false
  let text: string
  try {
    if (statSync(path).size > MAX_FILE_BYTES) {
      log(`[integrations] ${path} is too large to read`)
      if (keep) block(path, options.ownNote === true)
      return { kind: 'unreadable', kept: false, cause: 'too-large' }
    }
    text = withoutBom(readFileSync(path, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'absent' }
    log(`[integrations] ${path} could not be read: ${String(error)}`)
    if (keep) block(path, options.ownNote === true)
    return { kind: 'unreadable', kept: false, cause: 'unread' }
  }
  // A byte order mark in front of the text is part of how some editors save a file, not a failure of it.
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1)
  const unusable = (why: string, cause: Unusable): StoredFile => keep ? setAside(path, why, log, cause, options.ownNote === true) : unkept(path, why, log, cause)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return unusable(`is not usable: ${parseFailure(error)}`, 'not-json')
  }
  if (!isRecord(parsed) || (version !== undefined && parsed.version !== version)) return unusable('is not a file of a version this build reads', 'form')
  if (options.list !== undefined && !Array.isArray(parsed[options.list])) return unusable(`holds no list of ${options.list}`, 'form')
  if (options.object !== undefined && !isRecord(parsed[options.object])) return unusable(`holds no ${options.object} object`, 'form')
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

/**
 * Whether the name `name` beside `path` can be a copy of it that a store made: it is `prefix` and then only what a stamp or a number is made of (a `.bak` the person made is no
 * copy of ours), it is a plain file, not a link, and it is not the file itself under another name (a hard link changes with the file), and it holds exactly `bytes`.
 */
function isCopyHolding (path: string, prefix: string, name: string, bytes: Buffer): boolean {
  if (!isCopyName(name, prefix)) return false
  try {
    const copy = join(dirname(path), name)
    const info = lstatSync(copy)
    const original = statSync(path)
    return info.isFile() && !(info.ino === original.ino && info.dev === original.dev) && holdsBytes(copy, bytes)
  } catch {
    return false
  }
}

const isCopyName = (name: string, prefix: string): boolean => name.startsWith(prefix) && /^[0-9A-Za-z_-]*$/.test(name.slice(prefix.length))

/** Writes `bytes` to a file at `copy` that does not exist yet, flushes it to the disk and reads it back; throws EEXIST when the name is taken, and leaves no copy that does not hold the bytes. */
function writeCopy (copy: string, bytes: Buffer): void {
  const fd = openSync(copy, 'wx', 0o600)
  try {
    writeFileSync(fd, bytes)
    fsyncSync(fd)
  } catch (error) {
    closeSync(fd)
    rmSync(copy, { force: true })
    throw error
  }
  closeSync(fd)
  // The copy is what lets a store start over bytes that are not JSON, so it counts only once it is read back.
  if (!holdsBytes(copy, bytes)) {
    rmSync(copy, { force: true })
    throw new Error('the copy does not hold the bytes of the file')
  }
}

/**
 * Keeps a copy of the file at `path` beside it, named `prefix` and `stamp`, and leaves the file where it is: the one copier of the stores. A file beside it that holds the
 * same bytes is the copy (an earlier start made it), a name that other bytes, a folder or a file that cannot be read stands at is passed over for a numbered one, a copy is
 * written to the disk and read back before it counts, and one that cannot be made throws. Returns the name of the copy.
 */
export function copyBeside (path: string, prefix: string, stamp: string): string {
  if (statSync(path).size > MAX_FILE_BYTES) throw new Error('the file is too large to copy')
  const bytes = readFileSync(path)
  const folder = dirname(path)
  const have = readdirSync(folder).filter((name) => isCopyName(name, prefix))
  const same = have.find((name) => isCopyHolding(path, prefix, name, bytes))
  if (same !== undefined) return same
  if (have.length >= MAX_COPIES) throw new Error('the copies beside it are used up')
  for (let n = 0; n < MAX_COPIES; n += 1) {
    const name = n === 0 ? `${prefix}${stamp}` : `${prefix}${stamp}-${String(n)}`
    try {
      writeCopy(join(folder, name), bytes)
      return name
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('the copies beside it are used up')
}

/** Copies the file at `path` beside itself (`corruptCopiesOf` lists the copies), and says whether the copy was made: a store writes over the file only when it was. */
export function setAside (path: string, why: string, log: Log, cause: Unusable = 'not-json', ownNote = false): StoredFile {
  try {
    copyBeside(path, `${basename(path)}.corrupt`, '')
    log(`[integrations] ${path} ${why}; a copy is kept beside it`)
    return { kind: 'unreadable', kept: true, cause }
  } catch (error) {
    log(`[integrations] ${path} ${why}, and no copy could be kept: ${String(error)}`)
    block(path, ownNote)
    return { kind: 'unreadable', kept: false, cause }
  }
}

function unkept (path: string, why: string, log: Log, cause: Unusable): StoredFile {
  log(`[integrations] ${path} ${why}`)
  return { kind: 'unreadable', kept: false, cause }
}
