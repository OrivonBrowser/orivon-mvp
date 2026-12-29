// The sites this profile has tried to add, each with how the last try ended and how many tries there were, kept beside the registry in the
// integrations' folder. A site is written down as started before anything is added and rewritten with its outcome after. A site that was
// added, or whose integrations the profile already held, is never tried again, so a removal stays removed; any other outcome (a refusal, a cancel, a try a crash left as started) is tried at
// the next start, until the third counted try has been made; a try refused because a source did not answer is not counted (`isPassingRefusal`), so a slow first start never spends the tries, and a site given up gets a fresh run only from `reopen`. The list is the integrations' own owed list (`../integrations/releases-owed.ts`), so a
// file this build cannot read is kept, never written over, and then answers that no site may be tried. A record opened before the profile's list was set aside ("Start with a new list") writes nothing
// afterwards: what it holds is what the file held, and writing it back would say a package was added while the new list holds no row of it.
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { createOwedList } from '../integrations/releases-owed.js'
import type { OwedList, OwedWords } from '../integrations/releases-owed.js'
import { recordSetAsideCount } from '../integrations/set-aside-list.js'
import { INTEGRATIONS_DIR, PREINSTALLED_FILE } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { originOf } from '../integrations/install-entry-points.js'

export { PREINSTALLED_FILE }

const WORDS: OwedWords = { store: 'preinstalled-sites', what: 'The pre-installed sites already tried', file: PREINSTALLED_FILE, maxEntry: 400 }

/** The key the record holds the try of `id`, an integration a later build gave a site, apart from the site's own. */
export const laterKey = (origin: string, id: string): string => `${origin}#${id}`

/** The ids of `site` that a profile already holding its rows is tried with once. */
export const laterIdsOf = (site: { readonly ids: readonly string[], readonly later?: readonly string[] }): readonly string[] => (site.later ?? []).filter((id) => site.ids.includes(id))

/** How a site stands that a lost record cannot show was added: its tries are spent and it is not added again unless the person asks. */
export const REMOVED = 'refused-removed'

/** Writes the record of the profile anew, in one write, over a file that was not JSON and whose copy is kept: each key with `outcome` and every try spent. */
export function rebuildPreinstallRecord (userData: string, entries: ReadonlyArray<{ readonly key: string, readonly outcome: PreinstallOutcome }>, log?: Log): void {
  const path = join(userData, INTEGRATIONS_DIR, PREINSTALLED_FILE)
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileAtomic(path, `${JSON.stringify({ version: 1, origins: entries.map(({ key, outcome }) => `${key} ${outcome} ${String(MAX_PREINSTALL_TRIES)}`) })}\n`)
  } catch (error) {
    log?.(`[preinstalled-sites] the record could not be written again: ${String(error)}`)
  }
}

/** The counted tries a site gets in all. */
export const MAX_PREINSTALL_TRIES = 3

/** How many starts in a row the browser may stop in the middle of a site's try before the site is given up: an answer ends the run of them. Only a stop the browser did not choose counts (`release`): a quit never does. */
export const MAX_CUT_SHORT = 5

/**
 * `started` while the try is under way (`started-<n>` when it is the nth in a row that follows one the browser stopped in the middle of); then `installed`, `present` (the profile
 * already held every integration the site adds, so nothing was added), `cancelled` (the install was asked to stop), or `refused-<code>` for the first reason it gave.
 */
export type PreinstallOutcome = 'started' | `started-${string}` | 'installed' | 'present' | 'cancelled' | `refused-${string}`

