// The index of the shared libraries (`<root>/index.json`, version 1) as a file: read as untrusted text, written whole. What it holds that this build
// does not understand is kept as the file has it by `../integrations/kept-list.ts`, as the wallet's stores keep theirs: the entries it cannot read
// (a repeat of a hash and what lies past the copies the store keeps among them), the keys of an entry it can read that it does not know, the members of
// the file it does not know, and the elements of `inherited` it does not read. A file that is not a version-1 index at all is never written over; the
// store that reads one holds nothing and removes nothing. `inherited` is the copies that lay beside a fresh index when it was first written, which no
// sweep removes.
import { join } from 'node:path'
import { LIBRARY_ID_PATTERN, SHA256_PATTERN } from '../../integrations/library-ref.js'
import { NO_KEPT, composeKept, scanKept, writtenList } from '../integrations/kept-list.js'
import type { Kept, KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { readStoredFile } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import type { LibraryRecord } from './library-store.js'

/** The largest module kept. */
export const MAX_LIBRARY_BYTES = 64 * 1024 * 1024
/** The most copies kept; past it a site brings its own and nothing is stored. Only an entry this build reads counts. */
export const MAX_LIBRARIES = 256
/** The most sites recorded as using one copy. */
export const MAX_USED_BY = 256
export const INDEX_FILE = 'index.json'
const INDEX_VERSION = 1
const LIST_KEY = 'libraries'
const INHERITED_KEY = 'inherited'
const RECORD_KEYS: ReadonlySet<string> = new Set(['id', 'version', 'sha256', 'bytes', 'firstFetchMs', 'usedBy'])

export interface LoadedIndex {
  /** `unreadable`: there is a file and it is not an index this build can use as a whole; `absent`: there is none. */
  readonly state: 'read' | 'absent' | 'unreadable'
  readonly records: LibraryRecord[]
  readonly layout: KeptLayout
  /** The copies that lay beside the index when it was first written, which no sweep removes: the elements this build reads. */
  readonly inherited: readonly string[]
  /** The elements of `inherited` as the file has them: those this build does not read stay as written. */
  readonly inheritedLayout: KeptLayout
  /** The size of the file as read. */
  readonly bytes: number
}

const isWord = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max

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

const shape: KeptShape<LibraryRecord> = {
  read: recordOf,
  keyOf: (record) => record.sha256,
  known: RECORD_KEYS,
  write: (record) => JSON.stringify(record),
  limit: { max: MAX_LIBRARIES, keep: 'first' }
}

const inheritedShape: KeptShape<string> = {
  read: (value) => typeof value === 'string' && SHA256_PATTERN.test(value) ? value : undefined,
  keyOf: (hash) => hash,
  write: (hash) => JSON.stringify(hash)
}

const NOTHING: Omit<LoadedIndex, 'state'> = { records: [], layout: NO_KEPT, inherited: [], inheritedLayout: NO_KEPT, bytes: 0 }

/** The index `root` holds. A file that is not an index of this version is `unreadable`, and is copied beside itself. */
export function readIndex (root: string, log: Log): LoadedIndex {
  const read = readStoredFile(join(root, INDEX_FILE), INDEX_VERSION, log, { list: LIST_KEY })
  if (read.kind === 'absent') return { state: 'absent', ...NOTHING }
  if (read.kind === 'unreadable') return { state: 'unreadable', ...NOTHING }
  const list = read.file[LIST_KEY] as unknown[]
  // A member `inherited` that is not a list is not understood, so it is a member of the file that is kept as written.
  const stored = read.file[INHERITED_KEY]
  const known = new Set(['version', LIST_KEY, ...Array.isArray(stored) ? [INHERITED_KEY] : []])
  const { records, layout } = scanKept(shape, writtenList(list, read.text, LIST_KEY), unknownMembers(undefined, read.text, known))
  if (layout.kept.length > 0) log(`[libraries] index entries this build cannot read, kept as the file has them: ${String(layout.kept.length)}`)
  const inheritedScan = Array.isArray(stored) ? scanKept(inheritedShape, writtenList(stored as unknown[], read.text, INHERITED_KEY), '') : { records: [], layout: NO_KEPT }
  return { state: 'read', records, layout, inherited: inheritedScan.records, inheritedLayout: inheritedScan.layout, bytes: Buffer.byteLength(read.text) }
}

/** The text of the index for `records`, and the layout that text has: the kept entries in their places, the keys this build does not know and the inherited list as the file had it. */
export function composeIndex (records: readonly LibraryRecord[], layout: KeptLayout, inherited: readonly string[], inheritedLayout: KeptLayout): { readonly text: string, readonly layout: KeptLayout, readonly inheritedLayout: KeptLayout } {
  const composed = composeKept(shape, records, layout)
  const beside = composeKept(inheritedShape, inherited, inheritedLayout)
  const list = beside.parts.length === 0 ? '' : `,"${INHERITED_KEY}":[${beside.parts.join(',')}]`
  const top = layout.top === '' ? '' : `,${layout.top}`
  return { text: `{"version":${String(INDEX_VERSION)},"${LIST_KEY}":[${composed.parts.join(',')}]${list}${top}}`, layout: composed.layout, inheritedLayout: beside.layout }
}

/** The entries kept as written that this build can read, by the hash each names: a repeat of a hash, and what lies past the copies the store keeps. */
export function readableKept (layout: KeptLayout): Map<string, Array<Kept & { readonly record: LibraryRecord }>> {
  const found = new Map<string, Array<Kept & { readonly record: LibraryRecord }>>()
  for (const entry of layout.kept) {
    if (entry.record === undefined) continue
    const record = entry.record as LibraryRecord
    found.set(record.sha256, [...found.get(record.sha256) ?? [], { ...entry, record }])
  }
  return found
}

/** Whether a readable entry kept as written has keys this build does not know, which the entry cannot be accounted for without. */
export const hasUnknownKeys = (entry: Kept): boolean => unknownMembers(undefined, entry.text, RECORD_KEYS) !== ''

/** The layout without the readable entries kept for `sha256`: they go when the copy does, so a removal holds after a restart. */
export function withoutRepeats (layout: KeptLayout, sha256: string): KeptLayout {
  return { ...layout, kept: layout.kept.filter((entry) => (entry.record as LibraryRecord | undefined)?.sha256 !== sha256) }
}

/**
 * The layout after a site is forgotten, and the entries that left it: each readable entry kept for a hash in `gone` is removed, and each other readable entry kept
 * for a hash in `touched` that names `origin` is written again without it (`usedBy` is rewritten, and the keys the entry has that this build does not know stay as
 * written). An entry that names no one else goes too, unless `keepEmpty`: then it stays, written with no site, and nothing is dropped.
 */
export function withoutSite (layout: KeptLayout, origin: string, touched: ReadonlySet<string>, gone: ReadonlySet<string>, keepEmpty = false): { readonly layout: KeptLayout, readonly dropped: readonly Kept[] } {
  const dropped: Kept[] = []
  const kept = layout.kept.flatMap((entry): Kept[] => {
    const record = entry.record as LibraryRecord | undefined
    if (record === undefined || !touched.has(record.sha256)) return [entry]
    if (gone.has(record.sha256) && !keepEmpty) {
      dropped.push(entry)
      return []
    }
    const usedBy = record.usedBy.filter((each) => each !== origin)
    if (usedBy.length === record.usedBy.length) return [entry]
    if (usedBy.length === 0 && !keepEmpty) {
      dropped.push(entry)
      return []
    }
    const rewritten: LibraryRecord = { ...record, usedBy }
    const written = shape.write(rewritten)
    const extra = unknownMembers(undefined, entry.text, RECORD_KEYS)
    return [{ ...entry, record: rewritten, text: extra === '' ? written : `${written.slice(0, -1)},${extra}}` }]
  })
  return { layout: { ...layout, kept }, dropped }
}

/** The hashes some readable entry of the index lists: those of `hashes`, the records the store keeps, and of the readable entries kept as written, those past the copies the store keeps among them. */
export const listedHashes = (hashes: Iterable<string>, layout: KeptLayout): Set<string> => new Set([...hashes, ...readableKept(layout).keys()])
