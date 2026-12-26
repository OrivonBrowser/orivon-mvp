// A new version of an app may turn a file into a folder of the same name, or the reverse. What stands in the way is
// removed: the new version's list cannot hold both, so it is a file that version no longer has.

import { lstat, rm } from 'node:fs/promises'
import { dirname, sep } from 'node:path'

/** Clears the way for a file at `target`, a path already confined under `root`. */
export async function makeRoom (root: string, target: string): Promise<void> {
  for (let folder = dirname(target); folder.startsWith(root + sep); folder = dirname(folder)) {
    // ENOTDIR (a file further up) and ENOENT both mean there is nothing of this name to remove.
    const found = await lstat(folder).catch(() => undefined)
    if (found?.isFile() === true) await rm(folder, { force: true })
  }
  if ((await lstat(target).catch(() => undefined))?.isDirectory() === true) await rm(target, { recursive: true, force: true })
}
