// The copies of a keystore file this build set beside it, and the one move the person may ask for. A keystore this build cannot use is never deleted,
// never written over and, until the person says so, never moved: a copy is kept beside it. README.md's Design notes say why.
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

const stampOf = (now: number): string => `${String(now)}-${randomBytes(4).toString('hex')}`

/** The names of the copies of a keystore standing in `dir`, oldest first by name. Empty when the folder cannot be read. */
export function asideCopies (dir: string): readonly string[] {
  try {
    return readdirSync(dir).filter((name) => name.startsWith(ASIDE_PREFIX)).sort().slice(0, MOST_NAMED)
  } catch {
    return []
  }
}

/** Whether a copy of a keystore stands in `dir`. */
export function hasAside (dir: string): boolean {
  try {
    return readdirSync(dir).some((name) => name.startsWith(ASIDE_PREFIX))
  } catch {
    return false
  }
}

/** Keeps a copy of the keystore at `path` beside it and leaves it where it is; the name of the copy. Throws when none can be made. */
export function keepCopy (path: string, now: number): string {
  return copyBeside(path, ASIDE_PREFIX, stampOf(now))
}

/**
 * Moves the keystore at `path` out of the way and returns the name it is kept under. When it still holds the bytes of `copy` it takes that copy's place, so one file
 * keeps them; otherwise it is kept under a name of its own. Throws when it cannot be moved, with the file where it was.
 */
export function moveAside (path: string, dir: string, copy: string | undefined, now: number): string {
  if (copy !== undefined) {
    const kept = readFileSync(join(dir, copy))
    if (kept.equals(readFileSync(path))) {
      renameSync(path, join(dir, copy))
      return copy
    }
  }
  const name = `${ASIDE_PREFIX}${stampOf(now)}`
  renameSync(path, join(dir, name))
  return name
}

/** Whether the file at `path` is a keystore this version reads, within `maxBytes`: it was mended since it was set down as unusable. False when it cannot be read. */
export function readsAsKeystore (path: string, maxBytes: number): boolean {
  try {
    return statSync(path).size <= maxBytes && readKeystore(readFileSync(path, 'utf8')) !== undefined
  } catch {
    return false
  }
}
