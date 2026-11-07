// What the files of the payments share when they keep what this build cannot read: the entries an earlier version kept as text, the words a
// report is given about them, and where a file this build cannot use is set aside. The scan and the placement of the kept items are
// `../integrations/kept-list.ts`.
import { existsSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Written } from '../integrations/kept-list.js'
import { copyBeside, MAX_FILE_BYTES, withoutBom } from '../integrations/stored-file.js'
import { rawMembers, rawRows } from '../integrations/unread-rows.js'

/** A problem a store notes for a report: fixed words that name no path, a code, and what else is known, which reaches the log only. */
export interface StoreProblem {
  readonly summary: string
  readonly code: string
  readonly detail: string
}

export { withoutBom }

/** Whether the JSON object `text` writes a member's key more than once: parsing keeps the last, so a save would erase the earlier ones. */
export function repeatsMember (text: string): boolean {
  const members = rawMembers(text)
  return members !== undefined && new Set(members.map((member) => member.key)).size !== members.length
}

/** Whether the JSON `text` writes a member's key more than once in any object at any depth: parsing keeps the last, so a save would erase the earlier ones. */
export function repeatsAnywhere (text: string): boolean {
  const members = rawMembers(text)
  if (members !== undefined) return new Set(members.map((member) => member.key)).size !== members.length || members.some((member) => repeatsAnywhere(memberValueText(member.member)))
  return (rawRows(`{"x":${text}}`, 'x') ?? []).some(repeatsAnywhere)
}

/** The value of an object member as written, `member` being its key as written, a colon and the value (`rawMembers` in `../integrations/unread-rows.ts` gives it so). */
export function memberValueText (member: string): string {
  let at = 1
  while (at < member.length && member.charAt(at) !== '"') at += member.charAt(at) === '\\' ? 2 : 1
  return member.slice(member.indexOf(':', at) + 1)
}

/** Whether two values parsed from JSON are the same, whatever the order of the members of an object. */
export function sameJson (a: unknown, b: unknown): boolean {
  const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((each, at) => sameJson(each, b[at]))
  if (!object(a) || !object(b)) return a === b
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
}

/** What the person's set-aside of a file this version cannot use answers: the name the copy is kept under, or why nothing was moved. */
export type SetAsideResult =
  | { readonly ok: true, readonly copy: string }
  | { readonly ok: false, readonly reason: 'not-blocked' | 'not-moved' }

/** How many names a file's aside copies may take before nothing more is moved aside and the file is left as it is. */
const MAX_ASIDE = 64

/**
 * The entries a file's `unreadable` list holds, which an earlier version wrote for what it could not read (each cut to a bound). Each becomes an item of the list
 * it stood beside: read when this build can, kept as it stands when not. A list that is not a list yields none, and the file keeps its member as it is.
 */
export function legacyItems (list: unknown): Written[] {
  if (!Array.isArray(list)) return []
  return (list as unknown[]).map((entry): Written => {
    if (typeof entry !== 'string') return { value: entry, text: JSON.stringify(entry) }
    try {
      return { value: JSON.parse(entry) as unknown, text: entry }
    } catch {
      return { value: entry, text: JSON.stringify(entry) }
    }
  })
}

/** Moves `file` of `dir` to the first name `<prefix><stamp>` (then `-1`, `-2`, ...) that is free, so a copy made earlier is never written over. Throws when none can be. */
export function moveAside (dir: string, file: string, prefix: string, stamp: number): string {
  for (let n = 0; n < MAX_ASIDE; n += 1) {
    const name = `${prefix}${String(stamp)}${n === 0 ? '' : `-${String(n)}`}`
    if (existsSync(join(dir, name))) continue
    renameSync(join(dir, file), join(dir, name))
    return name
  }
  throw new Error('the copies set aside beside it are used up')
}

/** What a read of a file of the payments found: nothing there, its text (a byte order mark in front is not part of it), or that it cannot be used at all. */
export type FoundFile =
  | { readonly kind: 'absent' }
  | { readonly kind: 'text', readonly text: string }
  | { readonly kind: 'unusable', readonly code: 'too-large' | 'unreadable', readonly why: string }

