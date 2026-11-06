// What the rows of `installed.json` this build cannot read cost the person, noted so a report (orivon://report) can be about it and not only a
// line of the log that has scrolled away. The summaries are fixed words: they reach a report, so they name no site, no integration and no count of
// anything but the rows themselves; the site of a Delete reaches the log only.
import { noteProblem } from '../diagnostics/problem-hook.js'

const AREA = 'integration'

/** The rows of `installed.json` this build cannot read, which the registry keeps as the file has them. */
export function noteKeptRows (count: number): void {
  if (count > 0) noteProblem({ area: AREA, code: 'kept-rows', summary: `Orivon kept ${String(count)} installed integration ${count === 1 ? 'entry' : 'entries'} it cannot read, as the file has ${count === 1 ? 'it' : 'them'}.` })
}

const REFUSALS: ReadonlyMap<string, string> = new Map([
  ['unreadable-entry', 'An integration was not added because this version of Orivon holds an entry for it that it cannot read.'],
  ['too-many-rows', 'An integration was not added because the browser holds as many as Orivon keeps.']
])

/** An integration that was not added because of a row this build cannot read: it holds the id (`unreadable-entry`), or the registry is full (`too-many-rows`). Any other code is not noted. */
export function noteRefusedForKeptRows (code: string): void {
  const summary = REFUSALS.get(code)
  if (summary !== undefined) noteProblem({ area: AREA, code, summary })
}

/** A Delete of the site `origin` that left its libraries, shared copies, files and wallet choices alone, since a row this build cannot read may be theirs. */
export function noteDeleteSpared (origin: string): void {
  noteProblem({
    area: AREA,
    code: 'delete-spared',
    summary: 'A Delete left the libraries, shared copies, files and wallet choices of a site alone because an entry this version of Orivon cannot read may be theirs.',
    detail: origin
  })
}
