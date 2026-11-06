// "Start with a new list": a file of the registry that this build cannot use is renamed in its own folder, so the next start finds none and
// begins a new one. Nothing is deleted: the old file keeps its bytes under the new name, and the copy made when it was found stays beside it.
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { BlockedFile } from './blocked-lists.js'
import { INTEGRATIONS_DIR, corruptCopiesOf } from './stored-file.js'

export type SetAsideResult =
  | { readonly ok: true, readonly movedTo: string }
  | { readonly ok: false, readonly reason: 'no-copy' | 'failed', readonly detail: string }

/** `<name>.set-aside-<time>`, the time as UTC down to the second (`20261106T170000Z`). */
export function setAsideName (file: BlockedFile, at: number): string {
  return `${file}.set-aside-${new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`
}

/**
 * Moves the file `file` of the profile folder `userData` to `setAsideName`. The copy made when the file was found is checked first, byte for byte
 * against the file as it is now: a file that changed since, or whose copy could not be made, is left where it is. A name already taken gets a number.
 */
export function setAsideList (userData: string, file: BlockedFile, at: number): SetAsideResult {
  const path = join(userData, INTEGRATIONS_DIR, file)
  try {
    const bytes = readFileSync(path)
    if (!corruptCopiesOf(path).some((copy) => readFileSync(copy).equals(bytes))) {
      return { ok: false, reason: 'no-copy', detail: `Orivon has no copy of ${file} that matches it, so it leaves the file where it is.` }
    }
    const base = setAsideName(file, at)
    let name = base
    for (let n = 2; existsSync(join(userData, INTEGRATIONS_DIR, name)); n += 1) name = `${base}-${String(n)}`
    renameSync(path, join(userData, INTEGRATIONS_DIR, name))
    return { ok: true, movedTo: name }
  } catch (error) {
    return { ok: false, reason: 'failed', detail: `Orivon could not move ${file} (${(error as NodeJS.ErrnoException).code ?? 'an error'}), so it leaves the file where it is.` }
  }
}
