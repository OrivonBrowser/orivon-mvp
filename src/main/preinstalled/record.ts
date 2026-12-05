// The sites this profile has tried to add, each with how the last try ended and how many tries there were, kept beside the registry in the
// integrations' folder. A site is written down as started before anything is added and rewritten with its outcome after. A site that was
// added, or whose integrations the profile already held, is never tried again, so a removal stays removed; any other outcome (a refusal, a cancel, a try a crash left as started) is tried at
// the next start, until the third try has been made. A try refused because a source did not answer (`NO_ANSWER_REFUSALS`) is not counted, so a slow first start never spends the tries. The list is the integrations' own owed list (`../integrations/releases-owed.ts`), so a
// file this build cannot read is kept, never written over, and then answers that no site may be tried.
import { join } from 'node:path'
import { createOwedList } from '../integrations/releases-owed.js'
import type { OwedList, OwedWords } from '../integrations/releases-owed.js'
import { INTEGRATIONS_DIR } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import type { RunRefusalCode } from '../integrations/run-refusals.js'

export const PREINSTALLED_FILE = 'preinstalled-sites.json'

const WORDS: OwedWords = { store: 'preinstalled-sites', what: 'The pre-installed sites already tried', file: PREINSTALLED_FILE, maxEntry: 400 }

/** The tries a site gets in all, the one a crash cut short included. */
export const MAX_PREINSTALL_TRIES = 3

/**
 * The refusals of an install that say a source it reads did not answer (`providerSilent` in `../integrations/run-refusals.ts`: its words are "did not answer"). A try whose every
 * refusal is one of these is not counted toward `MAX_PREINSTALL_TRIES`: nothing was learned of the site, and the next start asks again. A refusal that can also mean the source
 * answered with something unusable (`feed-unreadable`) is not here, and a wrong answer always counts. Provisional.
 */
export const NO_ANSWER_REFUSALS: ReadonlySet<string> = new Set<string>(['provider-silent'] satisfies RunRefusalCode[])

/** `started` until the try is over; then `installed`, `present` (the profile already held every integration the site adds, so nothing was added), `cancelled` (the install was asked to stop), or `refused-<code>` for the first reason it gave. */
export type PreinstallOutcome = 'started' | 'installed' | 'present' | 'cancelled' | `refused-${string}`

export interface PreinstallRecord {
  /** Whether the site may be tried now: it was never tried, or its last try neither added it nor found it held and fewer than `MAX_PREINSTALL_TRIES` were counted. False for every site while the file cannot be read. */
  readonly mayTry: (origin: string) => boolean
  /** How the last try of the site ended, or undefined when the file holds none that it reads. */
  readonly outcomeOf: (origin: string) => string | undefined
  /** How many tries of the site the file counts, a started one included; 0 when it holds none that it reads. A try that ended without an answer is not counted (`finish`). */
  readonly triesOf: (origin: string) => number
  /** Writes the next try of the site down as started. False when the file could not be written, and then nothing is added. */
  readonly start: (origin: string) => boolean
  /** Replaces the site's entry with the outcome of the try that was started, keeping its count; with `counted` false the try is taken back out of the count (it got no answer). False when the file could not be written; the site stays started. */
  readonly finish: (origin: string, outcome: PreinstallOutcome, counted?: boolean) => boolean
}

export interface PreinstallRecordOptions {
  /** The profile folder; absent, the list is kept in memory only. */
  readonly userData: string | undefined
  readonly log?: Log
}

interface Entry {
  readonly outcome: string
  readonly tries: number
}

/** `<outcome> <tries>`, or an outcome alone as an earlier build wrote it (one try). An entry that is neither counts as spent, so it is never tried again. */
function entryOf (text: string): Entry {
  const read = /^(\S+)(?: (\d{1,3}))?$/.exec(text)
  return read === null ? { outcome: text, tries: MAX_PREINSTALL_TRIES } : { outcome: read[1]!, tries: read[2] === undefined ? 1 : Number(read[2]) }
}

export function createPreinstallRecord (options: PreinstallRecordOptions): PreinstallRecord {
  const list: OwedList = createOwedList(options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, PREINSTALLED_FILE), WORDS, options.log)
  const entriesOf = (origin: string): readonly string[] => list.list().filter((entry) => entry.startsWith(`${origin} `))
  const lastOf = (origin: string): Entry | undefined => {
    const last = entriesOf(origin).at(-1)
    return last === undefined ? undefined : entryOf(last.slice(origin.length + 1))
  }
  const triesOf = (origin: string): number => lastOf(origin)?.tries ?? 0
  const write = (origin: string, outcome: PreinstallOutcome, tries: number): boolean => list.replace(entriesOf(origin), `${origin} ${outcome.replace(/\s+/g, '-')} ${String(tries)}`)
  return {
    mayTry: (origin) => {
      const last = lastOf(origin)
      return last === undefined ? !list.holds(origin) : last.outcome !== 'installed' && last.outcome !== 'present' && last.tries < MAX_PREINSTALL_TRIES
    },
    outcomeOf: (origin) => lastOf(origin)?.outcome,
    triesOf,
    start: (origin) => write(origin, 'started', triesOf(origin) + 1),
    finish: (origin, outcome, counted = true) => write(origin, outcome, counted ? Math.max(1, triesOf(origin)) : Math.max(0, triesOf(origin) - 1))
  }
}
