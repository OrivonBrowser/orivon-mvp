// The sites whose release (their libraries and the files they ran from) could not be finished, or may not have been, kept
// beside the registry so the next start tries again. A site is written down before a release begins, before an install pins
// files for a site that holds no row (the rows read whole), and by a release that removed nothing because the rows were not
// read whole; it is dropped when it is released, when it is seen to keep an integration, when an install adds a row of it, and
// when the files an install pinned are taken back. A change is made in memory only once the file holds it, so the list the
// session sees is the list the next start reads, and `add` and `drop` say whether it was. Nothing is released by looking at what the
// registry holds: a registry that did not load, or a library added on its own from a site the person keeps offline, looks the same
// as a site that was left half-deleted. A private session keeps the list in memory only. An entry this build cannot read (a newer build wrote
// it, or a hand edit left it) is kept as the file has it through every save and is never released: it names no site this build can tell.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { INTEGRATIONS_DIR, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'
import { fileText, withoutRepeats } from './kept-stores.js'
import { NO_KEPT, composeKept, scanKept, writtenList } from './kept-list.js'
import type { KeptLayout, KeptShape } from './kept-list.js'
import { unknownMembers } from './unread-rows.js'

export const RELEASES_OWED_FILE = 'releases-owed.json'

const VERSION = 1
const MAX_SITES = 500
const MAX_ORIGIN = 300
const LIST_KEY = 'origins'
const FILE_KEYS: ReadonlySet<string> = new Set(['version', LIST_KEY])

/** A site is an entry that is a text of the length of an origin; the other entries of the list are kept as written. */
const shape: KeptShape<string> = {
  read: (value) => typeof value === 'string' && value.length > 0 && value.length <= MAX_ORIGIN ? value : undefined,
  keyOf: (origin) => origin,
  write: (origin) => JSON.stringify(origin),
  limit: { max: MAX_SITES, keep: 'first' }
}

export interface ReleasesOwed {
  /** The sites owed a release, the oldest first. */
  list: () => readonly string[]
  /** Records that the release of `origin` is owed. Safe to repeat. False when the site is not on the list afterwards: the file could not be written, or the origin is not one a list holds. */
  add: (origin: string) => boolean
  /** Records that `origin` has nothing left to release, or keeps an integration. Safe to repeat. False when the file could not be written: the site is then still on the list, in memory as in the file. */
  drop: (origin: string) => boolean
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

function readOwed (path: string, log: Log): Opened {
  const read = readStoredFile(path, VERSION, log, { list: LIST_KEY })
  if (read.kind !== 'read') return { owed: new Set(), layout: NO_KEPT, blocked: read.kind === 'unreadable' && !read.kept }
  const items = withoutRepeats(shape, writtenList(read.file[LIST_KEY] as unknown[], read.text, LIST_KEY))
  const { records, layout } = scanKept(shape, items, unknownMembers(undefined, read.text, FILE_KEYS))
  if (layout.kept.length > 0) log(`[integrations] ${String(layout.kept.length)} entries of the releases owed cannot be read by this build and are kept as the file has them`)
  return { owed: new Set(records), layout, blocked: false }
}

export function createReleasesOwed (options: ReleasesOwedOptions): ReleasesOwed {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const path = options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, RELEASES_OWED_FILE)
  const opened = path === undefined ? undefined : readOwed(path, log)
  let owed: Set<string> = opened?.owed ?? new Set<string>()
  let layout: KeptLayout = opened?.layout ?? NO_KEPT
  const write = (next: ReadonlySet<string>): boolean => {
    if (path === undefined) return true
    try {
      mkdirSync(join(options.userData ?? '', INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      const composed = composeKept(shape, [...next], layout)
      writeFileAtomic(path, fileText([`"version":${String(VERSION)}`, `"${LIST_KEY}":[${composed.parts.join(',')}]`], layout.top))
      layout = composed.layout
      return true
    } catch (error) {
      log(`[integrations] the releases owed could not be saved: ${String(error)}`)
      return false
    }
  }
  // The list changes in memory only once the file holds the change. A failed save is tried once more at once, on the presumption that a file busy for a moment is a common cause (provisional: unmeasured, and a pause before the second try would need an asynchronous save).
  const commit = (next: Set<string>): boolean => {
    if (opened?.blocked === true) {
      log('[integrations] the releases owed could not be read and the file is not written over')
      return false
    }
    if (!write(next) && !write(next)) return false
    owed = next
    return true
  }
  return {
    list: () => [...owed],
    add: (origin) => {
      if (owed.has(origin)) return true
      if (origin.length === 0 || origin.length > MAX_ORIGIN) return false
      const next = new Set(owed).add(origin)
      while (next.size > MAX_SITES) next.delete(next.values().next().value as string)
      return commit(next)
    },
    drop: (origin) => {
      if (!owed.has(origin)) return true
      const next = new Set(owed)
      next.delete(origin)
      return commit(next)
    }
  }
}
