// "Start with a new list": a file of the registry that this build cannot use is renamed in its own folder, so the next start finds none and
// begins a new one. Nothing is deleted: the old file keeps its bytes under the new name, and a copy of it stays beside it, the one made when the file was
// found or one made now. A file Orivon cannot copy is not moved: the person moves it by hand. The list of installed integrations takes the record of the packages this browser added
// with it: that record is read against the list, so one left behind would say a package was added while the new list holds no row of it, and its names would open to the internet's DNS.
import { existsSync, readFileSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { BlockedFile } from './blocked-lists.js'
import { BLOCKED_FILES } from './blocked-lists.js'
import { INSTALLED_FILE, INTEGRATIONS_DIR, PREINSTALLED_FILE, copyHolding, copyOfUnusable, fsyncFolder, noCopyCause } from './stored-file.js'
import type { NoCopyCause } from './stored-file.js'

/** How many times the record of the packages this browser added was set aside in this run: a record opened before then holds entries the file no longer has, and writes none of them back (`../preinstalled/record.ts`). */
let recordsSetAside = 0
export const recordSetAsideCount = (): number => recordsSetAside

export type SetAsideResult =
  | { readonly ok: true, readonly movedTo: string }
  /** No copy of the file could be made, or the one made differs: the file stays where it is and its card offers no new list. */
  | { readonly ok: false, readonly reason: 'no-copy', readonly cause: NoCopyCause, readonly detail: string }
  | { readonly ok: false, readonly reason: 'failed', readonly detail: string }

/** `<name>.set-aside-<time>`, the time as UTC down to the second (`20261106T170000Z`). */
export function setAsideName (file: string, at: number): string {
  return `${file}.set-aside-${new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`
}

const failed = (file: BlockedFile, why: string): SetAsideResult => ({ ok: false, reason: 'failed', detail: `Orivon could not move ${file} (${why}), so it leaves the file where it is.` })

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
    // The copier reads the file again, so a file that changed since the first read leaves a copy that is good but not of these bytes: nothing is recorded against the file, and a press again can move it.
    if (!readFileSync(join(folder, copyOfUnusable(path))).equals(bytes)) return failed(file, 'it changed while it was copied')
  } catch {
    return noCopy(file, noCopyCause(path) ?? 'not-written')
  }
  // The record goes first: if the list then cannot be moved it stays blocked, which keeps every listed namespace closed, whereas a record left behind with the list gone would not.
  const aside = file === INSTALLED_FILE ? setRecordAside(folder, at) : undefined
  if (aside?.ok === false) return { ok: false, reason: 'failed', detail: `Orivon could not move the record of the packages this browser added (${aside.cause}), so it leaves ${file} where it is.` }
  try {
    const name = freeName(folder, setAsideName(file, at))
    renameSync(path, join(folder, name))
    fsyncFolder(folder)
    return { ok: true, movedTo: name }
  } catch (error) {
    if (aside?.ok === true && aside.name !== undefined) putBack(folder, aside.name)
    return failed(file, (error as NodeJS.ErrnoException).code ?? 'an error')
  }
}

/** `base`, or `base` with the first number after it that no file of `folder` holds. */
function freeName (folder: string, base: string): string {
  let name = base
  for (let n = 2; existsSync(join(folder, name)); n += 1) name = `${base}-${String(n)}`
  return name
}

/** Moves the record of the packages this browser added to its set-aside name, when the folder holds one; its bytes are kept under the new name. */
function setRecordAside (folder: string, at: number): { readonly ok: true, readonly name?: string } | { readonly ok: false, readonly cause: string } {
  const path = join(folder, PREINSTALLED_FILE)
  // Before the file moves, so that no pass that holds the record in memory can write it back in between, or after: from here its writes are refused, which only leaves a package to be tried again.
  recordsSetAside += 1
  if (!existsSync(path)) return { ok: true }
  try {
    const name = freeName(folder, setAsideName(PREINSTALLED_FILE, at))
    renameSync(path, join(folder, name))
    return { ok: true, name }
  } catch (error) {
    return { ok: false, cause: (error as NodeJS.ErrnoException).code ?? 'an error' }
  }
}

/** The record moved back under its own name after the list could not be moved, unless the folder has a file of that name by now. */
function putBack (folder: string, name: string): void {
  try {
    if (!existsSync(join(folder, PREINSTALLED_FILE))) renameSync(join(folder, name), join(folder, PREINSTALLED_FILE))
  } catch {
    // The record stays under its set-aside name: the registry file is still blocked, so every listed namespace stays closed.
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

/**
 * The files set aside in the profile folder, newest first, each with its copy. `known` keeps the copy found for a name, so a file is compared once per run:
 * a file set aside is not written again. The copy is the one `copyHolding` finds. A folder that cannot be listed lists none.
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
    if (!known.has(name)) known.set(name, copyHolding(join(folder, name), `${file}.corrupt`, '') ?? null)
    const copy = known.get(name)
    return [{ file, name, ...(copy === null || copy === undefined ? {} : { copy }) }]
  })
}
