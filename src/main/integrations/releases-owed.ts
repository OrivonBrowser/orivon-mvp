// The sites whose release (their libraries and the files they ran from) could not be finished, or may not have been, kept
// beside the registry so the next start tries again. A site is written down before a release begins, before an install pins
// files for a site that holds no row (the rows read whole), and by a release that removed nothing because the rows were not
// read whole; it is dropped when it is released, when it is seen to keep an integration, when an install adds a row of it, and
// when the files an install pinned are taken back. A change is made in memory only once the file holds it, so the list the
// session sees is the list the next start reads, and `add` and `drop` say whether it was. Nothing is released by looking at what the
// registry holds: a registry that did not load, or a library added on its own from a site the person keeps offline, looks the same
// as a site that was left half-deleted. A private session keeps the list in memory only. An entry this build cannot read (a newer build wrote
// it, or a hand edit left it), and one past the room the list has, is kept as the file has it through every save and is never released; one that
// says which site it is for (a text, or an object with an `origin`) goes when that site is dropped, so an install that keeps the site's files never
// leaves an entry for a later start to release them by. A file that cannot be used as a whole is left as it is, except bytes that are not JSON,
// which start an empty list once their copy is read back: while it is left, the list is empty and every question about a site answers from doubt
// (`holds` says yes, `drop` says it could not), so an install that would pass beside an entry the file may hold is refused.
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { INTEGRATIONS_DIR, isStoredFileBlocked, mustLeave, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'
import { composeReplacing, countKept, fileText, noteStore, prefixed, withoutNamed, withoutRepeats } from './kept-stores.js'
import { NO_KEPT, keepsName, scanKept, writtenList } from './kept-list.js'
import type { KeptLayout, KeptShape } from './kept-list.js'
import { unknownMembers } from './unread-rows.js'

export const RELEASES_OWED_FILE = 'releases-owed.json'

const VERSION = 1
const MAX_SITES = 500
/** The longest entry a list takes unless its words say another: an origin is no longer. */
const MAX_ORIGIN = 300
/** The longest text taken as the site an entry that is not read names. */
const MAX_NAME = 2048
const LIST_KEY = 'origins'
const FILE_KEYS: ReadonlySet<string> = new Set(['version', LIST_KEY])

/** What a list of this kind is called in the log and in a report, and the file it is kept in. */
export interface OwedWords {
  readonly store: string
  readonly what: string
  readonly file: string
  /** The longest entry the list takes, in characters. Left out, the length of an origin. */
  readonly maxEntry?: number
  /** The file of the store the list is owed to, beside the list's own. */
  readonly storeFile?: string
}

/** The files a way out moves out of the profile folder when a list cannot be finished or read: the store's and the list's. Moving the list alone brings back a choice that was deleted. */
export const filesOf = (words: OwedWords): string => words.storeFile === undefined ? words.file : `${words.storeFile} and ${words.file}`

const RELEASES_WORDS: OwedWords = { store: 'releases-owed', what: 'The releases owed', file: RELEASES_OWED_FILE }

/** The site an entry says it is for: a text, or an object with an `origin` that is one; whatever else it is, it names none. */
function siteOf (value: unknown): string | undefined {
  const named = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { origin?: unknown }).origin : value
  return typeof named === 'string' && named.length > 0 && named.length <= MAX_NAME ? named : undefined
}

const entryLimit = (words: OwedWords): number => words.maxEntry ?? MAX_ORIGIN

/** A site is an entry that is a text up to the longest the list takes; the other entries of the list are kept as written. The newest are read, the oldest kept. */
const shapeOf = (words: OwedWords): KeptShape<string> => ({
  read: (value) => typeof value === 'string' && value.length > 0 && value.length <= entryLimit(words) ? value : undefined,
  keyOf: (origin) => origin,
  nameOf: siteOf,
  write: (origin) => JSON.stringify(origin),
  limit: { max: MAX_SITES, keep: 'last' }
})

export interface ReleasesOwed {
  /** The sites owed a release, the oldest first. */
  list: () => readonly string[]
  /** Records that the release of `origin` is owed. Safe to repeat. False when the site is not on the list afterwards: the file could not be written, or the origin is not one a list holds. */
  add: (origin: string) => boolean
  /** Records that `origin` has nothing left to release, or keeps an integration. Takes out every entry that names the site, one this build cannot read included. Safe to repeat. False when the file could not be written, and always while it is left as it is: the site is then still on the list, in memory as in the file. */
  drop: (origin: string) => boolean
  /** Whether the file holds an entry that names `origin`, one this build reads (it is then in `list`) or one it keeps and never releases. True for every site while the file is left as it is, since it may hold one. */
  holds: (origin: string) => boolean
}

/** A list of texts owed something, as `createOwedList` keeps it. */
export interface OwedList extends ReleasesOwed {
  /** Records that `entry` is owed in the place of the `older` ones, in one write: the older ones stay owed unless the entry is written, and they do not take room from the entry. False when the entry is not on the list afterwards. */
  replace: (older: readonly string[], entry: string) => boolean
  /** Whether the file could not be read at this start, so that it may hold entries `list` does not show: whatever was written before it is then not known to be owed or paid. */
  unreadable: () => boolean
}