export interface PreinstallRecord {
  /** Whether the site may be tried now: it was never tried, or its last try neither added it nor found it held, fewer than `MAX_PREINSTALL_TRIES` counted and fewer than `MAX_CUT_SHORT` were cut short in a row. False for every site while the file cannot be read. */
  readonly mayTry: (origin: string) => boolean
  /** Whether the site was added, or the profile already held what it adds (`installed` or `present`): true only for such a last outcome, so false while the file cannot be read and for a site given up. */
  readonly added: (origin: string) => boolean
  /** Whether the site is listed on the shelf as one the profile has had: `added`, or removed as far as a lost record can tell (`REMOVED`). */
  readonly onShelf: (origin: string) => boolean
  /** How the last try of the site ended, or undefined when the file holds none that it reads. */
  readonly outcomeOf: (origin: string) => string | undefined
  /** How many tries of the site count toward `MAX_PREINSTALL_TRIES`; 0 when the file holds none that it reads. */
  readonly triesOf: (origin: string) => number
  /** How many tries in a row the browser stopped in the middle of, when the site's last entry is one that was started and not ended; else 0. */
  readonly cutShortOf: (origin: string) => number
  /** Writes the next try of the site down as started, keeping the count. False when the file could not be written, and then nothing is added. */
  readonly start: (origin: string) => boolean
  /** The browser itself ended a try that was started (a quit): the entry goes back to what stood before `start`, so that stop is not one of the `MAX_CUT_SHORT`. Nothing changes when the site's last entry is not a started one. False when the file could not be written. */
  readonly release: (origin: string) => boolean
  /** Takes the site's entry out, for a try that found nothing a pre-install adds: the site is as if never tried. False when the file could not be written. */
  readonly forget: (origin: string) => boolean
  /** Replaces the site's entry with the outcome of the try that was started; `counts` says whether the try is one of the `MAX_PREINSTALL_TRIES`. False when the file could not be written; the site stays started. */
  readonly finish: (origin: string, outcome: PreinstallOutcome, counts: boolean) => boolean
  /** Replaces the site's entry with `outcome` and every try spent, so it is not tried again. False when the file could not be written. */
  readonly giveUp: (origin: string, outcome: PreinstallOutcome) => boolean
  /** Gives a site that was given up (not added, and no counted try or no start cut short left) a fresh run of tries: its last outcome stays, with no try counted and no start cut short. False, and nothing changes, for a site that may be tried, was added, or has no entry; also false when the file could not be written. */
  readonly reopen: (origin: string) => boolean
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

/** How many tries in a row the browser stopped in the middle of, as a `started` outcome says: 0 for any other. */
function cutShortIn (outcome: string): number {
  const read = /^started(?:-(\d{1,3}))?$/.exec(outcome)
  return read === null ? 0 : read[1] === undefined ? 1 : Number(read[1])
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
  const opened = recordSetAsideCount()
  const write = (origin: string, outcome: PreinstallOutcome, tries: number): boolean => {
    if (recordSetAsideCount() !== opened) {
      options.log?.('[preinstalled-sites] the record was set aside with the list of integrations after this pass read it, so nothing is written to it')
      return false
    }
    return list.replace(entriesOf(origin), `${origin} ${outcome.replace(/\s+/g, '-')} ${String(tries)}`)
  }
  const cutShortOf = (origin: string): number => cutShortIn(lastOf(origin)?.outcome ?? '')
  const added = (origin: string): boolean => { const outcome = lastOf(origin)?.outcome; return outcome === 'installed' || outcome === 'present' }
  const mayTry = (origin: string): boolean => {
    const last = lastOf(origin)
    return last === undefined ? !list.holds(origin) : !added(origin) && last.tries < MAX_PREINSTALL_TRIES && cutShortIn(last.outcome) < MAX_CUT_SHORT
  }
  return {
    mayTry,
    added,
    onShelf: (origin) => added(origin) || lastOf(origin)?.outcome === REMOVED,
    outcomeOf: (origin) => lastOf(origin)?.outcome,
    triesOf,
    cutShortOf,
    start: (origin) => write(origin, cutShortOf(origin) === 0 ? 'started' : `started-${String(cutShortOf(origin) + 1)}`, triesOf(origin)),
    release: (origin) => {
      const before = cutShortOf(origin) - 1
      return before < 0 || write(origin, before === 0 ? 'cancelled' : before === 1 ? 'started' : `started-${String(before)}`, triesOf(origin))
    },
    forget: (origin) => entriesOf(origin).every((entry) => list.drop(entry)),
    finish: (origin, outcome, counts) => write(origin, outcome, triesOf(origin) + (counts ? 1 : 0)),
    giveUp: (origin, outcome) => write(origin, outcome, MAX_PREINSTALL_TRIES),
    reopen: (origin) => {
      const last = lastOf(origin)
      if (last === undefined || added(origin) || mayTry(origin)) return false
      // An outcome that is no refusal or cancel (a start cut short, an entry this build cannot read) is kept as the refusal the cut gives.
      return write(origin, last.outcome === 'cancelled' || last.outcome.startsWith('refused-') ? last.outcome as PreinstallOutcome : 'refused-interrupted', 0)
    }
  }
}

/** Whether the profile's record lets one of `sites` be tried: a start with none has nothing to add. A site whose address is none a site can have adds nothing. */
export function anyMayBeTried (userData: string, sites: ReadonlyArray<{ readonly site: { readonly address: string, readonly ids: readonly string[], readonly later?: readonly string[] } }>): boolean {
  const record = createPreinstallRecord({ userData, log: () => {} })
  return sites.some(({ site }) => {
    try {
      const origin = originOf(site)
      return record.mayTry(origin) || laterIdsOf(site).some((id) => record.mayTry(laterKey(origin, id)))
    } catch {
      return false
    }
  })
}
