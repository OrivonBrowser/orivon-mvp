// The index of the shared libraries (`<root>/index.json`, version 1) as a file: read as untrusted text, written whole. What it holds that this build
// does not understand is kept as the file has it, by the rules `installed.json` and `grants.json` are kept by (`../integrations/unread-rows.ts`): the
// entries it cannot read, the keys of an entry it can read that it does not know, and the members of the file it does not know. A file that is not
// a version-1 index at all is never written over; the store that reads one holds nothing and removes nothing.
import { join } from 'node:path'
import { LIBRARY_ID_PATTERN, SHA256_PATTERN } from '../../libraries/library-ref.js'
import type { UnreadItem } from '../integrations/entry-codec.js'
import { readStoredFile } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { asWritten, itemTexts, placeKept, unknownMembers } from '../integrations/unread-rows.js'
import type { RowExtras } from '../integrations/unread-rows.js'
import type { LibraryRecord } from './library-store.js'

/** The largest module kept. */
export const MAX_LIBRARY_BYTES = 64 * 1024 * 1024
/** The most copies kept; past it a site brings its own and nothing is stored. An entry kept as the file has it counts as a copy. */
export const MAX_LIBRARIES = 256
/** The most sites recorded as using one copy. */
export const MAX_USED_BY = 256
export const INDEX_FILE = 'index.json'
const INDEX_VERSION = 1
const LIST_KEY = 'libraries'
const RECORD_KEYS: ReadonlySet<string> = new Set(['id', 'version', 'sha256', 'bytes', 'firstFetchMs', 'usedBy'])
const FILE_KEYS: ReadonlySet<string> = new Set(['version', LIST_KEY])
const HASH_IN_TEXT = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/gi

/** An entry kept as the file had it. `position` is how many readable entries stood before it. */
export interface KeptEntry {
  readonly text: string
  /** The hashes it writes anywhere in its text, in lower case: the copies it can name. */
  readonly hashes: readonly string[]
  readonly position: number
}

/** Where the kept entries stand among the readable ones, and what else of the file is kept: `order` is the hashes of the readable entries in file order. */
export interface IndexLayout {
  readonly kept: readonly KeptEntry[]
  readonly order: readonly string[]
  readonly extras: ReadonlyMap<string, RowExtras>
  /** The members of the file this build does not know, as written, or empty. */
  readonly top: string
}

export const NO_LAYOUT: IndexLayout = { kept: [], order: [], extras: new Map(), top: '' }

export interface LoadedIndex {
  /** `unreadable`: there is a file and it is not an index this build can use as a whole; `absent`: there is none. */
  readonly state: 'read' | 'absent' | 'unreadable'
  readonly records: LibraryRecord[]
  readonly layout: IndexLayout
}

const isWord = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max

/** Every hash `text` writes, as a word of its own, in lower case. */
export function hashesIn (text: string): Set<string> {
  return new Set((text.match(HASH_IN_TEXT) ?? []).map((hash) => hash.toLowerCase()))
}

export function recordOf (raw: unknown): LibraryRecord | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const row = raw as Partial<Record<keyof LibraryRecord, unknown>>
  const { id, version, sha256, bytes, firstFetchMs, usedBy } = row
  if (!isWord(id, 44) || !isWord(version, 64) || !LIBRARY_ID_PATTERN.test(`${id}@${version}`)) return undefined
  if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) return undefined
  if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 0 || bytes > MAX_LIBRARY_BYTES) return undefined
  if (typeof firstFetchMs !== 'number' || !Number.isFinite(firstFetchMs)) return undefined
  if (!Array.isArray(usedBy) || usedBy.length > MAX_USED_BY || !usedBy.every((origin) => isWord(origin, 2048))) return undefined
  return { id, version, sha256, bytes, firstFetchMs, usedBy: [...new Set(usedBy as string[])] }
}

/** What tells a written entry from the one it replaced: when the copy was first kept. */
const fingerprintOf = (record: LibraryRecord): string => String(record.firstFetchMs)

