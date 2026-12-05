// Where a package keeps what the person set for it that a private session starts with a copy of: small files in this folder of the profile's directory, which `createPrivateDir`
// copies as it copies the settings (`private-session.ts`). Nothing here names a package: a package that wants a preference to hold in a private window writes its file here, and
// only a preference goes in (never a key, an identity, a history or a list of sites the person visited), since a private session carries it away from the profile. The session
// reads its copy and the profile's file is never written from it. A file that cannot be carried (a link, a folder, one over the bound, the folder holding more files than the bound)
// refuses the private window: a session that started without it would read the package's default where the person chose otherwise. Plain Node.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The folder of a profile's directory that holds the packages' preference files. */
export const PACKAGE_PREFERENCES_DIR = 'package-preferences'
/** A preference file is small; a larger one refuses the private window. */
export const MAX_PREFERENCE_BYTES = 64 * 1024
/** The most files the folder may hold. */
export const MAX_PREFERENCE_FILES = 32

/** Where the system has it, a link in place of the file is refused by the open itself; without it (Windows) the check before the open is all there is. */
const NO_FOLLOW: number = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0

/** The private window is not opened: what is said names the bound or the file, never what a file holds. */
const refused = (reason: string): Error => new Error(`a package preference cannot be carried into a private window (${reason}), so the private window is not opened`)

/**
 * Copies the preference files of the profile directory `from` into `into`: each regular file directly in the folder, within the bound on their number and size. A profile with no such
 * folder gives none. Throws, so the private session is refused, when the folder is a link or holds more files than the bound, when an entry is not a regular file or is over the size
 * bound, and when a file cannot be copied. Each file is opened without following a link and checked by the descriptor it was opened as, so a file swapped for a link, or grown, after it was
 * looked at is refused as well.
 */
export function copyPackagePreferences (from: string, into: string): void {
  const source = join(from, PACKAGE_PREFERENCES_DIR)
  let names: string[]
  try {
    if (!lstatSync(source).isDirectory()) throw refused(`${PACKAGE_PREFERENCES_DIR} is not a folder`)
    names = readdirSync(source).sort()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  if (names.length > MAX_PREFERENCE_FILES) throw refused(`more than ${String(MAX_PREFERENCE_FILES)} files in ${PACKAGE_PREFERENCES_DIR}`)
  const target = join(into, PACKAGE_PREFERENCES_DIR)
  for (const name of names) {
    const bytes = readPreference(join(source, name), name)
    mkdirSync(target, { recursive: true, mode: 0o700 })
    writeFileSync(join(target, name), bytes, { flag: 'wx', mode: 0o600 })
  }
}

function readPreference (path: string, name: string): Buffer {
  if (!lstatSync(path).isFile()) throw refused(`${name} is not a regular file`)
  let fd: number
  try {
    fd = openSync(path, constants.O_RDONLY | NO_FOLLOW)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw refused(`${name} is not a regular file`)
    throw error
  }
  try {
    const opened = fstatSync(fd)
    if (!opened.isFile()) throw refused(`${name} is not a regular file`)
    if (opened.size > MAX_PREFERENCE_BYTES) throw refused(`${name} is over ${String(MAX_PREFERENCE_BYTES)} bytes`)
    // One byte past the bound is read, so a file that grew since the check is seen to.
    const buffer = Buffer.alloc(MAX_PREFERENCE_BYTES + 1)
    let length = 0
    while (length < buffer.length) {
      const read = readSync(fd, buffer, length, buffer.length - length, null)
      if (read === 0) break
      length += read
    }
    if (length > MAX_PREFERENCE_BYTES) throw refused(`${name} is over ${String(MAX_PREFERENCE_BYTES)} bytes`)
    return buffer.subarray(0, length)
  } finally {
    closeSync(fd)
  }
}
