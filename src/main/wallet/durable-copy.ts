import { closeSync, constants, copyFileSync, fsyncSync, openSync, readFileSync, unlinkSync } from 'node:fs'

/** Makes a new file `to` from `from`, and throws when `to` exists. */
export type Copier = (from: string, to: string) => void

const exclusively: Copier = (from, to) => { copyFileSync(from, to, constants.COPYFILE_EXCL) }

/**
 * A copy of a file that is on disk, and is the same bytes, before this returns: a copy a later write relies on must not be one that a power cut can leave empty
 * under a name that is already durable. A copy that is not the file is taken away again, and what throws leaves no copy of its own behind.
 */
export function copyDurably (from: string, to: string, copier: Copier = exclusively): void {
  const original = readFileSync(from)
  try {
    copier(from, to)
  } catch (error) {
    // A name that already stands is somebody's copy, and is never taken away.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') removed(to)
    throw error
  }
  try {
    const fd = openSync(to, 'r+')
    try {
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    if (!readFileSync(to).equals(original)) throw new Error('the copy is not the file it was made from')
  } catch (error) {
    removed(to)
    throw error
  }
}

function removed (path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // Nothing was made, or it cannot be taken away; the caller reports the failure.
  }
}