/** Whether an item of the list can carry a name: an object, a list or a text. A number, true, false or null cannot. */
const canNameACopy = (item: unknown): boolean => typeof item === 'object' ? item !== null : typeof item === 'string'

/**
 * The index `root` holds. An entry that does not hold, or that lies past the copies the store keeps, is kept as the file has it when it can carry a name;
 * an entry that repeats an earlier hash is left out, since its copy is named already. A file that is not an index of this version is `unreadable`,
 * and is copied beside itself.
 */
export function readIndex (root: string, log: Log): LoadedIndex {
  const read = readStoredFile(join(root, INDEX_FILE), INDEX_VERSION, log, { list: LIST_KEY })
  if (read.kind === 'absent') return { state: 'absent', records: [], layout: NO_LAYOUT }
  if (read.kind === 'unreadable') return { state: 'unreadable', records: [], layout: NO_LAYOUT }
  const list = read.file[LIST_KEY] as unknown[]
  const records: LibraryRecord[] = []
  const indexes: number[] = []
  const found: UnreadItem[] = []
  const seen = new Set<string>()
  let left = 0
  for (const [index, item] of list.entries()) {
    const record = recordOf(item)
    if (record !== undefined && seen.has(record.sha256)) left += 1
    else if (record === undefined || records.length >= MAX_LIBRARIES) {
      if (canNameACopy(item)) found.push({ index, position: records.length })
      else left += 1
    } else {
      seen.add(record.sha256)
      records.push(record)
      indexes.push(index)
    }
  }
  const texts = itemTexts(list, read.text, LIST_KEY)
  const kept = found.map(({ index, position }): KeptEntry => {
    const text = asWritten(texts?.[index], list[index])
    return { text, hashes: [...hashesIn(text)], position }
  })
  const extras = new Map<string, RowExtras>()
  records.forEach((record, at) => {
    const index = indexes[at] ?? -1
    const members = unknownMembers(list[index], texts?.[index], RECORD_KEYS)
    if (members !== '') extras.set(record.sha256, { fingerprint: fingerprintOf(record), members })
  })
  if (kept.length > 0) log(`[libraries] index entries this build cannot read, kept as the file has them: ${String(kept.length)}`)
  if (left > 0) log(`[libraries] index entries left out, repeats and numbers: ${String(left)}`)
  return { state: 'read', records, layout: { kept, order: records.map((record) => record.sha256), extras, top: unknownMembers(undefined, read.text, FILE_KEYS) } }
}

/**
 * The text of the index for `records`, and the layout that text has. A kept entry stands after the nearest entry before it in the file that is
 * still there, or first when none is; an entry added since stands after the entries the file held. The keys an entry has that this build does not
 * know are written with it for as long as it is the entry they came with.
 */
export function composeIndex (records: readonly LibraryRecord[], layout: IndexLayout): { readonly text: string, readonly layout: IndexLayout } {
  const at = new Map(records.map((record, index) => [record.sha256, index]))
  const following = placeKept(layout.kept, layout.order, at, records.length)
  const parts: string[] = []
  const kept: KeptEntry[] = []
  const order: string[] = []
  const extras = new Map<string, RowExtras>()
  const place = (slot: number): void => {
    for (const entry of following[slot] ?? []) {
      parts.push(entry.text)
      kept.push({ ...entry, position: order.length })
    }
  }
  place(0)
  records.forEach((record, index) => {
    const own = layout.extras.get(record.sha256)
    const extra = own?.fingerprint === fingerprintOf(record) ? own : undefined
    const written = JSON.stringify(record)
    parts.push(extra === undefined ? written : `${written.slice(0, -1)},${extra.members}}`)
    if (extra !== undefined) extras.set(record.sha256, extra)
    order.push(record.sha256)
    place(index + 1)
  })
  const top = layout.top === '' ? '' : `,${layout.top}`
  return { text: `{"version":${String(INDEX_VERSION)},"${LIST_KEY}":[${parts.join(',')}]${top}}`, layout: { kept, order, extras, top: layout.top } }
}
