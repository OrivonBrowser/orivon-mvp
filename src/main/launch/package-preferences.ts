// Where a package keeps what the person set for it that a private session starts with a copy of: small files in this folder of the profile's directory, which `createPrivateDir`
// copies as it copies the settings (`private-session.ts`). Nothing here names a package: a package that wants a preference to hold in a private window writes its file here, and
// only a preference goes in (never a key, an identity, a history or a list of sites the person visited), since a private session carries it away from the profile. The session
// reads its copy and the profile's file is never written from it. Plain Node.
import { copyFileSync, lstatSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** The folder of a profile's directory that holds the packages' preference files. */
export const PACKAGE_PREFERENCES_DIR = 'package-preferences'
/** A preference file is small; a larger one is left out. */
export const MAX_PREFERENCE_BYTES = 64 * 1024
/** The most files a session starts with. */
const MAX_PREFERENCE_FILES = 32

/**
 * Copies the preference files of the profile directory `from` into `into`: each regular file directly in the folder, up to the bound on their number and size, and no folder or link.
 * A profile with no such folder gives none. Throws when a file cannot be copied, as the copy of the settings does, so a session never starts with fewer preferences than the profile holds.
 */
export function copyPackagePreferences (from: string, into: string): void {
  const source = join(from, PACKAGE_PREFERENCES_DIR)
  let names: string[]
  try {
    names = readdirSync(source).sort()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  const target = join(into, PACKAGE_PREFERENCES_DIR)
  let copied = 0
  for (const name of names) {
    if (copied >= MAX_PREFERENCE_FILES) break
    const info = lstatSync(join(source, name))
    if (!info.isFile() || info.size > MAX_PREFERENCE_BYTES) continue
    mkdirSync(target, { recursive: true, mode: 0o700 })
    copyFileSync(join(source, name), join(target, name))
    copied += 1
  }
}
