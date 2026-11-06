// What the files of the payments share when they keep what this build cannot read: the entries an earlier version kept as text, the words a
// report is given about them, and where a file this build cannot use is set aside. The scan and the placement of the kept items are
// `../integrations/kept-list.ts`.
import { existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { Written } from '../integrations/kept-list.js'
import { rawMembers } from '../integrations/unread-rows.js'

/** A problem a store notes for a report: fixed words that name no path, a code, and what else is known, which reaches the log only. */
export interface StoreProblem {
  readonly summary: string
  readonly code: string
  readonly detail: string
}

/** The text of a file without the byte order mark an editor on Windows puts first: `JSON.parse` refuses it, and a file it starts is a file of this build all the same. */
export const withoutBom = (text: string): string => text.charCodeAt(0) === 0xfeff ? text.slice(1) : text

/** Whether the JSON object `text` writes a member's key more than once: parsing keeps the last, so a save would erase the earlier ones. */
export function repeatsMember (text: string): boolean {
  const members = rawMembers(text)
  return members !== undefined && new Set(members.map((member) => member.key)).size !== members.length
}

/** The value of an object member as written, `member` being its key as written, a colon and the value (`rawMembers` in `../integrations/unread-rows.ts` gives it so). */
export function memberValueText (member: string): string {
  let at = 1
  while (at < member.length && member.charAt(at) !== '"') at += member.charAt(at) === '\\' ? 2 : 1
  return member.slice(member.indexOf(':', at) + 1)
}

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

/** The words a report is given for `count` items of the file named `what` that are kept as the file has them: fixed words and a count, no path, no site. */
export function keptWords (what: string, count: number): string {
  const one = count === 1
  return `${what} holds ${String(count)} ${one ? 'record' : 'records'} this version cannot read; ${one ? 'it is' : 'they are'} kept as written and never acted on.`
}
