// What the small stores (a set of sites, a map of choices by site) add to `kept-list.ts`: a list nested in a member, a repeat that is dropped
// because a set holds it once, a record that replaces the unread member of the same key, the members of a record this build cannot read,
// what a forget of a key takes out of the file, and how a store tells a report what it keeps.
import { noteProblem } from '../diagnostics/problem-hook.js'
import { composeKept, memberValue } from './kept-list.js'
import type { KeptLayout, KeptShape, Written } from './kept-list.js'
import { isRecord, startsEmpty } from './stored-file.js'
import type { Log, StoredFile, Unusable } from './stored-file.js'
import { rawElements, rawMembers } from './unread-rows.js'

/** The items of a list that is a value in the file, `text` being that list as written. */
export function writtenElements (list: readonly unknown[], text: string | undefined): Written[] {
  const texts = text === undefined || !text.startsWith('[') ? undefined : rawElements(text)
  return list.map((value, index) => ({ value, text: texts?.length === list.length ? texts[index] : undefined }))
}

/** The value of a member of an object in the file, as written: `member` is the text `writtenMembers` gives for it. */
export const valueOfMember = (member: string | undefined): string | undefined => member === undefined ? undefined : memberValue(member)

/** `items` without the ones that read as a record whose key an earlier item has: a set holds a repeat once, so it is not kept as a record of its own. */
export function withoutRepeats<T> (shape: KeptShape<T>, items: readonly Written[]): Written[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const record = shape.read(item.value)
    if (record === undefined) return true
    const key = shape.keyOf(record)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** `composeKept`, except that a kept item that says it has the key of a record now is replaced by it and not written: the record is the answer to what it held. */
export function composeReplacing<T> (shape: KeptShape<T>, records: readonly T[], layout: KeptLayout): ReturnType<typeof composeKept<T>> {
  const keys = new Set(records.map(shape.keyOf))
  return composeKept(shape, records, { ...layout, kept: layout.kept.filter((each) => each.name === undefined || !keys.has(each.name)) })
}

/** The text of a file: its `members` as written, then the members of the file this build does not know (`top`, from `KeptLayout.top`). */
export const fileText = (members: readonly string[], top: string): string => `{${(top === '' ? members : [...members, top]).join(',')}}`

/**
 * The members of the record `text` (as written) that this build does not read, by key and as written: the keys it does not know, and the known keys in
 * `unread`, whose values it cannot read. A key repeated keeps its last member, as parsing does.
 */
export function unreadMembersOf (text: string | undefined, value: unknown, known: ReadonlySet<string>, unread: ReadonlySet<string> = new Set()): Map<string, string> {
  const written = text === undefined ? undefined : rawMembers(text)
  const members = written ?? (isRecord(value) ? Object.entries(value).map(([key, each]) => ({ key, member: `${JSON.stringify(key)}:${JSON.stringify(each)}` })) : [])
  return new Map(members.filter(({ key }) => !known.has(key) || unread.has(key)).map(({ key, member }) => [key, member]))
}

/** `written`, a record as a JSON object, with the members `extras` (joined by commas) added. */
export function withExtras (written: string, extras: string): string {
  if (extras === '') return written
  return written === '{}' ? `{${extras}}` : `${written.slice(0, -1)},${extras}}`
}

/** `log` where every line starts with `[store]`: in place of the prefix `stored-file.ts` gives every file, or before a line the store says itself, so that a line says which store it is about. */
export const prefixed = (log: Log, store: string): Log => (message) => {
  const head = `[${store}]`
  const shared = '[integrations]'
  log(message.startsWith(shared) ? `${head}${message.slice(shared.length)}` : message.startsWith(head) ? message : `${head} ${message}`)
}

/**
 * `layout` after the keys `matches` says were forgotten: the kept items that name such a key go, and so do the keys of a readable record that were carried for it. A kept item that
 * names no key (or none `matches` takes) stays. A forget of a key this build can read takes out everything under that key, whatever this build could read of it.
 */
export function withoutNamed (layout: KeptLayout, matches: (name: string) => boolean): KeptLayout {
  const kept = layout.kept.filter((each) => each.name === undefined || !matches(each.name))
  const carried = new Map([...layout.carried].filter(([key]) => !matches(key)))
  return kept.length === layout.kept.length && carried.size === layout.carried.size ? layout : { ...layout, kept, carried }
}

/** Whether `layout` keeps an item that names a key `matches` takes. */
export const keepsNamed = (layout: KeptLayout, matches: (name: string) => boolean): boolean => layout.kept.some((each) => each.name !== undefined && matches(each.name))

/** What a report says of a store: the part of Orivon it files under (lowercase letters, digits and hyphens) and the words its notes begin with. */
export interface StoreWords {
  readonly area: string
  readonly what: string
}

/** How many entries a store keeps as the file has them: the ones this build cannot read, and the ones it can but that are past the room the store has or repeat an earlier one. */
export interface KeptCounts {
  readonly unread: number
  readonly over: number
}

/** The counts of the items `layout` keeps. */
export const countKept = (layout: KeptLayout): KeptCounts => ({
  unread: layout.kept.filter((each) => each.record === undefined).length,
  over: layout.kept.filter((each) => each.record !== undefined).length
})

export const addCounts = (...counts: readonly KeptCounts[]): KeptCounts => ({ unread: counts.reduce((sum, each) => sum + each.unread, 0), over: counts.reduce((sum, each) => sum + each.over, 0) })

const entries = (count: number): string => count === 1 ? 'entry is' : 'entries are'
const them = (count: number): string => count === 1 ? 'it' : 'them'

/** Why the file could not be used, in words that name no site and no path; the part about the copy follows. */
const WHY: Readonly<Record<Unusable, string>> = {
  'not-json': 'the file is not JSON',
  form: 'the file is of a version or a form this build does not read, which a newer version of Orivon may have written',
  unread: 'the file could not be read, which a restart may mend',
  'too-large': 'the file is too large to read'
}

/**
 * Tells a report what a store found in its file: that the file could not be used as a whole (and whether the store started over it or left it as it is, by
 * `startsEmpty`), and how many of its entries are kept as the file has them. Fixed words and a count: no site, no path. An entry this build cannot read and
 * one it can but that is past the room the store has are told apart.
 */
export function noteStore (store: StoreWords, read: StoredFile | undefined, kept: number | KeptCounts, file: string): void {
  if (read?.kind === 'unreadable') {
    const copy = read.kept ? 'a copy was kept beside it' : 'no copy could be kept'
    noteProblem(startsEmpty(read)
      ? { area: store.area, summary: `${store.what}: ${WHY[read.cause]}; a copy was kept beside it and a new file is started.`, code: 'set-aside', detail: file }
      : { area: store.area, summary: `${store.what}: ${WHY[read.cause]}; ${copy}, and the file is left as it is, so nothing is saved in it.`, code: 'blocked', detail: file })
  }
  const counts = typeof kept === 'number' ? { unread: kept, over: 0 } : kept
  if (counts.unread > 0) {
    noteProblem({
      area: store.area,
      summary: `${store.what}: ${String(counts.unread)} ${entries(counts.unread)} kept as the file has ${them(counts.unread)}, because this build cannot read ${them(counts.unread)}.`,
      code: 'kept-records',
      detail: file
    })
  }
  if (counts.over > 0) {
    noteProblem({
      area: store.area,
      summary: `${store.what}: ${String(counts.over)} ${entries(counts.over)} kept as the file has ${them(counts.over)}, because ${counts.over === 1 ? 'it is' : 'they are'} past the room the store has or ${counts.over === 1 ? 'repeats' : 'repeat'} another.`,
      code: 'kept-over',
      detail: file
    })
  }
}
