// Where a package's main side asks to hear that a Delete ended the principals of a site, without core importing the package: the package fills it once, when it registers, under the principal of its own host; the
// Delete's step tells it (`integration-steps.ts`, `packagesTold`) and goes on. What a package keeps in its own page under a site's id is told to its host (`onForget`); this door is for what an earlier version kept
// under the principal itself, in a file only the package's main side reads. Nothing a package answers reaches the Delete: its answer is never waited for, never read, and a failure is only noted. No Electron.
import { noteProblem } from '../diagnostics/problem-hook.js'

/** What a package's main side does when a Delete ended `ended`: the site's own principal, those of its code that kept files and those of the integrations that went with it. Never one that stays installed. */
export type SiteDeletedHearer = (ended: readonly string[]) => void | Promise<void>

/** The area and the code a failed hearing is noted under: counts and closed words in a report, never a principal. */
export const SITE_DELETE_AREA = 'site-delete'
export const HEARING_FAILED = 'package-not-told'
const HEARING_FAILED_WORDS = 'A Delete could not tell a package that a site was deleted. The Delete itself was made.'

const hearers = new Map<string, SiteDeletedHearer>()

/** Lends the package whose host runs as `principal` the hearing of Deletes, for the rest of the run; a package that lends again replaces what it lent. Returns the function that takes it back. */
export function lendSiteDeleted (principal: string, hear: SiteDeletedHearer): () => void {
  hearers.set(principal, hear)
  return () => { if (hearers.get(principal) === hear) hearers.delete(principal) }
}

function failed (): void {
  // A fixed line: the log of a private session, and the report, name no principal.
  console.error('[delete] a package could not be told that a site was deleted')
  noteProblem({ area: SITE_DELETE_AREA, code: HEARING_FAILED, summary: HEARING_FAILED_WORDS })
}

/**
 * Tells every package that lent a hearing which principals a Delete ended, once each, and returns at once: a hearing that throws, rejects or never answers changes nothing of the Delete. A package that lent none hears nothing,
 * and a Delete that ended none tells none.
 */
export function tellSiteDeleted (ended: readonly string[]): void {
  if (ended.length === 0) return
  for (const hear of [...hearers.values()]) {
    try {
      // Each hearing is handed its own list, so one cannot change what the next hears.
      Promise.resolve(hear([...ended])).then(undefined, failed)
    } catch {
      failed()
    }
  }
}
