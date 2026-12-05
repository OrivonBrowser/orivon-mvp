// Where a package keeps what the person set for it that a private session starts with a copy of: small files in this folder of the profile's directory, which `createPrivateDir`
// copies as it copies the settings (`private-session.ts`). Nothing here names a package: a package's listing names the files it keeps here as preferences (`PacketListing.preferenceFiles`),
// and only those are carried, so a file that is no preference (a key, an identity, a history, a list of sites the person visited) is never copied into a session that carries it away from
// the profile. The session reads its copy and the profile's file is never written from it. A listed file that cannot be carried (a link, a folder, one over the bound) refuses the private
// window: a session that started without it would read the package's default where the person chose otherwise. Plain Node.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, writeSync } from 'node:fs'
import { join } from 'node:path'

/** The folder of a profile's directory that holds the packages' preference files. */
export const PACKAGE_PREFERENCES_DIR = 'package-preferences'
/** A preference file is small; a larger one refuses the private window. */
export const MAX_PREFERENCE_BYTES = 64 * 1024
/** The most files the packages' listings may name. */
export const MAX_PREFERENCE_FILES = 32
/** A listed name is a plain file name: it begins with a letter or a digit and holds no separator, so it can only name a file directly in the folder. */
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/** Where the system has it, a link in place of the file is refused by the open itself; without it (Windows) the check before the open is all there is. */
const NO_FOLLOW: number = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0
/** The open of a pipe swapped in for the file returns at once, to be refused by what it is, instead of waiting for a writer that never comes. Windows has no such flag; there too the descriptor's own check refuses what is not a regular file before anything is read. */
const NO_BLOCK: number = (constants as { O_NONBLOCK?: number }).O_NONBLOCK ?? 0

/** The private window is not opened: what is said names the bound or the file, never what a file holds. */
const refused = (reason: string): Error => new Error(`a package preference cannot be carried into a private window (${reason}), so the private window is not opened`)

/**
 * Copies the files `names` lists out of the preference folder of the profile directory `from` into `into`: each is a regular file directly in the folder, within the bound on size. A name
 * with no file, or a profile with no such folder, gives none. Throws, so the private session is refused, when the folder is a link, when more names are listed than the bound or one is not a plain
 * file name, when a listed entry is not a regular file or is over the size bound, and when a file cannot be copied, or the session already holds the folder to copy into. Two listed names that differ only in case are one file on a disk that does not tell them
 * apart, and are copied once there. Where the system has `O_NOFOLLOW` (Linux and macOS) each file is opened without following a link and checked by the descriptor it was opened as, so a file swapped for a link, or grown, after it was looked at is refused as well; on Windows a link swapped in between the check and the open is followed.
 * The folder copied into is made here once, never over one that exists, but each file is then created by its path, which Node cannot make relative to a directory descriptor: a folder swapped for a link by another
 * process of the user after it is made receives the files that follow, which that process could write there directly.
 */
export function copyPackagePreferences (from: string, into: string, names: readonly string[], log: (line: string) => void = (line) => { console.warn(line) }): void {
  if (names.length > MAX_PREFERENCE_FILES) throw refused(`more than ${String(MAX_PREFERENCE_FILES)} files are listed`)
  for (const name of names) if (!PLAIN_NAME.test(name)) throw refused(`${name} is not a plain file name`)
  const source = join(from, PACKAGE_PREFERENCES_DIR)
  try {
    if (!lstatSync(source).isDirectory()) throw refused(`${PACKAGE_PREFERENCES_DIR} is not a folder`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  const target = join(into, PACKAGE_PREFERENCES_DIR)
  // The files this copy made, by device and inode: on a disk that does not tell `A.json` from `a.json` two listed names are one file, and the second finds the file the first made. Told by the file
  // and not by its name, so a file that was not made here is never taken for one that was.
  const made = new Set<string>()
  let folderMade = false
  let linked = 0
  for (const name of names) {
    const read = readPreference(join(source, name), name)
    if (read === undefined) continue
    const { bytes } = read
    if (read.linked) linked += 1
    // Made once, and not recursively: a session's directory is fresh and holds no such folder, and one that exists (a link to somewhere else included) refuses the window rather than receive the files.
    if (!folderMade) mkdirSync(target, { mode: 0o700 })
    folderMade = true
    const path = join(target, name)
    try {
      made.add(createFile(path, bytes))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !isOneMade(path, made)) throw error
    }
  }
  // A file with a second name (a hard link, which a tool that removes duplicates or keeps backups makes) is copied as any other: its bytes go into the same user's own folder, within the bound, and cross no boundary. Only how many is said, never which.
  if (linked > 0) log(`[private] ${String(linked)} package preference file${linked === 1 ? ' has' : 's have'} another name on this computer (a hard link) and ${linked === 1 ? 'was' : 'were'} copied as ${linked === 1 ? 'it is' : 'they are'}`)
}

/** Creates `path` new, never over a file or through a link, and writes `bytes` into it. Which file it made is returned as its device and inode. */
function createFile (path: string, bytes: Buffer): string {
  const fd = openSync(path, 'wx', 0o600)
  try {
    for (let at = 0; at < bytes.length;) at += writeSync(fd, bytes, at, bytes.length - at)
    return identityOf(fstatSync(fd, { bigint: true }))
  } finally {
    closeSync(fd)
  }
}

/** A file by its device and inode. A file system that gives no inode (zero) gives no identity, so no file is taken for one made here on its account. */
const identityOf = (stat: { readonly dev: bigint, readonly ino: bigint }): string => stat.ino === 0n ? 'none' : `${String(stat.dev)}:${String(stat.ino)}`

/** Whether the file at `path`, which exists, is one this copy made. */
function isOneMade (path: string, made: ReadonlySet<string>): boolean {
  try {
    const found = identityOf(lstatSync(path, { bigint: true }))
    return found !== 'none' && made.has(found)
  } catch {
    return false
  }
}

/** The file's bytes, and whether it has another name, or nothing when there is no such file. */
function readPreference (path: string, name: string): { readonly bytes: Buffer, readonly linked: boolean } | undefined {
  try {
    if (!lstatSync(path).isFile()) throw refused(`${name} is not a regular file`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  let fd: number
  try {
    fd = openSync(path, constants.O_RDONLY | NO_FOLLOW | NO_BLOCK)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ELOOP') throw refused(`${name} is not a regular file`)
    if (code === 'ENOENT') return undefined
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
    return { bytes: buffer.subarray(0, length), linked: opened.nlink > 1 }
  } finally {
    closeSync(fd)
  }
}
