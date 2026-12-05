// The copies of the file of saved Account keys that this build set beside it, and the one move the person may ask for. A file this build cannot use is never
// deleted, never written over and, until the person says so, never moved: a copy is kept beside it. README.md's Design notes say why.
import { randomBytes } from 'node:crypto'
import { readFileSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'

/** The most copies a page is told of. */
const MOST_NAMED = 8

/** The one move the person may ask for of a file this build cannot use: the file out of the way, so that it can start again. `copy` is where the file is kept now. */
export type StartAgainResult = { readonly ok: true, readonly copy: string } | { readonly ok: false, readonly reason: 'not-blocked' | 'not-moved' }

const stampOf = (now: number): string => `${String(now)}-${randomBytes(4).toString('hex')}`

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

