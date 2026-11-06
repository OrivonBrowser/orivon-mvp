// "Start with a new list": a file of the registry that this build cannot use is renamed in its own folder, so the next start finds none and
// begins a new one. Nothing is deleted: the old file keeps its bytes under the new name, and a copy of it stays beside it, the one made when the file was
// found or one made now. A file Orivon cannot copy is not moved: the person moves it by hand.
import { existsSync, readFileSync, readdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { BlockedFile } from './blocked-lists.js'
import { BLOCKED_FILES } from './blocked-lists.js'
import { INTEGRATIONS_DIR, MAX_FILE_BYTES, copyOfUnusable, fsyncFolder, noCopyCause } from './stored-file.js'
import type { NoCopyCause } from './stored-file.js'

export type SetAsideResult =
  | { readonly ok: true, readonly movedTo: string }
  /** No copy of the file could be made, or the one made differs: the file stays where it is and its card offers no new list. */
  | { readonly ok: false, readonly reason: 'no-copy', readonly cause: NoCopyCause, readonly detail: string }
  | { readonly ok: false, readonly reason: 'failed', readonly detail: string }

/** `<name>.set-aside-<time>`, the time as UTC down to the second (`20261106T170000Z`). */
export function setAsideName (file: BlockedFile, at: number): string {
  return `${file}.set-aside-${new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`
}

const noCopy = (file: BlockedFile, cause: NoCopyCause): SetAsideResult => ({ ok: false, reason: 'no-copy', cause, detail: `Orivon has no copy of ${file} that matches it, so it leaves the file where it is.` })

/**
 * Moves the file `file` of the profile folder `userData` to `setAsideName`. The size and the kind of the file are looked at first, and a file past the size
 * read is never read. A copy beside it is made when none holds its bytes (`copyOfUnusable`, written to disk), then read back and compared with the file,
 * and only then is the file renamed, and the folder written to disk. A file that cannot be copied, or changed meanwhile, is left where it is. A name already taken gets a number.
 */
export function setAsideList (userData: string, file: BlockedFile, at: number): SetAsideResult {
  const folder = join(userData, INTEGRATIONS_DIR)
  const path = join(folder, file)
  const cannot = noCopyCause(path)
  if (cannot !== undefined) return noCopy(file, cannot)
  try {
    const bytes = readFileSync(path)
    if (!readFileSync(join(folder, copyOfUnusable(path))).equals(bytes)) return noCopy(file, 'not-written')
  } catch {
    return noCopy(file, noCopyCause(path) ?? 'not-written')
  }
  try {
    const base = setAsideName(file, at)
    let name = base
    for (let n = 2; existsSync(join(folder, name)); n += 1) name = `${base}-${String(n)}`
    renameSync(path, join(folder, name))
    fsyncFolder(folder)
    return { ok: true, movedTo: name }
  } catch (error) {
    return { ok: false, reason: 'failed', detail: `Orivon could not move ${file} (${(error as NodeJS.ErrnoException).code ?? 'an error'}), so it leaves the file where it is.` }
  }
}

/** A file set aside by an earlier start or by this one, and the copy of its bytes that stands beside it. */
export interface SetAsideFile {
  readonly file: BlockedFile
  /** The name it was moved to, in the integrations folder. */
  readonly name: string
  /** The `.corrupt` copy that holds the same bytes, when one stands there. */
  readonly copy?: string
}

/** The time (and the number of a name that was taken) a set-aside name ends in; it sorts as the time does. */
const timeOf = (name: string): string => name.slice(name.indexOf('.set-aside-') + '.set-aside-'.length)

const SET_ASIDE_NAME = /^(installed|grants|builtins)\.json\.set-aside-\d{8}T\d{6}Z(?:-\d+)?$/

/** The most files listed: the newest. Older ones stay in the folder. */
export const MAX_LISTED = 20

function holdsSame (folder: string, one: string, other: string): boolean {
  try {
    const first = statSync(join(folder, one))
    const second = statSync(join(folder, other))
    return first.isFile() && second.isFile() && first.size === second.size && first.size <= MAX_FILE_BYTES && readFileSync(join(folder, one)).equals(readFileSync(join(folder, other)))
  } catch {
    return false
  }
}

/**
 * The files set aside in the profile folder, newest first, each with its copy. `known` keeps the copy found for a name, so a file is compared once per run:
 * a file set aside is not written again. Names only: a folder that cannot be listed lists none.
 */
export function setAsideFilesIn (userData: string, known: Map<string, string | null>): SetAsideFile[] {
  const folder = join(userData, INTEGRATIONS_DIR)
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return []
  }
  const aside = names.filter((name) => SET_ASIDE_NAME.test(name)).sort((a, b) => timeOf(b).localeCompare(timeOf(a)) || b.localeCompare(a)).slice(0, MAX_LISTED)
  return aside.flatMap((name) => {
    const file = BLOCKED_FILES.find((each) => name.startsWith(`${each}.`))
    if (file === undefined) return []
    if (!known.has(name)) known.set(name, names.filter((each) => each === `${file}.corrupt` || each.startsWith(`${file}.corrupt-`)).sort().find((copy) => holdsSame(folder, name, copy)) ?? null)
    const copy = known.get(name)
    return [{ file, name, ...(copy === null || copy === undefined ? {} : { copy }) }]
  })
}