export interface ReleasesOwedOptions {
  /** The profile folder; absent, nothing is written. */
  readonly userData: string | undefined
  readonly log?: Log
}

/** The sites the file lists, the entries it holds that are none and the members of it this build does not know with where they stand, and whether the file may not be written over. */
interface Opened {
  readonly owed: Set<string>
  readonly layout: KeptLayout
  readonly blocked: boolean
}

function readOwed (path: string, log: Log, words: OwedWords): Opened {
  const read = readStoredFile(path, VERSION, log, { list: LIST_KEY, ownNote: true })
  const noted = { area: words.store, what: words.what }
  if (read.kind !== 'read') {
    // A list started over leaves the store's file as it was; only a list left as it is is moved out with it.
    noteStore(noted, read, 0, mustLeave(read) ? filesOf(words) : words.file)
    return { owed: new Set(), layout: NO_KEPT, blocked: mustLeave(read) || isStoredFileBlocked(path) }
  }
  const shape = shapeOf(words)
  const items = withoutRepeats(shape, writtenList(read.file[LIST_KEY] as unknown[], read.text, LIST_KEY))
  const { records, layout } = scanKept(shape, items, unknownMembers(undefined, read.text, FILE_KEYS))
  if (layout.kept.length > 0) log(`[${words.store}] ${String(layout.kept.length)} entries cannot be read by this build, or are past the room it has, and are kept as the file has them`)
  noteStore(noted, undefined, countKept(layout), words.file)
  return { owed: new Set(records), layout, blocked: isStoredFileBlocked(path) }
}

export function createReleasesOwed (options: ReleasesOwedOptions): ReleasesOwed {
  return createOwedList(options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, RELEASES_OWED_FILE), RELEASES_WORDS, options.log)
}

/** A list of texts owed something, kept in the file at `path` (absent: in memory only) as `createReleasesOwed` keeps the sites owed a release; `words` say what the list is called. */
export function createOwedList (path: string | undefined, words: OwedWords, logTo?: Log): OwedList {
  const log = prefixed(logTo ?? ((message: string) => { console.warn(message) }), words.store)
  const opened = path === undefined ? undefined : readOwed(path, log, words)
  const shape = shapeOf(words)
  let owed: Set<string> = opened?.owed ?? new Set<string>()
  let layout: KeptLayout = opened?.layout ?? NO_KEPT
  const write = (next: ReadonlySet<string>, base: KeptLayout): boolean => {
    if (path === undefined) return true
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      const composed = composeReplacing(shape, [...next], base)
      writeFileAtomic(path, fileText([`"version":${String(VERSION)}`, `"${LIST_KEY}":[${composed.parts.join(',')}]`], base.top))
      layout = composed.layout
      return true
    } catch (error) {
      log(`[${words.store}] ${words.what.toLowerCase()} could not be saved: ${String(error)}`)
      return false
    }
  }
  const blocked = opened?.blocked === true
  // The list changes in memory only once the file holds the change. A failed save is tried once more at once, on the presumption that a file busy for a moment is a common cause (provisional: unmeasured, and a pause before the second try would need an asynchronous save).
  const commit = (next: Set<string>, base: KeptLayout = layout): boolean => {
    if (blocked) {
      log(`[${words.store}] ${words.what.toLowerCase()} could not be read and the file is not written over`)
      return false
    }
    if (!write(next, base) && !write(next, base)) return false
    owed = next
    return true
  }
  const put = (origin: string, older: readonly string[]): boolean => {
    if (origin.length === 0 || origin.length > entryLimit(words)) return false
    const next = new Set(owed)
    for (const each of older) next.delete(each)
    next.add(origin)
    // An entry the room has no longer for goes with whatever the file kept under its name, so that it does not come back as a live one at the next start.
    let base = older.length === 0 ? layout : withoutNamed(layout, (name) => older.includes(name))
    let evicted = 0
    while (next.size > MAX_SITES) {
      const oldest = next.values().next().value as string
      next.delete(oldest)
      base = withoutNamed(base, (name) => name === oldest)
      evicted += 1
    }
    // Told only once the file holds the change: a refused write gives nothing up.
    if (!commit(next, base)) return false
    for (let each = 0; each < evicted; each += 1) {
      log(`[${words.store}] ${words.what.toLowerCase()} are past the room the list has, so the one owed longest is dropped from it`)
      noteProblem({ area: words.store, summary: `${words.what}: the list holds the most it can, so the one written down longest was dropped without being made.`, code: 'owed-evicted', detail: words.file })
    }
    return true
  }
  return {
    list: () => [...owed],
    add: (origin) => owed.has(origin) || put(origin, []),
    replace: (older, entry) => put(entry, older),
    drop: (origin) => {
      // A file that is left as it is may hold an entry for the site, which only a start that reads it can release: it does not come off the list, so whoever asks cannot go on as if it had.
      if (blocked) {
        log(`[${words.store}] ${words.what.toLowerCase()} could not be read, so nothing can be taken off the list`)
        return false
      }
      const named = keepsName(layout, origin)
      if (!owed.has(origin) && !named) return true
      const next = new Set(owed)
      next.delete(origin)
      return commit(next, withoutNamed(layout, (name) => name === origin))
    },
    holds: (origin) => blocked || owed.has(origin) || keepsName(layout, origin),
    unreadable: () => blocked
  }
}
