// The versions of a site's integrations the person answered 'Keep the old version' to, by site and by the version offered. A
// further move of the name is another version and asks again; the site's own app update keeps a record of its own, so declining
// one never silences the other. Kept beside the registry's files; a private session keeps it in memory only. A site this build cannot read
// a version for (a newer build wrote it, or a hand edit left it), and one past the room the file has, is kept as the file has it through every save,
// and asks as if it had none; forgetting the site takes that member out with the version. A file that cannot be used as a whole is left as it is, except
// bytes that are not JSON, which start an empty list once their copy is read back; while it is left, a version kept lasts for the run only, and the store says so.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { INTEGRATIONS_DIR, isStoredFileBlocked, mustLeave, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'
import { NO_KEPT, keepsName, scanKept, writtenMembers } from './kept-list.js'
import type { KeptLayout, KeptShape } from './kept-list.js'
import { composeReplacing, countKept, fileText, noteStore, prefixed, withoutNamed } from './kept-stores.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { unknownMembers } from './unread-rows.js'

export const UPDATE_KEPT_FILE = 'update-kept.json'

const VERSION = 1
const MAX_SITES = 500
const MAX_KEY = 300
const MEMBERS_KEY = 'kept'
const FILE_KEYS: ReadonlySet<string> = new Set(['version', MEMBERS_KEY])
const STORE = 'update-kept'
const WORDS = { area: STORE, what: 'The versions kept' } as const

/** A site and the version kept for it, as the file holds them: a member of `kept` whose value is a text of a bounded length; any other member is kept as written. */
type Member = readonly [origin: string, key: string]

const shape: KeptShape<Member> = {
  read: (value) => Array.isArray(value) && typeof value[0] === 'string' && typeof value[1] === 'string' && value[1].length <= MAX_KEY ? [value[0], value[1]] : undefined,
  keyOf: ([origin]) => origin,
  nameOf: (value) => Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined,
  write: ([origin, key]) => `${JSON.stringify(origin)}:${JSON.stringify(key)}`,
  limit: { max: MAX_SITES, keep: 'last' }
}

export interface UpdateKept {
  /** Whether the person kept the old version when `offeredKey` of `origin` was offered. */
  has: (origin: string, offeredKey: string) => boolean
  /** Remembers it. A site keeps the one version last declined. While the file is left as it is, it is remembered for this run only, and the store tells a report so. */
  keep: (origin: string, offeredKey: string) => void
  /** Forgets the site: its integrations are gone, or the person asked again by hand. */
  forget: (origin: string) => void
  /** Forgets every site, so every version is asked about again. */
  forgetAll: () => void
}

export interface UpdateKeptOptions {
  /** The profile folder; absent, nothing is written. */
  readonly userData: string | undefined
  readonly log?: Log
}

/** The versions the file lists, the members of it this build cannot read and the members of the file it does not know with where they stand, and whether the file may not be written over. */
interface Opened {
  readonly kept: Map<string, string>
  readonly layout: KeptLayout
  readonly blocked: boolean
}

function readKept (path: string, log: Log): Opened {
  const read = readStoredFile(path, VERSION, log, { object: MEMBERS_KEY, ownNote: true })
  if (read.kind !== 'read') {
    noteStore(WORDS, read, 0, UPDATE_KEPT_FILE)
    return { kept: new Map(), layout: NO_KEPT, blocked: mustLeave(read) || isStoredFileBlocked(path) }
  }
  const { records, layout } = scanKept(shape, writtenMembers(read.text, MEMBERS_KEY) ?? [], unknownMembers(undefined, read.text, FILE_KEYS))
  if (layout.kept.length > 0) log(`[${STORE}] ${String(layout.kept.length)} versions kept cannot be read by this build, or are past the room it has, and are kept as the file has them`)
  noteStore(WORDS, undefined, countKept(layout), UPDATE_KEPT_FILE)
  return { kept: new Map(records), layout, blocked: isStoredFileBlocked(path) }
}

export function createUpdateKept (options: UpdateKeptOptions): UpdateKept {
  const log = prefixed(options.log ?? ((message: string) => { console.warn(message) }), STORE)
  const path = options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, UPDATE_KEPT_FILE)
  const opened = path === undefined ? undefined : readKept(path, log)
  const kept = opened?.kept ?? new Map<string, string>()
  let layout: KeptLayout = opened?.layout ?? NO_KEPT
  const save = (): boolean => {
    if (path === undefined || opened === undefined) return true
    if (opened.blocked) {
      log(`[${STORE}] the versions kept could not be read and the file is not written over`)
      return false
    }
    try {
      mkdirSync(join(options.userData ?? '', INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      const composed = composeReplacing(shape, [...kept], layout)
      writeFileAtomic(path, fileText([`"version":${String(VERSION)}`, `"${MEMBERS_KEY}":{${composed.parts.join(',')}}`], layout.top))
      layout = composed.layout
      return true
    } catch (error) {
      log(`[${STORE}] the versions kept could not be saved: ${String(error)}`)
      return false
    }
  }
  return {
    has: (origin, offeredKey) => kept.get(origin) === offeredKey,
    keep: (origin, offeredKey) => {
      if (offeredKey.length > MAX_KEY) return
      kept.delete(origin)
      kept.set(origin, offeredKey)
      // A site the room has no longer for goes with whatever the file kept under its name, so that it does not come back at the next start.
      while (kept.size > MAX_SITES) {
        const oldest = kept.keys().next().value as string
        kept.delete(oldest)
        layout = withoutNamed(layout, (name) => name === oldest)
      }
      if (!save() && opened?.blocked === true) noteProblem({ area: STORE, summary: `${WORDS.what}: a version the person kept is remembered until Orivon closes only, because the file that holds them is left as it is.`, code: 'not-saved', detail: UPDATE_KEPT_FILE })
    },
    forget: (origin) => {
      const named = keepsName(layout, origin)
      if (!kept.delete(origin) && !named) return
      layout = withoutNamed(layout, (name) => name === origin)
      save()
    },
    forgetAll: () => {
      kept.clear()
      // Every member of `kept` has a site for its key, so none stays; the members of the file this build does not know name no site, and stay.
      layout = { ...layout, kept: [], carried: new Map() }
      if (!save()) throw new Error('the versions kept could not be saved')
    }
  }
}
