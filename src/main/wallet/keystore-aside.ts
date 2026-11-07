// The copies of a keystore file or of the file of saved Account keys that this build set beside it, and the one move the person may ask for. A file this build cannot use is never
// deleted, never written over and, until the person says so, never moved: a copy is kept beside it. README.md's Design notes say why.
import { randomBytes } from 'node:crypto'
import { readFileSync, readdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { copyBeside } from '../integrations/stored-file.js'
import { readKeystore } from './keystore-file.js'

export const KEYSTORE_FILE = 'keystore.json'
/** What a copy of an unusable keystore is called, followed by a time and random digits: a copy of a keystore is a reason this is not a first start. */
export const ASIDE_PREFIX = `${KEYSTORE_FILE}.unreadable-`

/** The most copies a page is told of. */
const MOST_NAMED = 8

/** The one move the person may ask for of a file this build cannot use: the file out of the way, so that it can start again. `copy` is where the file is kept now. */
export type StartAgainResult = { readonly ok: true, readonly copy: string } | { readonly ok: false, readonly reason: 'not-blocked' | 'not-moved' }

const stampOf = (now: number): string => `${String(now)}-${randomBytes(4).toString('hex')}`

/** What the report says of a keystore this build cannot read, by whether a copy of it could be kept. A summary is cut at 200 characters. */
export const unusableReport = (copied: boolean): string => copied
  ? 'The file that holds your wallet accounts is not one this version of Orivon can read. It was left as it is, a copy was kept beside it, and no account is created or imported until it is settled.'
  : 'The file that holds your wallet accounts is not one this version of Orivon can read. It was left as it is, no copy of it could be kept, and no account is created or imported until it is settled.'

/** Whether `name` is a copy a stop cut short, which is no copy (`stored-file.ts`). */
const isPartial = (name: string): boolean => name.endsWith('.partial')

/** The names of the copies standing in `dir` whose names start with `prefix`, oldest first by name. Empty when the folder cannot be read. */
export function copiesBeside (dir: string, prefix: string): readonly string[] {
  try {
    return readdirSync(dir).filter((name) => name.startsWith(prefix) && !isPartial(name)).sort().slice(0, MOST_NAMED)
  } catch {
    return []
  }
}

/** The names of the copies of a keystore standing in `dir`, oldest first by name. Empty when the folder cannot be read. */
export const asideCopies = (dir: string): readonly string[] => copiesBeside(dir, ASIDE_PREFIX)

/** Whether a copy of a keystore stands in `dir`. */
export function hasAside (dir: string): boolean {
  try {
    return readdirSync(dir).some((name) => name.startsWith(ASIDE_PREFIX) && !isPartial(name))
  } catch {
    return false
  }
}

/** Keeps a copy of the keystore at `path` beside it and leaves it where it is; the name of the copy. Throws when none can be made. */
export function keepCopy (path: string, now: number): string {
  return copyBeside(path, ASIDE_PREFIX, stampOf(now))
}

/**
 * Moves the file at `path` out of the way and returns the name it is kept under. When it still holds the bytes of `copy` it takes that copy's place, so one file keeps them;
 * otherwise (the copy is gone, or the file is not the one that was copied, or no copy was made) it is kept under a name of its own made of `prefix`. Throws when it cannot be
 * moved, with the file where it was; a file that is gone throws an `ENOENT` and nothing else does.
 */
function moveAside (path: string, dir: string, copy: string | undefined, prefix: string, now: number): string {
  if (copy !== undefined) {
    const kept = readIfThere(join(dir, copy))
    if (kept?.equals(readFileSync(path)) === true) {
      renameSync(path, join(dir, copy))
      return copy
    }
  }
  const name = `${prefix}${stampOf(now)}`
  renameSync(path, join(dir, name))
  return name
}

/** What setting a file aside came to: it was moved and is kept as `copy`; it reads now or is gone, so nothing was moved and nothing blocks any more; or it could not be moved. */
export type SetAside = { readonly kind: 'moved', readonly copy: string } | { readonly kind: 'usable' } | { readonly kind: 'failed', readonly error: unknown }

/** Moves the file at `path`, which the person asked to set aside, unless `reads` finds it mended (or it is gone) since it was found unusable. `copy` is the copy that was made of it, if any. */
export function setAside (path: string, dir: string, copy: string | undefined, prefix: string, reads: () => boolean, now: number): SetAside {
  if (reads()) return { kind: 'usable' }
  try {
    return { kind: 'moved', copy: moveAside(path, dir, copy, prefix, now) }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { kind: 'usable' } : { kind: 'failed', error }
  }
}

/** The bytes of the file at `path`, or undefined when there is none. Any other failure throws. */
function readIfThere (path: string): Buffer | undefined {
  try {
    return readFileSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** Whether the file at `path` is a keystore this version reads, within `maxBytes`: it was mended since it was set down as unusable. False when it cannot be read. */
export function readsAsKeystore (path: string, maxBytes: number): boolean {
  try {
    return statSync(path).size <= maxBytes && readKeystore(readFileSync(path, 'utf8')) !== undefined
  } catch {
    return false
  }
}
