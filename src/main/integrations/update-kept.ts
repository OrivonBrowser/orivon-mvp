// The versions of a site's integrations the person answered 'Keep the old version' to, by site and by the version offered. A
// further move of the name is another version and asks again; the site's own app update keeps a record of its own, so declining
// one never silences the other. Kept beside the registry's files; a private session keeps it in memory only.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { INTEGRATIONS_DIR, isRecord, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'

export const UPDATE_KEPT_FILE = 'update-kept.json'

const VERSION = 1
const MAX_SITES = 500
const MAX_KEY = 300

export interface UpdateKept {
  /** Whether the person kept the old version when `offeredKey` of `origin` was offered. */
  has: (origin: string, offeredKey: string) => boolean
  /** Remembers it. A site keeps the one version last declined. */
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

function readKept (path: string, log: Log): Map<string, string> {
  const read = readStoredFile(path, VERSION, log)
  const kept = new Map<string, string>()
  if (read.kind !== 'read' || !isRecord(read.file['kept'])) return kept
  for (const [origin, key] of Object.entries(read.file['kept'])) {
    if (kept.size < MAX_SITES && typeof key === 'string' && key.length <= MAX_KEY) kept.set(origin, key)
  }
  return kept
}

export function createUpdateKept (options: UpdateKeptOptions): UpdateKept {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const path = options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, UPDATE_KEPT_FILE)
  const kept = path === undefined ? new Map<string, string>() : readKept(path, log)
  const save = (): boolean => {
    if (path === undefined) return true
    try {
      mkdirSync(join(options.userData ?? '', INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      writeFileAtomic(path, JSON.stringify({ version: VERSION, kept: Object.fromEntries(kept) }))
      return true
    } catch (error) {
      log(`[integrations] the versions kept could not be saved: ${String(error)}`)
      return false
    }
  }
  return {
    has: (origin, offeredKey) => kept.get(origin) === offeredKey,
    keep: (origin, offeredKey) => {
      if (offeredKey.length > MAX_KEY) return
      kept.delete(origin)
      kept.set(origin, offeredKey)
      while (kept.size > MAX_SITES) kept.delete(kept.keys().next().value as string)
      save()
    },
    forget: (origin) => {
      if (kept.delete(origin)) save()
    },
    forgetAll: () => {
      kept.clear()
      if (!save()) throw new Error('the versions kept could not be saved')
    }
  }
}
