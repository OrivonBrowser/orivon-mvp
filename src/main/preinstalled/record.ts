// The sites this profile has tried to add, each with how it ended, kept beside the registry in the integrations' folder. A site is
// written down as started before anything is added and rewritten with its outcome after, so a site is never tried twice whatever came of
// the first try: a removal stays removed. The list is the integrations' own owed list (`../integrations/releases-owed.ts`), so a file this
// build cannot read is kept, never written over, and then answers that every site was tried.
import { join } from 'node:path'
import { createOwedList } from '../integrations/releases-owed.js'
import type { OwedList, OwedWords } from '../integrations/releases-owed.js'
import { INTEGRATIONS_DIR } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'

export const PREINSTALLED_FILE = 'preinstalled-sites.json'

const WORDS: OwedWords = { store: 'preinstalled-sites', what: 'The pre-installed sites already tried', file: PREINSTALLED_FILE, maxEntry: 400 }

/** `started` until the try is over; then `installed`, `cancelled` (the install was asked to stop), or `refused-<code>` for the first reason it gave. */
export type PreinstallOutcome = 'started' | 'installed' | 'cancelled' | `refused-${string}`

export interface PreinstallRecord {
  /** Whether the site was tried before, or may have been: true for every site while the file cannot be read. */
  readonly tried: (origin: string) => boolean
  /** How the last try of the site ended, or undefined when the file holds none that it reads. */
  readonly outcomeOf: (origin: string) => string | undefined
  /** Writes the site down as started. False when the file could not be written, and then nothing is added. */
  readonly start: (origin: string) => boolean
  /** Replaces the site's entry with its outcome. False when the file could not be written; the site stays started. */
  readonly finish: (origin: string, outcome: PreinstallOutcome) => boolean
}

export interface PreinstallRecordOptions {
  /** The profile folder; absent, the list is kept in memory only. */
  readonly userData: string | undefined
  readonly log?: Log
}

export function createPreinstallRecord (options: PreinstallRecordOptions): PreinstallRecord {
  const list: OwedList = createOwedList(options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, PREINSTALLED_FILE), WORDS, options.log)
  const entriesOf = (origin: string): readonly string[] => list.list().filter((entry) => entry.startsWith(`${origin} `))
  const write = (origin: string, outcome: PreinstallOutcome): boolean => list.replace(entriesOf(origin), `${origin} ${outcome}`)
  return {
    tried: (origin) => list.holds(origin) || entriesOf(origin).length > 0,
    outcomeOf: (origin) => entriesOf(origin).at(-1)?.slice(origin.length + 1),
    start: (origin) => write(origin, 'started'),
    finish: write
  }
}
