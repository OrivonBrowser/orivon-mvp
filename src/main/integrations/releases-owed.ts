// The sites whose release (their libraries and the files they ran from) could not be finished, or may not have been, kept
// beside the registry so the next start tries again. A site is written down before a release begins, before an install pins
// files for a site that holds no row (the rows read whole), and by a release that removed nothing because the rows were not
// read whole; it is dropped when it is released, when it is seen to keep an integration, when an install adds a row of it, and
// when the files an install pinned are taken back. Nothing is released by looking at what the registry holds: a registry that
// did not load, or a library added on its own from a site the person keeps offline, looks the same as a site that was left
// half-deleted. A private session keeps the list in memory only.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { INTEGRATIONS_DIR, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'

export const RELEASES_OWED_FILE = 'releases-owed.json'

const VERSION = 1
const MAX_SITES = 500
const MAX_ORIGIN = 300

export interface ReleasesOwed {
  /** The sites owed a release, the oldest first. */
  list: () => readonly string[]
  /** Records that the release of `origin` is owed. Safe to repeat. */
  add: (origin: string) => void
  /** Records that `origin` has nothing left to release, or keeps an integration. Safe to repeat. False when the file could not be written, so a restart still finds the site owed. */
  drop: (origin: string) => boolean
}

export interface ReleasesOwedOptions {
  /** The profile folder; absent, nothing is written. */
  readonly userData: string | undefined
  readonly log?: Log
}

function readOwed (path: string, log: Log): Set<string> {
  const read = readStoredFile(path, VERSION, log)
  const owed = new Set<string>()
  if (read.kind !== 'read' || !Array.isArray(read.file['origins'])) return owed
  for (const origin of read.file['origins'] as unknown[]) {
    if (owed.size < MAX_SITES && typeof origin === 'string' && origin.length > 0 && origin.length <= MAX_ORIGIN) owed.add(origin)
  }
  return owed
}

export function createReleasesOwed (options: ReleasesOwedOptions): ReleasesOwed {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const path = options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, RELEASES_OWED_FILE)
  const owed = path === undefined ? new Set<string>() : readOwed(path, log)
  const save = (): boolean => {
    if (path === undefined) return true
    try {
      mkdirSync(join(options.userData ?? '', INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      writeFileAtomic(path, JSON.stringify({ version: VERSION, origins: [...owed] }))
      return true
    } catch (error) {
      log(`[integrations] the releases owed could not be saved: ${String(error)}`)
      return false
    }
  }
  return {
    list: () => [...owed],
    add: (origin) => {
      if (origin.length === 0 || origin.length > MAX_ORIGIN || owed.has(origin)) return
      owed.add(origin)
      while (owed.size > MAX_SITES) owed.delete(owed.values().next().value as string)
      save()
    },
    drop: (origin) => owed.delete(origin) ? save() : true
  }
}
