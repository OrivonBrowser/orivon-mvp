// What the shared-library store tells diagnostics, so that `orivon://report` carries it: the words and the counts of an index this build cannot read,
// of the entries and copies it keeps as they are, of a list that is full, and of a copy it refused to keep. Fixed words and numbers only, no address, path or hash.
import type { NewProblem } from '../diagnostics/problem-notes.js'
import type { LibraryStatus } from './library-store.js'
import { doubtWords } from './library-sweep.js'

const AREA = 'libraries'

const countOf = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`

/** What a start found: nothing when the index was read whole, nothing is kept or left in place that this build does not read, and the list is not full. */
export function startProblems (status: LibraryStatus): NewProblem[] {
  if (status.blocked) {
    return [{ area: AREA, summary: `The list of shared libraries could not be read by this version of Orivon, so it is left as it is and nothing is kept or removed: ${countOf(status.leftInPlace, 'copy is', 'copies are')} left in place.`, code: 'index-unreadable' }]
  }
  const problems: NewProblem[] = []
  if (status.kept > 0 || status.leftInPlace > 0) {
    problems.push({
      area: AREA,
      summary: `This version of Orivon keeps ${countOf(status.kept, 'entry', 'entries')} of the list of shared libraries as they are, and leaves ${countOf(status.leftInPlace, 'copy', 'copies')} in place that the list does not show (${String(status.byDoubt)} of them by doubt).`,
      code: 'entries-kept',
      ...status.doubts.length === 0 ? {} : { detail: `nothing is removed unasked because: ${doubtWords(status.doubts)}` }
    })
  }
  if (status.full !== null) {
    problems.push({ area: AREA, summary: status.full === 'count' ? 'The list of shared libraries holds as many copies as it keeps, so no new library is kept until one is removed.' : 'The file that lists the shared libraries is as large as this version of Orivon reads, so no new library is kept.', code: 'full-at-start' })
  }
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
