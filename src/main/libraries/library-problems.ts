// What the shared-library store tells diagnostics, so that `orivon://report` carries it: the words and the counts of an index this build cannot read,
// of the entries and copies it keeps as they are, of a list that is full, and of a copy it refused to keep. Fixed words and numbers only, no address, path or hash.
import type { NewProblem } from '../diagnostics/problem-notes.js'
import type { FullBy, LibraryStatus } from './library-store.js'
import { doubtWords } from './library-sweep.js'
import type { Doubt } from './library-sweep.js'

const AREA = 'libraries'

const countOf = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`

/** What a start found: nothing when the index was read whole, nothing is kept or left in place that this build does not read, and the list is not full. */
export function startProblems (status: LibraryStatus): NewProblem[] {
  if (status.blocked) {
    return [{ area: AREA, summary: `The list of shared libraries could not be read by this version of Orivon, so it is left as it is and nothing is kept or removed: ${countOf(status.leftInPlace, 'copy is', 'copies are')} left in place.`, code: 'index-unreadable' }]
  }
  const problems: NewProblem[] = []
  if (status.kept > 0 || status.leftInPlace > 0) {
    const kept = status.kept > 0 ? `keeps ${countOf(status.kept, 'entry', 'entries')} of the list of shared libraries as they are` : ''
    const left = status.leftInPlace > 0 ? `leaves ${countOf(status.leftInPlace, 'copy', 'copies')} in place that the list does not show (${String(status.byDoubt)} of them by doubt)` : ''
    problems.push({
      area: AREA,
      summary: `This version of Orivon ${[kept, left].filter((part) => part !== '').join(', and ')}.`,
      code: status.kept > 0 ? 'entries-kept' : 'copies-left',
      ...status.doubts.length === 0 ? {} : { detail: `nothing is removed unasked because: ${doubtWords(status.doubts)}` }
    })
  }
  if (status.full !== null) problems.push(fullProblem(status.full, 'full-at-start'))
  return problems
}

/** A copy that was not kept because the store cannot take it. */
export function refusalProblem (reason: 'blocked' | 'store-full'): NewProblem {
  return reason === 'blocked'
    ? { area: AREA, summary: 'A shared library was not kept: the list of shared libraries could not be read by this version of Orivon and is not written.', code: 'blocked' }
    : { area: AREA, summary: 'A shared library was not kept: the list of shared libraries is full.', code: 'store-full' }
}

/** A use of a copy that was not recorded because the file that lists them is as large as it may be. */
export function useProblem (): NewProblem {
  return { area: AREA, summary: 'A use of a shared library was not recorded: the file that lists the shared libraries is as large as this version of Orivon reads.', code: 'use-not-recorded' }
}

/** The list is full: the store holds as many copies as it keeps, or the file that lists them is within reach of the size this version reads. */
export function fullProblem (full: FullBy, code: 'full-at-start' | 'full-now'): NewProblem {
  return {
    area: AREA,
    summary: full === 'count' ? 'The list of shared libraries holds as many copies as it keeps, so no new library is kept until one is removed.' : 'The file that lists the shared libraries is nearly as large as this version of Orivon reads, so no new library is kept.',
    code
  }
}

/** A change to the list that was not made because the list has no room left for the copies beside what it would drop. */
export function protectProblem (): NewProblem {
  return { area: AREA, summary: 'A change to the list of shared libraries was not made: the file that lists them has no room left to keep safe the copies beside what the change would drop.', code: 'no-room-to-protect' }
}

/** A shared copy that no longer hashes to its name and is not used until a site brings it again. */
export function unusableProblem (): NewProblem {
  return { area: AREA, summary: 'A shared library copy no longer matches its hash, so it is not used until a site brings it again; nothing was removed.', code: 'copy-unusable' }
}

/** Copies of a deleted site that were left in place and not removed unasked. */
export function sparedProblem (left: number, doubts: readonly Doubt[]): NewProblem {
  return {
    area: AREA,
    summary: `${countOf(left, 'copy of a deleted site was', 'copies of a deleted site were')} left in place, not removed unasked.`,
    code: 'copies-spared',
    ...doubts.length === 0 ? {} : { detail: `nothing is removed unasked because: ${doubtWords(doubts)}` }
  }
}

/** Copies of a deleted site that stay listed with no site, because the list had no room to drop their entries. */
export function keptWithoutSiteProblem (left: number): NewProblem {
  return {
    area: AREA,
    summary: `${countOf(left, 'copy of a deleted site stays', 'copies of a deleted site stay')} listed with no site: the file that lists the shared libraries had no room to drop ${left === 1 ? 'its entry' : 'their entries'}. Libraries, under Integrations, removes ${left === 1 ? 'it' : 'them'}.`,
    code: 'copies-kept-without-site'
  }
}

/** What the person's removal of the copies the list does not show did, or why it was not made. */
export function unlistedRemovedProblem (removed: number, failed: number, written: boolean): NewProblem {
  return {
    area: AREA,
    summary: written
      ? `The person removed ${countOf(removed, 'copy', 'copies')} of shared libraries that the list does not show${failed > 0 ? `; ${String(failed)} could not be removed` : ''}.`
      : 'The copies of shared libraries that the list does not show were not removed: the list could not be written without them.',
    code: 'unlisted-removed'
  }
}
