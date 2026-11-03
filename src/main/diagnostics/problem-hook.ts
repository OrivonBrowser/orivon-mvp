// How a place that shows a failure notes it, and links to a report about it, without importing the service:
// diagnostics-runner.ts fills the noter once at start. Before that, and in a unit test, nothing is noted.
import { SUMMARY_CHARS } from './problem-notes.js'
import type { NewProblem } from './problem-notes.js'

let noter: (problem: NewProblem) => string | undefined = () => undefined

export function setProblemNoter (next: typeof noter): void {
  noter = next
}

/** Notes a failure Orivon is showing the person, and returns the id of its note for `problemReportPath`; undefined when diagnostics is not running or refused the note. It never throws, so a failure card can call it while it is drawn. */
export function noteProblem (problem: NewProblem): string | undefined {
  try {
    return noter(problem)
  } catch {
    return undefined
  }
}

/** Where a report about a noted problem opens. */
export function problemReportPath (id: string | undefined): string {
  return id === undefined ? '/' : `/problem/${id}`
}

/** The words a sheet showed, as a note's summary: its title, and its body after it when both fit in a summary. Both must be free of the site, the app and the address. */
export function sheetWords (title: string, body: string): string {
  const both = `${title}: ${body}`
  return both.length <= SUMMARY_CHARS ? both : title
}

/** What a caught failure tells the log: an error's stack (or its message), or the state a caller names; undefined for no failure. Pass it as `detail`. */
export function failureDetail (failure: unknown): string | undefined {
  if (failure === undefined) return undefined
  return failure instanceof Error ? failure.stack ?? failure.message : String(failure)
}

/** How many failures a surface remembers its note for. */
export const REMEMBERED_NOTES = 32

/**
 * The note each failure a surface shows was given, so a failure shown again (a sheet drawn once more when its tab comes back to the
 * front) is noted once and its note's count stays the number of failures. The oldest are forgotten past `REMEMBERED_NOTES`.
 */
export class BoundedNotes {
  private readonly ids = new Map<string, string>()

  /** The note of the failure `key` names: the one made before, or the one `note` makes now. A failure that was not noted is tried again. */
  once (key: string, note: () => string | undefined): string | undefined {
    const earlier = this.ids.get(key)
    if (earlier !== undefined) return earlier
    const id = note()
    if (id === undefined) return undefined
    this.ids.set(key, id)
    for (const oldest of this.ids.keys()) {
      if (this.ids.size <= REMEMBERED_NOTES) break
      this.ids.delete(oldest)
    }
    return id
  }
}
