// A list of records in a JSON file, read so that nothing in it is lost by a save: the items this build cannot read are kept as the file wrote
// them, a readable item keeps the keys it does not know, and the file keeps its own. The scan of the text and the placement are those of
// `unread-rows.ts`; this is the part the wallet's stores share, over an item that is a list element or a member of an object. A kept item only
// stays: it is never one of the records a store hands out.
import { asWritten, placeKept, rawMembers, rawRows, unknownMembers } from './unread-rows.js'

/** An item of the file: what it parsed to, and the text it was written as when that could be matched to it. */
export interface Written {
  readonly value: unknown
  readonly text: string | undefined
  /** The item is a member of an object: its text is a key, a colon and a value, which is not JSON by itself. */
  readonly member?: true
}

/**
 * An item kept as the file had it. `position` is how many readable items stood before it, and `name` the key it says it has, when it says one.
 * `record` is set on an item this build can read that is kept all the same, because another item has its key and is the one read (`repeat`) or the list is past its limit:
 * it is the one kind of kept item a store may take back, with the record whose key it shares. An item with no `record` is never touched.
 */
export interface Kept {
  readonly text: string
  readonly name: string | undefined
  readonly position: number
  readonly record?: unknown
  readonly repeat?: true
  /** The item is a JSON object, as a record is: told from a stray value (null, a number, a text, a list) that is no record of this build or any. */
  readonly object?: true
}

/** The keys of a readable item that this build does not know, as written, and the item they belong to. */
export interface Carried {
  readonly fingerprint: string
  readonly members: string
}

/** Where the kept items stand among the readable ones, and what else is kept: `order` is the keys of the readable items in file order. */
export interface KeptLayout {
  readonly kept: readonly Kept[]
  readonly order: readonly string[]
  readonly carried: ReadonlyMap<string, Carried>
  /** The members of the file this build does not know, as written, or empty. */
  readonly top: string
}

export const NO_KEPT: KeptLayout = { kept: [], order: [], carried: new Map(), top: '' }

export interface KeptShape<T> {
  /** The item as a record, or undefined when this build cannot read it. */
  readonly read: (value: unknown) => T | undefined
  /** What tells one record from another. Of the items that have one key, one is read and the others are kept as `repeat`s: the first, or the last in a list whose `limit` keeps the last. */
  readonly keyOf: (record: T) => string
  /** The key an item that was not read says it has, so that a record is never written beside it under the same key. */
  readonly nameOf?: (value: unknown) => string | undefined
  /** The keys of an item this build reads and writes. Left out, a readable item keeps no others. */
  readonly known?: ReadonlySet<string>
  /** What tells a record written anew from the one it replaced, so that the keys of the old one do not come back with it. */
  readonly fingerprintOf?: (record: T) => string
  /** The record as this build writes it: a JSON object. */
  readonly write: (record: T) => string
  /** At most `max` records are read; the others, the first or the last in the file, are kept as they are. */
  readonly limit?: { readonly max: number, readonly keep: 'first' | 'last' }
  /** A record this build reads but gives way, for want of room: it is kept as written with its record, as a record past `limit` is. */
  readonly givesWay?: (record: T) => boolean
}

const isObject = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The items of the list `key` of a file that parsed, with the text each was written as. */
export function writtenList (list: readonly unknown[], text: string, key: string): Written[] {
  const texts = rawRows(text, key)
  return list.map((value, index) => ({ value, text: texts?.length === list.length ? texts[index] : undefined }))
}

/** The value of a member of an object as written: `member` is the member's text, a key, a colon and the value. */
export function memberValue (member: string): string {
  let at = 1
  while (at < member.length && member.charAt(at) !== '"') at += member.charAt(at) === '\\' ? 2 : 1
  return member.slice(member.indexOf(':', at) + 1)
}

/**
 * The members of the object `key` of a file that parsed, in the order written, each as a pair of its key and its value. A member repeated keeps its last,
 * as parsing does. Undefined when the file has no such object.
 */
export function writtenMembers (text: string, key: string): Written[] | undefined {
  const members = rawMembers(text)
  const own = members?.findLast((member) => member.key === key)
  const inside = own === undefined ? undefined : rawMembers(memberValue(own.member))
  if (inside === undefined) return undefined
  const last = new Map(inside.map((member, at) => [member.key, at]))
  return inside.flatMap((member, at) => last.get(member.key) !== at ? [] : [{ value: [member.key, JSON.parse(memberValue(member.member)) as unknown], text: member.member, member: true as const }])
}

