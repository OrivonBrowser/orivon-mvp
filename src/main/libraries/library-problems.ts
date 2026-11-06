// What the shared-library store tells diagnostics, so that `orivon://report` carries it: the words and the counts of an index this build cannot read,
// of the entries and copies it keeps as they are, and of a copy it refused to keep. Fixed words and numbers only, no address, path or hash.
import type { NewProblem } from '../diagnostics/problem-notes.js'
import type { LibraryStatus } from './library-store.js'

const AREA = 'libraries'

const countOf = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`

/** What a start found, or undefined when the index was read whole and nothing is kept or left in place that this build does not read. */
export function startProblem (status: LibraryStatus): NewProblem | undefined {
  if (status.blocked) {
    return { area: AREA, summary: `The list of shared libraries could not be read by this version of Orivon, so it is left as it is and nothing is kept or removed: ${countOf(status.leftInPlace, 'copy is', 'copies are')} left in place.`, code: 'index-unreadable' }
  }
  if (status.kept === 0 && status.leftInPlace === 0) return undefined
  return { area: AREA, summary: `This version of Orivon keeps ${countOf(status.kept, 'entry', 'entries')} of the list of shared libraries that it cannot read as they are, and leaves ${countOf(status.leftInPlace, 'copy', 'copies')} in place that no entry it reads names (${String(status.byDoubt)} of them by doubt).`, code: 'entries-kept' }
}

/** A copy that was not kept because the store cannot take it. */
export function refusalProblem (reason: 'blocked' | 'store-full'): NewProblem {
  return reason === 'blocked'
    ? { area: AREA, summary: 'A shared library was not kept: the list of shared libraries could not be read by this version of Orivon and is not written.', code: 'blocked' }
    : { area: AREA, summary: 'A shared library was not kept: the list of shared libraries is full.', code: 'store-full' }
}
