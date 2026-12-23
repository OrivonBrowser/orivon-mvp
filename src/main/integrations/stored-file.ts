// A JSON file of the integrations stores, read as untrusted text: the person can edit it, a crash can cut it, a later
// build can have written a newer version of it. A file that is there but cannot be used is copied beside itself, so
// whatever the person could mend is not lost when the store writes the file again.
import { accessSync, closeSync, constants, fsyncSync, linkSync, lstatSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
/** The names pages find coins under, as the profile's Cryptos declare them (`../wallet/page-doors.ts`): a private session is given the same file, so a page finds the same names there. */
export const PAGE_DOORS_FILE = 'page-doors.json'
export const GRANTS_FILE = 'grants.json'
/** The packages this browser carries that this profile added, which the registry's rows are read against (`../preinstalled/record.ts`): "Start with a new list" sets it aside with `installed.json`. */
export const PREINSTALLED_FILE = 'preinstalled-sites.json'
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

/** Records that a store of its own found `path` neither readable nor copyable, and tells a report itself: a later open of the file in this run leaves it as it is (`isStoredFileBlocked`). */
export const markStoredFileBlocked = (path: string): void => { blocked.add(path) }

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

/** What a stamp is made of, and what is left of a name after `prefix` and no stamp: nothing, or a number (`.corrupt`, `.corrupt-<n>`). */
const STAMP_SUFFIX = /^[0-9A-Za-z_-]*$/
const NUMBER_SUFFIX = /^(?:-[0-9]+)?$/

/** Whether `name` is `prefix`, then only what a stamp is made of, or, when `stamped` is false, nothing or a number, then `ending` (a `.bak` or a `.corrupt-mine` the person made is no copy of ours). */
function fitsCopyName (name: string, prefix: string, stamped: boolean, ending: string): boolean {
  return name.startsWith(prefix) && name.length >= prefix.length + ending.length && name.endsWith(ending) && (stamped ? STAMP_SUFFIX : NUMBER_SUFFIX).test(name.slice(prefix.length, name.length - ending.length))
}

/** The names in the folder of `path` that a copy of it made by `copyBeside` can have. The one place the names are told, so what the copier counts and what is listed cannot differ. */
export function copyNamesBeside (path: string, prefix: string, stamped: boolean, ending = ''): string[] {
  return readdirSync(dirname(path)).filter((name) => fitsCopyName(name, prefix, stamped, ending))
}

/** What a copy is called while it is being written. It has a dot after the stamp, so no name of a copy is one (`fitsCopyName`): a crash leaves nothing that is counted or listed as a copy. */
const PARTIAL = '.partial'

const corruptPrefix = (path: string): string => `${basename(path)}.corrupt`

/** The copies `readStoredFile` made beside `path` of files it could not use, newest first. Only the names it writes are looked for. */
export function corruptCopiesOf (path: string): string[] {
  let names: string[]
  try {
    names = copyNamesBeside(path, corruptPrefix(path), false)
  } catch {
    return []
  }
  const found: Array<{ readonly copy: string, readonly at: number, readonly n: number }> = []
  for (const name of names) {
    const copy = join(dirname(path), name)
    try {
      found.push({ copy, at: statSync(copy).mtimeMs, n: Number(/-(\d+)$/.exec(name)?.[1] ?? 0) })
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
 * Writes the entries of the folder at `dir` to disk, so a new name or a rename in it survives a crash right after. Best effort: Windows cannot open a folder, and
 * some filesystems refuse, and the entry is there already.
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
    // Nothing to undo: only the durability of the entry across a crash in the next moments is lost.
  } finally {
    closeSync(fd)
  }
}

/**
 * Whether the name `name` beside `path` can hold a copy of it before any byte is read: a plain file, not a link, not the file itself under another name (a hard link changes
 * with the file), of `size` bytes. `isCopyHolding` and `noCopyCause` both ask it, so they count the same.
 */
function mayHoldCopy (path: string, name: string, size: number): boolean {
  try {
    const info = lstatSync(join(dirname(path), name))
    const original = statSync(path)
    // A file system that numbers no file (FAT, exFAT, some network shares) reports 0 for all of them, which tells nothing: a link to the file cannot exist there.
    return info.isFile() && !(info.ino !== 0 && info.ino === original.ino && info.dev === original.dev) && info.size === size
  } catch {
    return false
  }
}

/** Whether the name `name` beside `path` is a copy of it that a store made, holding exactly `bytes`. */
const isCopyHolding = (path: string, name: string, bytes: Buffer): boolean => mayHoldCopy(path, name, bytes.length) && holdsBytes(join(dirname(path), name), bytes)

/** Why no copy of a file can be made beside it. `gone` is a file that is not there any more. */
export type NoCopyCause = 'gone' | 'too-large' | 'unreadable' | 'copies-used-up' | 'not-written'

/**
 * Why a copy of the file at `path` cannot be made beside it, without making or reading one; undefined when one can. A file that is gone, past the size read, not a
 * file or not readable, and a folder whose names for copies are all taken by copies of other bytes. A copy that is there and of the same size is not looked into
 * (`mayHoldCopy`): the press that needs it checks the bytes.
 */
export function noCopyCause (path: string): NoCopyCause | undefined {
  let size: number
  try {
    const info = statSync(path)
    if (!info.isFile()) return 'unreadable'
    if (info.size > MAX_FILE_BYTES) return 'too-large'
    accessSync(path, constants.R_OK)
    size = info.size
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'gone' : 'unreadable'
  }
  let names: string[]
  try {
    names = copyNamesBeside(path, corruptPrefix(path), false)
  } catch {
    return 'unreadable'
  }
  if (names.length < MAX_COPIES) return undefined
  return names.some((name) => mayHoldCopy(path, name, size)) ? undefined : 'copies-used-up'
}

const stands = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/**
 * Gives the file `from` the name `to`: a hard link, which refuses a name that stands, or, where the file system has none, a rename onto a name that was free a moment before.
 * Another program that makes `to` in that moment loses its file to the rename, which Node has no way to refuse. Throws EEXIST when `to` stands.
 */
function nameFile (from: string, to: string): void {
  try {
    linkSync(from, to)
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error
  }
  if (stands(to)) throw Object.assign(new Error('the name of the copy is taken'), { code: 'EEXIST' })
  renameSync(from, to)
}

/**
 * Writes `bytes` to a file at `copy` that does not exist yet: under a partial name, flushed and read back, then linked to `copy` and its folder flushed, so `copy` is never
 * there with some of the bytes, whatever stops the write. Throws EEXIST when the name is taken, before anything is written, and leaves no copy that does not hold the bytes. A
 * partial name that stands (an entry `removePartials` could not take away) is as much a taken name as the copy's own.
 */
export function writeCopy (copy: string, bytes: Buffer): void {
  if (stands(copy)) throw Object.assign(new Error('the name of the copy is taken'), { code: 'EEXIST' })
  const partial = `${copy}${PARTIAL}`
  const fd = openSync(partial, 'wx', 0o600)
  try {
    writeFileSync(fd, bytes)
    fsyncSync(fd)
  } catch (error) {
    closeSync(fd)
    rmSync(partial, { force: true })
    throw error
  }
  closeSync(fd)
  try {
    // The copy is what lets a store start over bytes that are not JSON, so it counts only once it is read back.
    if (!holdsBytes(partial, bytes)) throw new Error('the copy does not hold the bytes of the file')
    nameFile(partial, copy)
  } catch (error) {
    rmSync(partial, { force: true })
    throw error
  }
  try {
    rmSync(partial, { force: true })
  } catch {
    // The copy stands; a partial name that cannot be taken away is counted as no copy.
  }
  fsyncFolder(dirname(copy))
}

/** Takes away the partial copies an earlier stop left under the names `copyBeside` would use. */
function removePartials (path: string, prefix: string, stamped: boolean, ending: string): void {
  let present: string[]
  try {
    present = readdirSync(dirname(path))
  } catch {
    return
  }
  for (const name of present) {
    if (!name.endsWith(PARTIAL) || !fitsCopyName(name.slice(0, -PARTIAL.length), prefix, stamped, ending)) continue
    try {
      rmSync(join(dirname(path), name), { force: true })
    } catch {
      // A partial that stays (a folder, a file that cannot be removed) is no copy, and the name it stands at is passed over; the others are still taken away.
    }
  }
}

/**
 * The name of the copy of the file at `path` that stands beside it already under `prefix` (and `stamp`, as `copyBeside` reads the two): a plain file, not a link, not the
 * file itself under another name, holding the same bytes. Undefined when none does, when the file is past the size read, or when the folder cannot be listed. Writes nothing.
 */
export function copyHolding (path: string, prefix: string, stamp: string): string | undefined {
  try {
    if (statSync(path).size > MAX_FILE_BYTES) return undefined
    const bytes = readFileSync(path)
    return copyNamesBeside(path, prefix, stamp !== '').find((name) => isCopyHolding(path, name, bytes))
  } catch {
    return undefined
  }
}

/**
 * Keeps a copy of the file at `path` beside it, named `prefix`, `stamp` and `ending`, and leaves the file where it is: the one copier of the stores. A file beside it that holds the
 * same bytes is the copy (an earlier start made it; `copyHolding`), a name that other bytes, a folder or a file that cannot be read stands at is passed over for a numbered
 * one (`<prefix><stamp>-<n><ending>`), a copy is written under a partial name, to the disk, read back and then given its name, with its folder flushed, so a stop in the middle leaves
 * no copy, and one that cannot be made throws. A file past `maxBytes` (what the stores keep, when left out) is not copied. Returns the name of the copy.
 */
export function copyBeside (path: string, prefix: string, stamp: string, options: { readonly ending?: string, readonly maxBytes?: number } = {}): string {
  const { ending = '', maxBytes = MAX_FILE_BYTES } = options
  if (statSync(path).size > maxBytes) throw new Error('the file is too large to copy')
  const bytes = readFileSync(path)
  const folder = dirname(path)
  const have = copyNamesBeside(path, prefix, stamp !== '', ending)
  const same = have.find((name) => isCopyHolding(path, name, bytes))
  if (same !== undefined) return same
  if (have.length >= MAX_COPIES) throw new Error('the copies beside it are used up')
  removePartials(path, prefix, stamp !== '', ending)
  for (let n = 0; n < MAX_COPIES; n += 1) {
    const name = n === 0 ? `${prefix}${stamp}${ending}` : `${prefix}${stamp}-${String(n)}${ending}`
    try {
      writeCopy(join(folder, name), bytes)
      return name
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('the copies beside it are used up')
}

/**
 * Keeps a copy of the file at `path` beside it under the names `readStoredFile` gives its copies (`<name>.corrupt`, then `<name>.corrupt-<n>`), so `corruptCopiesOf`
 * finds it; a copy of the same bytes that stands there is the copy. Returns the name of the copy, written to disk. Throws when none can be made.
 */
export function copyOfUnusable (path: string): string {
  return copyBeside(path, corruptPrefix(path), '')
}

/** Copies the file at `path` beside itself (`corruptCopiesOf` lists the copies), and says whether the copy was made: a store writes over the file only when it was. */
export function setAside (path: string, why: string, log: Log, cause: Unusable = 'not-json', ownNote = false): StoredFile {
  try {
    copyOfUnusable(path)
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