/** Reads `items` in file order: the records that hold, and the layout the kept items and the unknown keys are written back by. */
export function scanKept<T> (shape: KeptShape<T>, items: readonly Written[], top: string): { readonly records: T[], readonly layout: KeptLayout } {
  const read = new Map<number, T>()
  const repeats = new Map<number, T>()
  const seen = new Set<string>()
  // Of an item that repeats a key, the first wins in a list that keeps the first at its limit and the last in one that keeps the last: the item the limit
  // keeps is the one read, so a record written anew is the one read at the next start.
  const newest = shape.limit?.keep === 'last'
  const visit = items.map((_item, at) => at)
  for (const at of newest ? visit.reverse() : visit) {
    const record = shape.read(items[at]?.value)
    if (record === undefined) continue
    const key = shape.keyOf(record)
    if (seen.has(key)) {
      repeats.set(at, record)
      continue
    }
    seen.add(key)
    read.set(at, record)
  }
  const { limit } = shape
  const found = [...read.keys()].sort((a, b) => a - b)
  const over = limit === undefined ? 0 : Math.max(0, found.length - limit.max)
  const demoted = new Set(limit?.keep === 'last' ? found.slice(0, over) : found.slice(found.length - over))
  if (shape.givesWay !== undefined) for (const [at, record] of read) if (shape.givesWay(record)) demoted.add(at)
  const records: T[] = []
  const indexes: number[] = []
  const kept: Kept[] = []
  items.forEach((item, at) => {
    const record = read.get(at)
    if (record !== undefined && !demoted.has(at)) {
      records.push(record)
      indexes.push(at)
      return
    }
    const readable = repeats.get(at) ?? read.get(at)
    kept.push({
      text: item.member === true && item.text !== undefined ? item.text : asWritten(item.text, item.value),
      name: shape.nameOf?.(item.value),
      position: records.length,
      ...(readable === undefined ? {} : { record: readable }),
      ...(repeats.has(at) ? { repeat: true as const } : {}),
      ...(isObject(item.value) ? { object: true as const } : {})
    })
  })
  const carried = new Map<string, Carried>()
  if (shape.known !== undefined) {
    records.forEach((record, at) => {
      const item = items[indexes[at] ?? -1]
      const members = unknownMembers(item?.value, item?.text, shape.known as ReadonlySet<string>)
      if (members !== '') carried.set(shape.keyOf(record), { fingerprint: shape.fingerprintOf?.(record) ?? '', members })
    })
  }
  return { records, layout: { kept, order: records.map(shape.keyOf), carried, top } }
}

/**
 * The text of each item for `records`, and the layout that text has. A kept item stands after the nearest readable item before it in the file that is
 * still there, or first when none is; a record added since stands after the ones the file held. The keys of a record that this build does not know are
 * written with it for as long as it is the record they came with.
 */
export function composeKept<T> (shape: KeptShape<T>, records: readonly T[], layout: KeptLayout): { readonly parts: string[], readonly layout: KeptLayout } {
  const at = new Map(records.map((record, index) => [shape.keyOf(record), index]))
  const following = placeKept(layout.kept, layout.order, at, records.length)
  const parts: string[] = []
  const kept: Kept[] = []
  const order: string[] = []
  const carried = new Map<string, Carried>()
  const place = (slot: number): void => {
    for (const each of following[slot] ?? []) {
      parts.push(each.text)
      kept.push({ ...each, position: order.length })
    }
  }
  place(0)
  records.forEach((record, index) => {
    const key = shape.keyOf(record)
    const own = layout.carried.get(key)
    const extra = own !== undefined && own.fingerprint === (shape.fingerprintOf?.(record) ?? '') ? own : undefined
    const written = shape.write(record)
    parts.push(extra === undefined ? written : `${written.slice(0, -1)},${extra.members}}`)
    if (extra !== undefined) carried.set(key, extra)
    order.push(key)
    place(index + 1)
  })
  return { parts, layout: { kept, order, carried, top: layout.top } }
}

/** Whether an item kept says it has `name`, whether this build can read it or not: a record is never written beside it under that name. */
export const keepsName = (layout: KeptLayout, name: string): boolean => layout.kept.some((each) => each.name === name)

/** Whether an item this build cannot read says it has `name`: what it holds under that name cannot be told, so nothing is written there. */
export const keepsUnreadable = (layout: KeptLayout, name: string): boolean => layout.kept.some((each) => each.name === name && each.record === undefined)

/** How many of the items kept are readable records that the key of the item read shadows. */
export const countRepeats = (layout: KeptLayout): number => layout.kept.filter((each) => each.repeat === true).length

/** How many of the items kept are readable records that lie past the limit of the list: the ones a record written beside them would count against it. */
export const countPastLimit = (layout: KeptLayout): number => layout.kept.filter((each) => each.record !== undefined && each.repeat !== true).length

/** How many of the items kept are objects this build cannot read as a record: not a stray value, not a repeat, not a record past the limit. */
export const countUnusableObjects = (layout: KeptLayout): number => layout.kept.filter((each) => each.record === undefined && each.object === true).length

/**
 * The layout without the kept items whose record `matches` and, with `named`, without the kept items this build cannot read that say they have a name
 * `named` accepts: a record taken back, or removed, must not come back from the file as a live one at the next start. An item that is no record and
 * says no name is never dropped. `dropped` is how many went.
 */
export function dropKept<T> (layout: KeptLayout, matches: (record: T) => boolean, named?: (name: string) => boolean): { readonly layout: KeptLayout, readonly dropped: number } {
  const goes = (each: Kept): boolean => each.record === undefined ? each.name !== undefined && named?.(each.name) === true : matches(each.record as T)
  const kept = layout.kept.filter((each) => !goes(each))
  return kept.length === layout.kept.length ? { layout, dropped: 0 } : { layout: { ...layout, kept }, dropped: layout.kept.length - kept.length }
}
