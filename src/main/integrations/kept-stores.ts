// What the small stores (a set of sites, a map of choices by site) add to `kept-list.ts`: a list nested in a member, a repeat that is dropped
// because a set holds it once, a record that replaces the unread member of the same key, the members of a record this build cannot read,
// what a forget of a key takes out of the file, and how a store tells a report what it keeps.
import { noteProblem } from '../diagnostics/problem-hook.js'
import { composeKept, memberValue } from './kept-list.js'
import type { KeptLayout, KeptShape, Written } from './kept-list.js'
import { isRecord } from './stored-file.js'
import type { Log, StoredFile } from './stored-file.js'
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

const entries = (count: number): string => count === 1 ? 'entry is' : 'entries are'

/**
 * Tells a report what a store found in its file: that the file could not be read as a whole (a copy kept beside it, or nothing written over it),
 * and how many of its entries are kept as the file has them because this build does not read them. Fixed words and a count: no site, no path.
 */
export function noteStore (store: StoreWords, read: StoredFile | undefined, kept: number, file: string): void {
  if (read?.kind === 'unreadable') {
    noteProblem({
      area: store.area,
      summary: read.kept ? `${store.what}: the file could not be read as a whole; a copy was kept beside it and a new one is started.` : `${store.what}: the file could not be read and is left as it is, so nothing is saved in it.`,
      code: read.kept ? 'set-aside' : 'blocked',
      detail: file
    })
  }
  if (kept > 0) {
    noteProblem({
      area: store.area,
      summary: `${store.what}: ${String(kept)} ${entries(kept)} kept as the file has ${kept === 1 ? 'it' : 'them'}, because this build cannot read ${kept === 1 ? 'it' : 'them'}.`,
      code: 'kept-records',
      detail: file
    })
  }
}