/** Reads the file at `path`, unless it is past `maxBytes` (then it is never read into memory). Never throws. */
export function findFile (path: string, maxBytes: number, name: string): FoundFile {
  try {
    if (statSync(path).size > maxBytes) return { kind: 'unusable', code: 'too-large', why: `${name} is too large to read` }
    return { kind: 'text', text: withoutBom(readFileSync(path, 'utf8')) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'absent' }
    return { kind: 'unusable', code: 'unreadable', why: `${name} could not be read: ${(error as Error).message}` }
  }
}

/** Whether `text` is JSON at all, whatever it says. */
export function isJson (text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/**
 * Keeps a copy of the file at `path` beside it, named `prefix` and `stamp`, leaves the file where it is, and reads the copy back: a copy that does not hold the bytes of the file
 * is no copy. Returns the name of the copy; throws when none can be made.
 */
export function copyVerified (path: string, prefix: string, stamp: number): string {
  const name = copyBeside(path, prefix, String(stamp))
  if (!readFileSync(join(dirname(path), name)).equals(readFileSync(path))) throw new Error('the copy does not hold the bytes of the file')
  return name
}

/** `names`, all in `dir`, oldest first by the time each was last written, and by name for the same moment: the last is the latest whatever its name sorts as. */
export function oldestFirst (dir: string, names: readonly string[]): string[] {
  const written = (name: string): number => {
    try {
      return statSync(join(dir, name)).mtimeMs
    } catch {
      return 0
    }
  }
  return names.map((name) => ({ name, at: written(name) })).sort((a, b) => a.at - b.at || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map(({ name }) => name)
}

/** The names, in `dir`, of the copies of a file kept under `prefix`, oldest first (`oldestFirst`). Read from the folder each time it is asked. A copy still being written (`.partial`) is no copy. */
export function asideCopiesOf (dir: string | undefined, prefix: string): string[] {
  if (dir === undefined) return []
  try {
    return oldestFirst(dir, readdirSync(dir).filter((name) => name.startsWith(prefix) && !name.endsWith('.partial')))
  } catch {
    return []
  }
}

/**
 * Moves the file `file` of `dir` out of the way, for the person set it aside. When a copy of the same bytes stands already (`copies`), the file takes its place, so one file
 * keeps them; otherwise it is kept under a name of its own. A file past `MAX_FILE_BYTES`, the most a copy this build makes holds, is not read to ask: it takes a name of its own.
 * Returns the name; throws, with the file where it was, when it cannot be moved.
 */
export function moveAsideKeeping (dir: string, file: string, prefix: string, copies: readonly string[], stamp: number): string {
  const size = statSync(join(dir, file)).size
  if (size <= MAX_FILE_BYTES) {
    const bytes = readFileSync(join(dir, file))
    for (const copy of copies) {
      try {
        if (statSync(join(dir, copy)).size === size && readFileSync(join(dir, copy)).equals(bytes)) {
          renameSync(join(dir, file), join(dir, copy))
          return copy
        }
      } catch {
        // A copy that cannot be read is not the one.
      }
    }
  }
  return moveAside(dir, file, prefix, stamp)
}

/** The words a report is given for `count` items of the file named `what` that are kept as the file has them: fixed words and a count, no path, no site. */
export function keptWords (what: string, count: number): string {
  const one = count === 1
  return `${what} holds ${String(count)} ${one ? 'record' : 'records'} this version cannot read; ${one ? 'it is' : 'they are'} kept as written and never acted on.`
}

/**
 * How to bring a copy back under the name of its file: the file that stands there now holds what this version made since the copy, so it is renamed first and both are kept,
 * never written over, to a name no file there has yet (a second pass must not replace the first). `name` is the file's name, `since` what the file there now holds. `shown` is the
 * name the person sees the file under, when that is not `name`. `listed` is for a file whose copies are listed, named on the payment they concern and read for the refund keys they
 * used (the swaps file): its new name then starts as a copy's does, and the words say the file is listed. The file of payments in progress has no such listing, so its words promise none.
 */
export const putBackWords = (name: string, since: string, options: { readonly shown?: string, readonly listed?: boolean } = {}): string => {
  const { shown = name, listed = false } = options
  const aName = listed ? `a name that starts with ${name}.unreadable- and that no file there has yet` : 'a name that no file there has yet'
  return `rename the ${name} that is there now (it holds ${since}) to ${aName} (such as ${name}.unreadable-mine-2) first, so both are kept${listed ? ' and listed' : ''}, then put the copy back as ${shown} while Orivon is closed, in a version of Orivon that reads it`
}
