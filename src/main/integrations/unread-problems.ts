// What the rows this build keeps and does not act on cost the person, and the integrations it refuses to add, noted so a report (orivon://report) can be
// about it and not only a line of the log that has scrolled away: the rows of `installed.json` it cannot read, the readable rows past the cap it reads,
// an add refused for an id a kept row holds or for a registry that is full, and a Delete that spared what a kept row may own. The summaries are fixed words:
// they reach a report, so they name no site, no integration and no count of anything but the rows themselves; the site of a Delete reaches the log only.
import { noteProblem } from '../diagnostics/problem-hook.js'

const AREA = 'integration'

/** The rows of `installed.json` this build cannot read, which the registry keeps as the file has them. */
export function noteKeptRows (count: number): void {
  if (count > 0) noteProblem({ area: AREA, code: 'kept-rows', summary: `Orivon kept ${String(count)} installed integration ${count === 1 ? 'entry' : 'entries'} it cannot read, as the file has ${count === 1 ? 'it' : 'them'}.` })
}

/** The rows of `installed.json` this build can read that stand past the cap it reads: the older ones, which the registry keeps as the file has them and which never act. */
export function noteRowsPastCap (count: number): void {
  if (count > 0) noteProblem({ area: AREA, code: 'rows-past-cap', summary: `Orivon kept ${String(count)} older installed integration ${count === 1 ? 'entry' : 'entries'} past the most it reads, as the file has ${count === 1 ? 'it' : 'them'}, and they do not run.` })
}

const REFUSALS: ReadonlyMap<string, string> = new Map([
  ['unreadable-entry', 'An integration was not added because this version of Orivon holds an entry for it that it cannot read.'],
  ['too-many-rows', 'An integration was not added because the browser holds as many as Orivon keeps.']
])

/** An integration that was not added: a row this build cannot read holds its id (`unreadable-entry`), or the registry holds as many rows as Orivon keeps (`too-many-rows`). Any other code is not noted. */
export function noteRefusedAdd (code: string): void {
  const summary = REFUSALS.get(code)
  if (summary !== undefined) noteProblem({ area: AREA, code, summary })
}

/** Notes each cause among `codes` once, however many integrations of one request it refused. */
export function noteRefusedAdds (codes: Iterable<string>): void {
  for (const code of new Set(codes)) noteRefusedAdd(code)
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
