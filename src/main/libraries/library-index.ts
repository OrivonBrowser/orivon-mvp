// The index of the shared libraries (`<root>/index.json`, version 1) as a file: read as untrusted text, written whole. What it holds that this build
// does not understand is kept as the file has it by `../integrations/kept-list.ts`, as the wallet's stores keep theirs: the entries it cannot read
// (a repeat of a hash and what lies past the copies the store keeps among them), the keys of an entry it can read that it does not know, and the
// members of the file it does not know. A file that is not a version-1 index at all is never written over; the store that reads one holds nothing
// and removes nothing. `inherited` is the copies that lay beside a fresh index when it was first written, which the sweep never removes.
import { join } from 'node:path'
import { LIBRARY_ID_PATTERN, SHA256_PATTERN } from '../../libraries/library-ref.js'
import { NO_KEPT, composeKept, scanKept, writtenList } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { readStoredFile } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import { NO_NAMES, namesIn } from './hash-names.js'
import type { Names } from './hash-names.js'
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
const INHERITED_KEY = 'inherited'
const FILE_KEYS: ReadonlySet<string> = new Set(['version', LIST_KEY, INHERITED_KEY])

export interface LoadedIndex {
  /** `unreadable`: there is a file and it is not an index this build can use as a whole; `absent`: there is none. */
  readonly state: 'read' | 'absent' | 'unreadable'
  readonly records: LibraryRecord[]
  readonly layout: KeptLayout
  /** The copies that lay beside the index when it was first written, which no sweep removes. */
  readonly inherited: readonly string[]
  /** What the file names: every hash it writes anywhere, and whether a part of it this build does not read holds a value that could encode one. */
  readonly names: Names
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
  known: new Set(['id', 'version', 'sha256', 'bytes', 'firstFetchMs', 'usedBy']),
  write: (record) => JSON.stringify(record),
  limit: { max: MAX_LIBRARIES, keep: 'first' }
}

const NOTHING: Omit<LoadedIndex, 'state'> = { records: [], layout: NO_KEPT, inherited: [], names: NO_NAMES }

/** The parts of an index this build keeps as written without reading, each as a text of its own: the entries kept, the keys kept of the entries read, and the members of the file. */
const unreadParts = (layout: KeptLayout): string[] => [
  ...layout.kept.map((entry) => entry.text),
  ...[...layout.carried.values()].map((own) => `{${own.members}}`),
  ...layout.top === '' ? [] : [`{${layout.top}}`]
]

/** Whether any part kept as written holds a value that could encode a hash this build does not read. */
export const keptBlind = (layout: KeptLayout): boolean => unreadParts(layout).some((part) => namesIn(part).blind)

/** The index `root` holds. A file that is not an index of this version is `unreadable`, and is copied beside itself. */
export function readIndex (root: string, log: Log): LoadedIndex {
  const read = readStoredFile(join(root, INDEX_FILE), INDEX_VERSION, log, { list: LIST_KEY })
  if (read.kind === 'absent') return { state: 'absent', ...NOTHING }
  if (read.kind === 'unreadable') return { state: 'unreadable', ...NOTHING }
  const list = read.file[LIST_KEY] as unknown[]
  const { records, layout } = scanKept(shape, writtenList(list, read.text, LIST_KEY), unknownMembers(undefined, read.text, FILE_KEYS))
  if (layout.kept.length > 0) log(`[libraries] index entries this build cannot read, kept as the file has them: ${String(layout.kept.length)}`)
  const stored = read.file[INHERITED_KEY]
  const inherited = Array.isArray(stored) ? [...new Set((stored as unknown[]).filter((each): each is string => typeof each === 'string' && SHA256_PATTERN.test(each)))] : []
  return { state: 'read', records, layout, inherited, names: { hashes: namesIn(read.text).hashes, blind: keptBlind(layout) } }
}

/** The text of the index for `records`, and the layout that text has: the kept entries in their places and the keys this build does not know. */
export function composeIndex (records: readonly LibraryRecord[], layout: KeptLayout, inherited: readonly string[]): { readonly text: string, readonly layout: KeptLayout } {
  const composed = composeKept(shape, records, layout)
  const beside = inherited.length === 0 ? '' : `,"${INHERITED_KEY}":${JSON.stringify(inherited)}`
  const top = layout.top === '' ? '' : `,${layout.top}`
  return { text: `{"version":${String(INDEX_VERSION)},"${LIST_KEY}":[${composed.parts.join(',')}]${beside}${top}}`, layout: composed.layout }
}

/** The kept entries that read as an entry for `sha256` (repeats of it), which go when its entry does. */
export function withoutRepeats (layout: KeptLayout, sha256: string): KeptLayout {
  const repeats = (text: string): boolean => {
    try {
      return recordOf(JSON.parse(text))?.sha256 === sha256
    } catch {
      return false
    }
  }
  return { ...layout, kept: layout.kept.filter((entry) => !repeats(entry.text)) }
}
